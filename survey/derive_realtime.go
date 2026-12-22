package survey

import (
	"math"
	"strconv"
)

// DeriveInput is the frozen input for DeriveRealtimeSignals.
type DeriveInput struct {
	SurveyAnchorMD         float64
	Realtime               RealtimeWindow
	EvaluationTimeMs       int64
	StaleSignalThresholdMs int64
	MaxProjectionAdvanceM  float64
	MotorBendDeg           *float64
	IncNearBitCompKb       float64
	Policy                 DerivationPolicyRuntime
	TelemetryLagSec        float64
	PrevRigState           RigStateDerived
}

// DeriveRealtimeSignals converts raw telemetry into typed steering signals.
func DeriveRealtimeSignals(in DeriveInput) DerivedRealtimeSignals {
	latest := in.Realtime.Latest
	staleMs := in.StaleSignalThresholdMs
	if staleMs <= 0 {
		staleMs = 300_000
	}
	d := in.Policy
	if d.MinStableSlideSamples == 0 {
		d = DefaultDerivationPolicy()
	}

	depthBit := latest.DepthBitM
	depthStale := isSignalStale(latest.SampleTimeMs, in.EvaluationTimeMs, staleMs)
	depthMeta := SignalMeta{
		Source:       "realtime.depthBit",
		SampleTimeMs: latest.SampleTimeMs,
		Quality:      QualityGOOD,
	}
	if depthStale {
		depthMeta.Quality = QualitySTALE
		depthMeta.Notes = []string{"DepthBit stale"}
	}

	// Lag Option A: correct DepthBit attribution when ROP known.
	correctedDepth := depthBit
	lagNotes := []string{}
	lagDegradeCurvature := false
	if depthBit != nil && in.TelemetryLagSec > 0 && latest.ROPMPerHr != nil && *latest.ROPMPerHr > 0 {
		lagMD := (*latest.ROPMPerHr) * (in.TelemetryLagSec / 3600.0)
		v := *depthBit - lagMD
		correctedDepth = &v
		lagNotes = append(lagNotes, "AdvanceMD uses lag-corrected DepthBit (Option A)")
	} else if in.TelemetryLagSec > 0 {
		lagDegradeCurvature = true
		lagNotes = append(lagNotes, "TelemetryLagSec set but ROP missing; lag uncertain")
	}

	advanceMd := deriveAdvanceMd(in.SurveyAnchorMD, correctedDepth, depthMeta, in.MaxProjectionAdvanceM)
	if len(lagNotes) > 0 {
		advanceMd.Meta.Notes = append(append([]string{}, advanceMd.Meta.Notes...), lagNotes...)
	}

	rigState := classifyRigState(latest, in.EvaluationTimeMs, d, in.PrevRigState)

	var incNearBitComp FloatWithMeta
	if latest.IncNearBitRawDeg != nil && !math.IsNaN(*latest.IncNearBitRawDeg) {
		if isSignalStale(latest.SampleTimeMs, in.EvaluationTimeMs, staleMs) {
			incNearBitComp = FloatWithMeta{
				Valid: false,
				Meta: SignalMeta{
					Source: "deriveIncNearBitComp", SampleTimeMs: latest.SampleTimeMs,
					Quality: QualitySTALE, Notes: []string{"IncNearBitRaw stale; IncNearBitComp not derived"},
				},
			}
		} else {
			// Rotation averages the bend out and leaves toolface meaningless, so only a slide is compensated.
			motorBendDeg := in.MotorBendDeg
			if rigState.Value == RigDrillingRotate {
				motorBendDeg = floatPtr(0)
			}
			comp := deriveIncNearBitCompValue(
				*latest.IncNearBitRawDeg,
				latest.ToolfaceRawDeg,
				motorBendDeg,
				in.IncNearBitCompKb,
				d.CompensationMode,
			)
			if comp.Valid {
				incNearBitComp = FloatWithMeta{
					Valid: true, Value: comp.Value,
					Meta: SignalMeta{
						Source: "deriveIncNearBitComp", SampleTimeMs: latest.SampleTimeMs,
						Quality: comp.Quality, Notes: comp.Notes,
					},
				}
			}
		}
	}

	recent := in.Realtime.Recent
	if len(recent) == 0 {
		recent = []RealtimeSample{latest}
	}
	// Apply lag correction to samples used for slide intervals when possible.
	if in.TelemetryLagSec > 0 {
		recent = applyLagToSamples(recent, in.TelemetryLagSec)
	}

	intervals := detectSlideIntervals(recent, in.EvaluationTimeMs, staleMs, d)
	active := selectActiveSlideInterval(intervals, in.EvaluationTimeMs, d.MaxAllowedSampleGapMs)
	last := selectLastCompletedSlideInterval(intervals)
	if lagDegradeCurvature && active != nil {
		// mark via tf note — curvature still computed but callers see DEGRADED via notes on active fields
		_ = active
	}

	out := DerivedRealtimeSignals{
		RigState:                   rigState,
		AdvanceMd:                  advanceMd,
		IncNearBitComp:             incNearBitComp,
		ActiveSlideInterval:        active,
		LastCompletedSlideInterval: last,
		PrevRigState:               in.PrevRigState,
	}
	if active != nil {
		q := QualityGOOD
		notes := []string{"Derived from stabilized slide interval"}
		if lagDegradeCurvature {
			q = QualityDEGRADED
			notes = append(notes, "CurvatureObserved degraded: lag uncertainty")
		}
		out.ToolfaceAvgActive = FloatWithMeta{
			Valid: true, Value: active.ToolfaceAvgDeg,
			Meta: SignalMeta{Source: "deriveRealtimeSignals.activeSlide", SampleTimeMs: active.EndTimeMs, Quality: q, Notes: notes},
		}
		out.IncNearBitDeltaActive = FloatWithMeta{
			Valid: true, Value: active.IncNearBitDeltaDeg,
			Meta: SignalMeta{Source: "deriveRealtimeSignals.activeSlide", SampleTimeMs: active.EndTimeMs, Quality: q, Notes: notes},
		}
		out.CurvatureObservedActive = FloatWithMeta{
			Valid: true, Value: active.CurvatureObservedDegPer30m,
			Meta: SignalMeta{Source: "deriveRealtimeSignals.activeSlide", SampleTimeMs: active.EndTimeMs, Quality: q, Notes: notes},
		}
	}
	return out
}

func applyLagToSamples(samples []RealtimeSample, lagSec float64) []RealtimeSample {
	out := make([]RealtimeSample, len(samples))
	copy(out, samples)
	for i := range out {
		if out[i].DepthBitM == nil || out[i].ROPMPerHr == nil || *out[i].ROPMPerHr <= 0 {
			continue
		}
		lagMD := (*out[i].ROPMPerHr) * (lagSec / 3600.0)
		v := *out[i].DepthBitM - lagMD
		out[i].DepthBitM = &v
	}
	return out
}

func isSignalStale(sampleTimeMs, evaluationTimeMs, thresholdMs int64) bool {
	return evaluationTimeMs-sampleTimeMs > thresholdMs
}

func deriveAdvanceMd(anchorMD float64, depthBitM *float64, depthMeta SignalMeta, maxAdvanceM float64) FloatWithMeta {
	if depthBitM == nil || math.IsNaN(*depthBitM) || math.IsInf(*depthBitM, 0) {
		return FloatWithMeta{Valid: false, Meta: SignalMeta{
			Source: depthMeta.Source, SampleTimeMs: depthMeta.SampleTimeMs,
			Quality: QualityMISSING, Notes: []string{"DepthBit missing"},
		}}
	}
	if depthMeta.Quality == QualitySTALE {
		return FloatWithMeta{Valid: false, Meta: depthMeta}
	}
	raw := *depthBitM - anchorMD
	if math.IsNaN(raw) || math.IsInf(raw, 0) {
		m := depthMeta
		m.Quality = QualityINVALID
		m.Notes = append(append([]string{}, depthMeta.Notes...), "AdvanceMD non-finite")
		return FloatWithMeta{Valid: false, Meta: m}
	}
	if raw < 0 {
		m := depthMeta
		m.Quality = QualityINVALID
		m.Notes = append(append([]string{}, depthMeta.Notes...), "AdvanceMD negative")
		return FloatWithMeta{Valid: false, Meta: m}
	}
	quality := depthMeta.Quality
	if quality != QualityGOOD && quality != QualityUSABLE {
		quality = QualityUSABLE
	}
	notes := append([]string{}, depthMeta.Notes...)
	if raw > maxAdvanceM {
		quality = QualityDEGRADED
		notes = append(notes, "AdvanceMD exceeds policy.maxProjectionAdvanceM")
	}
	return FloatWithMeta{
		Valid: true, Value: raw,
		Meta: SignalMeta{Source: depthMeta.Source, SampleTimeMs: depthMeta.SampleTimeMs, Quality: quality, Notes: notes},
	}
}

func classifyRigState(row RealtimeSample, evaluationTimeMs int64, d DerivationPolicyRuntime, prev RigStateDerived) RigStateWithMeta {
	notes := []string{}
	quality := QualityUSABLE
	meta := SignalMeta{Source: "classifyRigState", SampleTimeMs: row.SampleTimeMs, Quality: QualityGOOD}

	switch row.RigStateHint {
	case "TRIPPING":
		return RigStateWithMeta{Valid: true, Value: RigTripping, Meta: metaWith(meta, QualityUSABLE, notes)}
	case "OUT_OF_HOLE":
		notes = append(notes, "Pipeline rig state OUT_OF_HOLE")
		return RigStateWithMeta{Valid: true, Value: RigOffBottom, Meta: metaWith(meta, QualityUSABLE, notes)}
	case "CONNECTION":
		return RigStateWithMeta{Valid: true, Value: RigConnection, Meta: metaWith(meta, QualityUSABLE, notes)}
	}

	onBottom := inferredOnBottom(row)
	pumpsOn := true
	if row.PumpTotalLpm != nil {
		pumpsOn = *row.PumpTotalLpm >= d.PumpOnLpm
	} else {
		notes = append(notes, "Pump rate missing; pumps treated as on for classification")
		quality = QualityDEGRADED
	}

	rpm := row.RPM
	rop := row.ROPMPerHr

	if onBottom != nil && !*onBottom {
		return RigStateWithMeta{Valid: true, Value: RigOffBottom, Meta: metaWith(meta, QualityGOOD, notes)}
	}
	if onBottom == nil {
		notes = append(notes, "onBottom unknown (depth null)")
		return RigStateWithMeta{Valid: true, Value: RigUnknown, Meta: metaWith(meta, QualityDEGRADED, notes)}
	}
	if !pumpsOn && (onBottom == nil || !*onBottom) {
		return RigStateWithMeta{Valid: true, Value: RigConnection, Meta: metaWith(meta, quality, notes)}
	}

	drilling := rop != nil && *rop > d.MinRopForDrilling

	if row.RigStateHint == "DRILLING" && onBottom != nil && *onBottom && pumpsOn {
		if row.RigSubStateHint == "SLIDE_DRILLING" {
			notes = append(notes, "Aligned with pipeline SLIDE_DRILLING")
			return RigStateWithMeta{Valid: true, Value: RigDrillingSlide, Meta: metaWith(meta, QualityGOOD, notes)}
		}
		if row.RigSubStateHint == "ROTARY_DRILLING" {
			notes = append(notes, "Aligned with pipeline ROTARY_DRILLING")
			return RigStateWithMeta{Valid: true, Value: RigDrillingRotate, Meta: metaWith(meta, QualityGOOD, notes)}
		}
	}

	if onBottom != nil && *onBottom && pumpsOn && drilling && rpm != nil {
		// RPM hysteresis using previous state.
		state := classifyRPMHysteresis(*rpm, d.RpmSlideMax, d.RpmRotateMin, prev)
		if state == RigDrillingUnknown {
			notes = append(notes, "Drilling detected but RPM in hysteresis / rocking band")
			return RigStateWithMeta{Valid: true, Value: RigDrillingUnknown, Meta: metaWith(meta, quality, notes)}
		}
		return RigStateWithMeta{Valid: true, Value: state, Meta: metaWith(meta, QualityGOOD, notes)}
	}

	notes = append(notes, "Insufficient evidence for specific rig state")
	return RigStateWithMeta{Valid: true, Value: RigUnknown, Meta: metaWith(meta, QualityDEGRADED, notes)}
}

// classifyRPMHysteresis: enter rotate only above rpmRotateMin; stay rotate until below rpmSlideMax.
func classifyRPMHysteresis(rpm, slideMax, rotateMin float64, prev RigStateDerived) RigStateDerived {
	if prev == RigDrillingRotate {
		if rpm < slideMax {
			return RigDrillingSlide
		}
		if rpm < rotateMin {
			return RigDrillingRotate // stay rotate in mid band
		}
		return RigDrillingRotate
	}
	if prev == RigDrillingSlide {
		if rpm > rotateMin {
			return RigDrillingRotate
		}
		if rpm > slideMax {
			return RigDrillingSlide // stay slide in mid-upper until clear rotate
		}
		return RigDrillingSlide
	}
	// No prior: mid band is UNKNOWN (rocking).
	if rpm <= slideMax {
		return RigDrillingSlide
	}
	if rpm >= rotateMin {
		return RigDrillingRotate
	}
	return RigDrillingUnknown
}

func metaWith(base SignalMeta, quality string, notes []string) SignalMeta {
	base.Quality = quality
	base.Notes = notes
	return base
}

func inferredOnBottom(row RealtimeSample) *bool {
	if row.DepthBitM == nil || row.DepthHoleM == nil {
		return nil
	}
	v := *row.DepthHoleM-*row.DepthBitM <= 1.5
	return &v
}

type incCompResult struct {
	Valid   bool
	Value   float64
	Quality string
	Notes   []string
}

func deriveIncNearBitCompValue(rawDeg float64, toolfaceDeg, motorBendDeg *float64, kb float64, mode CompensationMode) incCompResult {
	switch mode {
	case CompNone:
		return incCompResult{Valid: false, Quality: QualityMISSING, Notes: []string{"compensationMode NONE"}}
	case CompPassThroughFlagged:
		return incCompResult{Valid: true, Value: rawDeg, Quality: QualityDEGRADED, Notes: []string{"Pass-through heuristic only; no compensation applied"}}
	case CompEmpiricalResponse:
		return incCompResult{Valid: true, Value: rawDeg, Quality: QualityDEGRADED, Notes: []string{"Empirical response model not implemented; pass-through used"}}
	case CompTFBendHeuristic:
		if toolfaceDeg == nil || motorBendDeg == nil || math.IsNaN(*toolfaceDeg) || math.IsNaN(*motorBendDeg) {
			return incCompResult{Valid: true, Value: rawDeg, Quality: QualityDEGRADED, Notes: []string{"Missing TF or bend; heuristic compensation not fully applied"}}
		}
		compensated := rawDeg - kb*(*motorBendDeg)*math.Cos(DegToRad(*toolfaceDeg))
		return incCompResult{Valid: true, Value: compensated, Quality: QualityUSABLE, Notes: []string{"TF_BEND_HEURISTIC compensation applied"}}
	default:
		return incCompResult{Valid: false, Quality: QualityMISSING}
	}
}

func circularMeanDeg(anglesDeg []float64) float64 {
	if len(anglesDeg) == 0 {
		return 0
	}
	var sx, sy float64
	for _, a := range anglesDeg {
		r := DegToRad(a)
		sx += math.Cos(r)
		sy += math.Sin(r)
	}
	n := float64(len(anglesDeg))
	return RadToDeg(math.Atan2(sy/n, sx/n))
}

func circularStdDevDeg(anglesDeg []float64) float64 {
	if len(anglesDeg) == 0 {
		return math.Inf(1)
	}
	var sx, sy float64
	for _, a := range anglesDeg {
		r := DegToRad(a)
		sx += math.Cos(r)
		sy += math.Sin(r)
	}
	n := float64(len(anglesDeg))
	rlen := math.Hypot(sx/n, sy/n)
	if rlen >= 1 {
		return 0
	}
	if rlen <= 1e-15 {
		return math.Inf(1) // no preferred direction at all
	}
	return RadToDeg(math.Sqrt(-2 * math.Log(rlen)))
}

func medianFloat(nums []float64) (float64, bool) {
	if len(nums) == 0 {
		return 0, false
	}
	s := append([]float64(nil), nums...)
	// insertion sort small
	for i := 1; i < len(s); i++ {
		j := i
		for j > 0 && s[j] < s[j-1] {
			s[j], s[j-1] = s[j-1], s[j]
			j--
		}
	}
	m := len(s) / 2
	if len(s)%2 == 1 {
		return s[m], true
	}
	return (s[m-1] + s[m]) / 2, true
}

func isStableSlideEligibleSample(s RealtimeSample, evaluationTimeMs, staleMs int64, d DerivationPolicyRuntime) bool {
	if s.DepthBitM == nil || s.ToolfaceRawDeg == nil || s.IncNearBitRawDeg == nil {
		return false
	}
	on := inferredOnBottom(s)
	if on == nil || !*on {
		return false
	}
	if s.PumpTotalLpm != nil && *s.PumpTotalLpm < d.PumpOnLpm {
		return false
	}
	if s.ROPMPerHr == nil || *s.ROPMPerHr <= d.MinRopForDrilling {
		return false
	}
	if s.RPM != nil && *s.RPM > d.RpmSlideMax {
		return false
	}
	if isSignalStale(s.SampleTimeMs, evaluationTimeMs, staleMs) {
		return false
	}
	return true
}

func detectSlideIntervals(recent []RealtimeSample, evaluationTimeMs, staleMs int64, d DerivationPolicyRuntime) []SlideInterval {
	var runs [][]RealtimeSample
	var current []RealtimeSample
	for _, sample := range recent {
		if isStableSlideEligibleSample(sample, evaluationTimeMs, staleMs, d) {
			if len(current) > 0 && sample.SampleTimeMs-current[len(current)-1].SampleTimeMs > d.MaxAllowedSampleGapMs {
				runs = append(runs, current)
				current = nil
			}
			current = append(current, sample)
		} else if len(current) > 0 {
			runs = append(runs, current)
			current = nil
		}
	}
	if len(current) > 0 {
		runs = append(runs, current)
	}
	var out []SlideInterval
	for i, run := range runs {
		if iv, ok := buildSlideInterval(run, i, d); ok {
			out = append(out, iv)
		}
	}
	return out
}

func buildSlideInterval(run []RealtimeSample, runIndex int, d DerivationPolicyRuntime) (SlideInterval, bool) {
	if len(run) < d.MinStableSlideSamples {
		return SlideInterval{}, false
	}
	start, end := run[0], run[len(run)-1]
	durationMs := end.SampleTimeMs - start.SampleTimeMs
	if durationMs < d.MinStableSlideDurationMs {
		return SlideInterval{}, false
	}
	startDepth, endDepth := *start.DepthBitM, *end.DepthBitM
	advance := endDepth - startDepth
	if advance < d.MinStableSlideAdvanceM {
		return SlideInterval{}, false
	}
	var tfValues, incValues []float64
	for _, x := range run {
		if x.ToolfaceRawDeg != nil {
			tfValues = append(tfValues, *x.ToolfaceRawDeg)
		}
		if x.IncNearBitRawDeg != nil {
			incValues = append(incValues, *x.IncNearBitRawDeg)
		}
	}
	if len(tfValues) < d.MinStableSlideSamples || len(incValues) < d.MinStableSlideSamples {
		return SlideInterval{}, false
	}
	tfStd := circularStdDevDeg(tfValues)
	if tfStd > d.TfStabilityToleranceDeg {
		return SlideInterval{}, false
	}
	toolfaceAvg := circularMeanDeg(tfValues)

	trimStart, trimEnd := d.SlideDeltaStartTrimSamples, d.SlideDeltaEndTrimSamples
	if len(run) <= trimStart+trimEnd {
		return SlideInterval{}, false
	}
	trimmed := run[trimStart : len(run)-trimEnd]
	if len(trimmed) < 2 {
		return SlideInterval{}, false
	}
	k := d.MinStableSlideSamples
	if k > len(trimmed)/2 {
		k = len(trimmed) / 2
	}
	if k < 1 {
		k = 1
	}
	startSeg := trimmed[:k]
	endSeg := trimmed[len(trimmed)-k:]
	var startIncs, endIncs []float64
	for _, x := range startSeg {
		startIncs = append(startIncs, *x.IncNearBitRawDeg)
	}
	for _, x := range endSeg {
		endIncs = append(endIncs, *x.IncNearBitRawDeg)
	}
	startInc, ok1 := medianFloat(startIncs)
	endInc, ok2 := medianFloat(endIncs)
	if !ok1 || !ok2 {
		return SlideInterval{}, false
	}
	incDelta := endInc - startInc
	curv := (incDelta / advance) * 30
	if math.IsNaN(curv) || math.IsInf(curv, 0) {
		return SlideInterval{}, false
	}
	id := "slide-" + strconv.Itoa(runIndex) + "-" + strconv.FormatInt(start.SampleTimeMs, 10) + "-" + strconv.FormatInt(end.SampleTimeMs, 10)
	return SlideInterval{
		ID: id, StartTimeMs: start.SampleTimeMs, EndTimeMs: end.SampleTimeMs,
		StartDepthBitM: startDepth, EndDepthBitM: endDepth, AdvanceMdM: advance,
		ToolfaceAvgDeg: toolfaceAvg, IncNearBitDeltaDeg: incDelta,
		CurvatureObservedDegPer30m: curv, StableSampleCount: len(run), TfStdDevDeg: tfStd,
	}, true
}

func selectActiveSlideInterval(intervals []SlideInterval, evaluationTimeMs, maxGapMs int64) *SlideInterval {
	if len(intervals) == 0 {
		return nil
	}
	latest := intervals[len(intervals)-1]
	age := evaluationTimeMs - latest.EndTimeMs
	if age <= maxGapMs {
		cp := latest
		return &cp
	}
	return nil
}

func selectLastCompletedSlideInterval(intervals []SlideInterval) *SlideInterval {
	if len(intervals) == 0 {
		return nil
	}
	cp := intervals[len(intervals)-1]
	return &cp
}
