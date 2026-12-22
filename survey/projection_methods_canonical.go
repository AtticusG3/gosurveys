package survey

import (
	"math"
	"strconv"
)

type tangentMethod struct{}

func (tangentMethod) ID() string          { return MethodTangent }
func (tangentMethod) DisplayName() string { return "Tangent" }

func (m tangentMethod) CanRun(ctx ProjectionContext) ProjectionEligibility {
	return canRunAdvance(ctx)
}

func (m tangentMethod) Project(ctx ProjectionContext) ProjectionResult {
	el := m.CanRun(ctx)
	usage := emptyUsage()
	usage.UsedSurveyBase = true
	adv := advanceFromCtx(ctx)
	usage.UsedAdvanceMd = el.OK
	diag := emptyDiag()
	diag.AdvanceMdM = floatPtr(adv)

	assumptions := []ProjectionAssumption{
		{Code: "TANGENT_HOLD_ATTITUDE", Detail: "IncProj and AziProj held at IncSurvey and AziSurvey_base"},
		{Code: "TANGENT_STRAIGHT", Detail: "Position along TangentSurvey_base only"},
	}
	if !el.OK {
		r := ineligibleResult(MethodTangent, el.Reasons, el.Warnings)
		r.InputUsage = usage
		r.Assumptions = assumptions
		r.Diagnostics = diag
		return r
	}

	penalties := []PenaltyEntry{}
	if adv > ctx.Policy.MaxProjectionAdvanceM {
		penalties = append(penalties, PenaltyEntry{Code: "P03", Points: 20, Detail: "AdvanceMD exceeds policy.maxProjectionAdvanceM"})
	}
	penalties = append(penalties, PenaltyEntry{Code: "P08", Points: 0, Detail: "Tangent capped at MEDIUM by policy"})

	n, e, tvd := TangentPositionNED(ctx.Base.NorthM, ctx.Base.EastM, ctx.Base.TvdM, ctx.Base.IncDeg, ctx.Base.AziDeg, adv)
	dist := distanceScore(adv, ctx.Policy.MaxProjectionAdvanceM)
	ev, geom, fresh, stab := 100.0, 60.0, 80.0, 100.0
	total, pens := AssembleConfidenceScore(ev, geom, fresh, stab, dist, penalties)
	total, cls := CapConfidenceAtMedium(total, ClassifyConfidence(total))

	inc, azi := ctx.Base.IncDeg, ctx.Base.AziDeg
	return ProjectionResult{
		MethodID: MethodTangent,
		Eligible: el,
		State: &ProjectionState{
			MdProjM:    ctx.Base.MD + adv,
			IncProjDeg: &inc,
			AziProjDeg: &azi,
			NorthProjM: n,
			EastProjM:  e,
			TvdProjM:   tvd,
		},
		Confidence: ProjectionConfidenceBreakdown{
			TotalScore: total, ConfidenceClass: cls,
			EvidenceScore: ev, GeometryScore: geom, FreshnessScore: fresh,
			StabilityScore: stab, DistanceScore: dist, Penalties: pens,
		},
		Assumptions: assumptions,
		InputUsage:  usage,
		Diagnostics: diag,
	}
}

type trendNMethod struct{}

func (trendNMethod) ID() string          { return MethodTrendN }
func (trendNMethod) DisplayName() string { return "Trend-over-N" }

func (m trendNMethod) CanRun(ctx ProjectionContext) ProjectionEligibility {
	el := canRunAdvance(ctx)
	if len(ctx.RecentSurveys) < ctx.Policy.TrendMinRecentSurveys {
		el.Reasons = append(el.Reasons, "Need at least enough recent surveys")
		el.OK = false
	}
	return el
}

func (m trendNMethod) Project(ctx ProjectionContext) ProjectionResult {
	usage := emptyUsage()
	usage.UsedSurveyBase = true
	usage.UsedRecentSurveys = true
	adv := advanceFromCtx(ctx)
	usage.UsedAdvanceMd = adv >= 0
	el := m.CanRun(ctx)
	diag := emptyDiag()
	diag.AdvanceMdM = floatPtr(adv)
	diag.RecentSurveyCount = len(ctx.RecentSurveys)

	if !el.OK {
		r := ineligibleResult(MethodTrendN, el.Reasons, el.Warnings)
		r.InputUsage = usage
		r.Diagnostics = diag
		return r
	}

	chain := append([]SurveyStationPose(nil), ctx.RecentSurveys...)
	chain = append(chain, ctx.Base)
	md := make([]float64, len(chain))
	inc := make([]float64, len(chain))
	azi := make([]float64, len(chain))
	for i, s := range chain {
		md[i], inc[i], azi[i] = s.MD, s.IncDeg, s.AziDeg
		if i > 0 { // unwrap so a trend can cross north
			azi[i] = azi[i-1] + RadToDeg(ShortestAngleDiff(DegToRad(azi[i-1]), DegToRad(s.AziDeg)))
		}
	}
	bInc, okInc := LinearSlopeIncOverMd(md, inc)
	bAzi, okAzi := LinearSlopeIncOverMd(md, azi)

	var aziSpan float64
	for i := 1; i < len(azi); i++ {
		d := math.Abs(azi[i] - azi[i-1])
		d = math.Mod(d, 360)
		if d > 180 {
			d = 360 - d
		}
		if d > aziSpan {
			aziSpan = d
		}
	}

	penalties := []PenaltyEntry{}
	if adv > ctx.Policy.MaxProjectionAdvanceM {
		penalties = append(penalties, PenaltyEntry{Code: "P03", Points: 15, Detail: "Advance beyond policy"})
	}
	if aziSpan > ctx.Policy.TrendMaxAziSpanDeg {
		penalties = append(penalties, PenaltyEntry{Code: "P07", Points: 12, Detail: "Large azimuth span; scalar azi trend may be unreliable"})
	}

	incProj := ctx.Base.IncDeg
	if okInc {
		incProj += bInc * adv
	}
	aziProj := ctx.Base.AziDeg
	if okAzi {
		aziProj = wrapAziDeg(aziProj + bAzi*adv)
	} else {
		aziProj = wrapAziDeg(aziProj)
	}
	incClamped := clampIncDeg(incProj)
	n, e, tvd := arcPositionNED(ctx.Base, incClamped, aziProj, adv)

	density := float64(len(ctx.RecentSurveys)) / math.Max(float64(ctx.Policy.TrendMinRecentSurveys), 1)
	evidence := math.Min(100, 40+40*math.Min(1, density)+20*math.Min(1, density))
	geom, fresh := 75.0, 70.0
	residualHint := 0.5
	if okInc {
		residualHint = math.Min(1, math.Abs(bInc)*30)
	}
	stab := math.Max(40, 100-residualHint*40)
	dist := distanceScore(adv, ctx.Policy.MaxProjectionAdvanceM)
	total, pens := AssembleConfidenceScore(evidence, geom, fresh, stab, dist, penalties)

	return ProjectionResult{
		MethodID: MethodTrendN,
		Eligible: el,
		State: &ProjectionState{
			MdProjM: ctx.Base.MD + adv, IncProjDeg: &incClamped, AziProjDeg: &aziProj,
			NorthProjM: n, EastProjM: e, TvdProjM: tvd,
		},
		Confidence: ProjectionConfidenceBreakdown{
			TotalScore: total, ConfidenceClass: ClassifyConfidence(total),
			EvidenceScore: evidence, GeometryScore: geom, FreshnessScore: fresh,
			StabilityScore: stab, DistanceScore: dist, Penalties: pens,
		},
		Assumptions: []ProjectionAssumption{
			{Code: "TREND_LINEAR", Detail: "IncSurvey and AziSurvey linear in MD over recent window"},
			{Code: "TREND_SHORT", Detail: "Short-horizon only; invalid if steering regime changed"},
		},
		InputUsage:  usage,
		Diagnostics: diag,
	}
}

type inc2dMethod struct{}

func (inc2dMethod) ID() string          { return MethodIncNearBitComp2D }
func (inc2dMethod) DisplayName() string { return "2D IncNearBitComp" }

func (m inc2dMethod) CanRun(ctx ProjectionContext) ProjectionEligibility {
	el := canRunAdvance(ctx)
	if ctx.Derived == nil || !ctx.Derived.IncNearBitComp.Valid {
		el.Reasons = append(el.Reasons, "Missing IncNearBitComp")
		el.OK = false
	}
	return el
}

func (m inc2dMethod) Project(ctx ProjectionContext) ProjectionResult {
	usage := emptyUsage()
	usage.UsedSurveyBase = true
	usage.UsedAdvanceMd = true
	usage.UsedIncNearBitComp = true
	adv := advanceFromCtx(ctx)
	el := m.CanRun(ctx)
	diag := emptyDiag()
	diag.AdvanceMdM = floatPtr(adv)
	if !el.OK {
		r := ineligibleResult(MethodIncNearBitComp2D, el.Reasons, el.Warnings)
		r.InputUsage = usage
		r.Diagnostics = diag
		return r
	}

	w := math.Max(0, math.Min(1, ctx.Policy.Inc2dBlendWeight))
	incComp := ctx.Derived.IncNearBitComp.Value
	incProj := (1-w)*ctx.Base.IncDeg + w*incComp
	incClamped := clampIncDeg(incProj)
	azi := ctx.Base.AziDeg
	n, e, tvd := arcPositionNED(ctx.Base, incClamped, azi, adv)

	penalties := []PenaltyEntry{{Code: "P08", Points: 0, Detail: "2D method capped at MEDIUM"}}
	if adv > ctx.Policy.MaxProjectionAdvanceM {
		penalties = append(penalties, PenaltyEntry{Code: "P03", Points: 18, Detail: "Advance beyond policy"})
	}
	if adv < 0.5 {
		penalties = append(penalties, PenaltyEntry{Code: "P06", Points: 8, Detail: "Very short advance; inc blend noisy"})
	}

	ev, geom, fresh, stab := 100.0, 55.0, 65.0, 70.0
	dist := distanceScore(adv, ctx.Policy.MaxProjectionAdvanceM)
	total, pens := AssembleConfidenceScore(ev, geom, fresh, stab, dist, penalties)
	total, cls := CapConfidenceAtMedium(total, ClassifyConfidence(total))

	return ProjectionResult{
		MethodID: MethodIncNearBitComp2D,
		Eligible: el,
		State: &ProjectionState{
			MdProjM: ctx.Base.MD + adv, IncProjDeg: &incClamped, AziProjDeg: &azi,
			NorthProjM: n, EastProjM: e, TvdProjM: tvd,
		},
		Confidence: ProjectionConfidenceBreakdown{
			TotalScore: total, ConfidenceClass: cls,
			EvidenceScore: ev, GeometryScore: geom, FreshnessScore: fresh,
			StabilityScore: stab, DistanceScore: dist, Penalties: pens,
		},
		Assumptions: []ProjectionAssumption{
			{Code: "INC2D_BLEND", Detail: "Blended IncSurvey toward IncNearBitComp; AziProj held at base"},
			{Code: "INC2D_NOT_3D", Detail: "Not a full 3D steering solution"},
		},
		InputUsage:  usage,
		Diagnostics: diag,
	}
}

type slide3dMethod struct{}

func (slide3dMethod) ID() string          { return MethodSlide3D }
func (slide3dMethod) DisplayName() string { return "3D Slide Dead Reckoning" }

func (m slide3dMethod) CanRun(ctx ProjectionContext) ProjectionEligibility {
	reasons := []string{}
	warnings := []string{}
	sc := slideContext(ctx)
	if !sc.hasInterval {
		reasons = append(reasons, "No stabilized SlideInterval from DeriveRealtimeSignals")
	}
	if !sc.slideLike {
		reasons = append(reasons, "RigState not compatible with slide_3d")
	}
	adv := advanceFromCtx(ctx)
	if math.IsNaN(adv) || adv < 0 {
		reasons = append(reasons, "Invalid AdvanceMD")
	}
	if sc.curvature == nil {
		reasons = append(reasons, "Missing CurvatureObserved")
	}
	if sc.toolface == nil {
		reasons = append(reasons, "Missing ToolfaceAvg")
	}
	if sc.curvature != nil && sc.toolface != nil {
		if _, ok := doglegRateFromBuildRate(*sc.curvature, *sc.toolface); !ok {
			reasons = append(reasons, "Inclination response does not show the slide's curvature at this toolface")
		}
	}
	return ProjectionEligibility{OK: len(reasons) == 0, Reasons: reasons, Warnings: warnings}
}

func (m slide3dMethod) Project(ctx ProjectionContext) ProjectionResult {
	usage := emptyUsage()
	usage.UsedSurveyBase = true
	usage.UsedAdvanceMd = true
	usage.UsedToolfaceAvg = true
	usage.UsedCurvatureObserved = true
	sc := slideContext(ctx)
	usage.UsedActiveSlideInterval = sc.usedActive
	usage.UsedCompletedSlideInterval = sc.usedCompleted

	adv := advanceFromCtx(ctx)
	el := m.CanRun(ctx)
	diag := emptyDiag()
	diag.AdvanceMdM = floatPtr(adv)
	if sc.curvature != nil {
		diag.EstimatedCurvatureDegPer30m = sc.curvature
	}
	if sc.toolface != nil {
		diag.AverageToolfaceDeg = sc.toolface
	}
	if !el.OK {
		r := ineligibleResult(MethodSlide3D, el.Reasons, el.Warnings)
		r.InputUsage = usage
		r.Diagnostics = diag
		return r
	}

	penalties := []PenaltyEntry{}
	if adv > ctx.Policy.MaxProjectionAdvanceM {
		penalties = append(penalties, PenaltyEntry{Code: "P03", Points: 22, Detail: "Advance beyond policy"})
	}
	if sc.usedCompleted && !sc.usedActive {
		penalties = append(penalties, PenaltyEntry{Code: "P05", Points: 12, Detail: "Post-slide continuation using last completed interval only"})
	}

	dogleg, _ := doglegRateFromBuildRate(*sc.curvature, *sc.toolface) // checked by CanRun
	k := CurvatureDegPer30mToRadPerM(dogleg)
	tfRad := DegToRad(*sc.toolface)
	integ := IntegrateConstantCurvatureNED(
		ctx.Base.NorthM, ctx.Base.EastM, ctx.Base.TvdM,
		DegToRad(ctx.Base.IncDeg), DegToRad(ctx.Base.AziDeg),
		adv, k, tfRad, 0.5,
	)
	dV := VSecIncrementM(integ.North-ctx.Base.NorthM, integ.East-ctx.Base.EastM, ctx.VSADeg)

	frame, ok := BuildProjectionFrame(DegToRad(ctx.Base.IncDeg), DegToRad(ctx.Base.AziDeg))
	if !ok || frame.BlendWeight < 0.25 {
		penalties = append(penalties, PenaltyEntry{Code: "P04", Points: 25, Detail: "Near-vertical or weak high-side blend"})
	}

	evidence := 95.0
	geom := 55.0
	if ok {
		geom = 85
	}
	fresh, stab := 55.0, 50.0
	if sc.usedActive {
		fresh, stab = 90, 85
	} else if sc.usedCompleted {
		fresh, stab = 72, 65
	}
	if sc.tfStdDev != nil && *sc.tfStdDev > 15 {
		penalties = append(penalties, PenaltyEntry{Code: "P07", Points: 15, Detail: "High TF circular stddev on slide interval"})
		stab = math.Max(30, stab-20)
	}
	dist := distanceScore(adv, ctx.Policy.MaxProjectionAdvanceM)
	total, pens := AssembleConfidenceScore(evidence, geom, fresh, stab, dist, penalties)

	incDeg := RadToDeg(integ.IncRad)
	aziDeg := wrapAziDeg(RadToDeg(integ.AziRad))
	diag.Notes = append(diag.Notes, "vsec_delta_m="+strconv.FormatFloat(dV, 'f', 4, 64))

	return ProjectionResult{
		MethodID: MethodSlide3D,
		Eligible: el,
		State: &ProjectionState{
			MdProjM: ctx.Base.MD + adv, IncProjDeg: &incDeg, AziProjDeg: &aziDeg,
			NorthProjM: integ.North, EastProjM: integ.East, TvdProjM: integ.TVD,
		},
		Confidence: ProjectionConfidenceBreakdown{
			TotalScore: total, ConfidenceClass: ClassifyConfidence(total),
			EvidenceScore: evidence, GeometryScore: geom, FreshnessScore: fresh,
			StabilityScore: stab, DistanceScore: dist, Penalties: pens,
		},
		Assumptions: []ProjectionAssumption{
			{Code: "SLIDE_CONST_K", Detail: "Constant CurvatureObserved over AdvanceMD"},
			{Code: "SLIDE_TF_DIR", Detail: "ToolfaceAvg maps to curvature direction in local frame"},
		},
		InputUsage:  usage,
		Diagnostics: diag,
	}
}

// minBuildFraction is the least share of curvature that must show up as build or drop. Nearer to a
// pure turn (within 30 deg of 90 or 270), dividing by it would mostly amplify sensor noise.
const minBuildFraction = 0.5

// doglegRateFromBuildRate recovers total curvature from its build/drop component (CurvatureObserved):
// build = dogleg * cos(toolface). ok is false when the turn hides it or inclination moved against the toolface.
func doglegRateFromBuildRate(buildRate, toolfaceDeg float64) (dogleg float64, ok bool) {
	c := math.Cos(DegToRad(toolfaceDeg))
	if math.Abs(c) < minBuildFraction-1e-9 {
		return 0, false
	}
	dogleg = buildRate / c
	return dogleg, dogleg >= 0
}

// arcPositionNED advances from base along the minimum-curvature arc that ends at the given direction.
func arcPositionNED(base SurveyStationPose, incDeg, aziDeg, advanceM float64) (north, east, tvd float64) {
	mc := MinimumCurvature(0, DegToRad(base.IncDeg), DegToRad(base.AziDeg), advanceM, DegToRad(incDeg), DegToRad(aziDeg))
	return base.NorthM + mc.DNS, base.EastM + mc.DEW, base.TvdM + mc.DTVD
}

func canRunAdvance(ctx ProjectionContext) ProjectionEligibility {
	reasons := []string{}
	adv := advanceFromCtx(ctx)
	if math.IsNaN(adv) {
		reasons = append(reasons, "Missing AdvanceMD")
	} else if adv < 0 {
		reasons = append(reasons, "AdvanceMD negative")
	}
	return ProjectionEligibility{OK: len(reasons) == 0, Reasons: reasons, Warnings: nil}
}

func advanceFromCtx(ctx ProjectionContext) float64 {
	if ctx.Derived != nil && ctx.Derived.AdvanceMd.Valid {
		return ctx.Derived.AdvanceMd.Value
	}
	if ctx.Realtime.Latest.DepthBitM != nil {
		return *ctx.Realtime.Latest.DepthBitM - ctx.Base.MD
	}
	return math.NaN()
}

type slideCtxInfo struct {
	slideLike     bool
	toolface      *float64
	curvature     *float64
	tfStdDev      *float64
	hasInterval   bool
	usedActive    bool
	usedCompleted bool
}

func slideContext(ctx ProjectionContext) slideCtxInfo {
	out := slideCtxInfo{}
	if ctx.Derived == nil {
		return out
	}
	d := ctx.Derived
	var interval *SlideInterval
	if d.ActiveSlideInterval != nil {
		interval = d.ActiveSlideInterval
		out.usedActive = true
	} else if d.LastCompletedSlideInterval != nil {
		last := d.LastCompletedSlideInterval
		age := ctx.EvaluationTimeMs - last.EndTimeMs
		if age <= ctx.Policy.MaxAllowedSampleGapMs*2 {
			interval = last
			out.usedCompleted = true
		}
	}
	if interval == nil {
		return out
	}
	out.hasInterval = true
	tf, curv := interval.ToolfaceAvgDeg, interval.CurvatureObservedDegPer30m
	out.toolface = &tf
	out.curvature = &curv
	sd := interval.TfStdDevDeg
	out.tfStdDev = &sd

	rs := RigUnknown
	if d.RigState.Valid {
		rs = d.RigState.Value
	}
	switch rs {
	case RigDrillingSlide:
		out.slideLike = true
	case RigDrillingUnknown, RigDrillingRotate:
		age := ctx.EvaluationTimeMs - interval.EndTimeMs
		out.slideLike = out.usedActive || age <= ctx.Policy.MaxAllowedSampleGapMs
	}
	return out
}
