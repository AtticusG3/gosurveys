package survey

import "math"

type pdpDeadReckonMethod struct{}

func (pdpDeadReckonMethod) ID() string          { return MethodPDPDeadReckon }
func (pdpDeadReckonMethod) DisplayName() string { return "PDP Dead Reckoning" }

func (m pdpDeadReckonMethod) CanRun(ctx ProjectionContext) ProjectionEligibility {
	reasons := []string{}
	warnings := []string{}
	adv := advanceFromCtx(ctx)
	if math.IsNaN(adv) || adv < 0 {
		reasons = append(reasons, "Invalid AdvanceMD")
	}
	if ctx.Derived != nil && ctx.Derived.RigState.Valid {
		switch ctx.Derived.RigState.Value {
		case RigOffBottom, RigTripping, RigConnection:
			reasons = append(reasons, "RigState not drilling for pdp_dead_reckon")
		}
	}
	// Need either ROP or positive advance we can step as MD.
	rop := ctx.PDP.ROPMPerHr
	if rop <= 0 && ctx.Realtime.Latest.ROPMPerHr != nil {
		rop = *ctx.Realtime.Latest.ROPMPerHr
	}
	if rop <= 0 && (math.IsNaN(adv) || adv <= 0) {
		reasons = append(reasons, "Missing ROP and AdvanceMD for PDP step")
	}
	return ProjectionEligibility{OK: len(reasons) == 0, Reasons: reasons, Warnings: warnings}
}

func (m pdpDeadReckonMethod) Project(ctx ProjectionContext) ProjectionResult {
	usage := emptyUsage()
	usage.UsedSurveyBase = true
	usage.UsedAdvanceMd = true
	usage.UsedNearBitRaw = true
	adv := advanceFromCtx(ctx)
	el := m.CanRun(ctx)
	diag := emptyDiag()
	diag.AdvanceMdM = floatPtr(adv)
	diag.Notes = append(diag.Notes, "USES_PDP_LEGACY", "USES_NEAR_BIT_RAW")

	if !el.OK {
		r := ineligibleResult(MethodPDPDeadReckon, el.Reasons, el.Warnings)
		r.InputUsage = usage
		r.Diagnostics = diag
		r.Assumptions = pdpAssumptions()
		return r
	}

	prev := DeadReckonState{
		MD:  ctx.Base.MD,
		TVD: ctx.Base.TvdM,
		NS:  ctx.Base.NorthM,
		EW:  ctx.Base.EastM,
		Inc: DegToRad(ctx.Base.IncDeg),
		Azi: DegToRad(ctx.Base.AziDeg),
	}

	in := buildPDPInput(ctx, adv)
	out := ProjectDeadReckoning(prev, in)

	incDeg := RadToDeg(out.Inc)
	aziDeg := wrapAziDeg(RadToDeg(out.Azi))

	penalties := []PenaltyEntry{
		{Code: "P08", Points: 0, Detail: "pdp_dead_reckon capped at MEDIUM (raw near-bit path)"},
	}
	if adv > ctx.Policy.MaxProjectionAdvanceM {
		penalties = append(penalties, PenaltyEntry{Code: "P03", Points: 18, Detail: "Advance beyond policy"})
	}
	if ctx.Derived != nil && ctx.Derived.RigState.Valid && ctx.Derived.RigState.Value == RigDrillingUnknown {
		penalties = append(penalties, PenaltyEntry{Code: "P05", Points: 8, Detail: "Rocking / unknown slide-rotate band"})
	}
	frame, ok := BuildProjectionFrame(prev.Inc, prev.Azi)
	if !ok || frame.BlendWeight < 0.25 {
		penalties = append(penalties, PenaltyEntry{Code: "P04", Points: 20, Detail: "Near-vertical frame risk for PDP"})
	}

	evidence := 70.0
	if ctx.PDP.SlideTrend != nil || ctx.PDP.RotateTrend != nil {
		evidence = 85
	}
	geom := 60.0
	if ok {
		geom = 70
	}
	fresh, stab := 65.0, 55.0
	if in.Mode == ModeSlide {
		stab = 60
	} else if in.Mode == ModeRotate {
		stab = 70
	}
	dist := distanceScore(adv, ctx.Policy.MaxProjectionAdvanceM)
	total, pens := AssembleConfidenceScore(evidence, geom, fresh, stab, dist, penalties)
	total, cls := CapConfidenceAtMedium(total, ClassifyConfidence(total))

	return ProjectionResult{
		MethodID: MethodPDPDeadReckon,
		Eligible: el,
		State: &ProjectionState{
			MdProjM: out.MD, IncProjDeg: &incDeg, AziProjDeg: &aziDeg,
			NorthProjM: out.NS, EastProjM: out.EW, TvdProjM: out.TVD,
		},
		Confidence: ProjectionConfidenceBreakdown{
			TotalScore: total, ConfidenceClass: cls,
			EvidenceScore: evidence, GeometryScore: geom, FreshnessScore: fresh,
			StabilityScore: stab, DistanceScore: dist, Penalties: pens,
		},
		Assumptions: pdpAssumptions(),
		InputUsage:  usage,
		Diagnostics: diag,
	}
}

func pdpAssumptions() []ProjectionAssumption {
	return []ProjectionAssumption{
		{Code: "USES_PDP_LEGACY", Detail: "Uses ProjectDeadReckoning spherical PDP dogleg / BR-TR"},
		{Code: "USES_NEAR_BIT_RAW", Detail: "May consume near-bit inc / toolface raw-class inputs"},
	}
}

// buildPDPInput maps context into one DeadReckonInput spanning AdvanceMD.
// Mode is chosen with RPM hysteresis (wrapper-controlled; avoids ModeAuto hard cut).
func buildPDPInput(ctx ProjectionContext, advanceM float64) DeadReckonInput {
	rop := ctx.PDP.ROPMPerHr
	if rop <= 0 && ctx.Realtime.Latest.ROPMPerHr != nil {
		rop = *ctx.Realtime.Latest.ROPMPerHr
	}
	rpm := ctx.PDP.RPM
	if rpm == 0 && ctx.Realtime.Latest.RPM != nil {
		rpm = *ctx.Realtime.Latest.RPM
	}

	// Synthetic Δt so ROP×Δt ≈ AdvanceMD when ROP known; else use 1s with Direct MD via large ROP.
	var deltaT float64
	useMetric := ctx.PDP.UseMetricMD
	if !useMetric && ctx.PDP.ROPMPerHr == 0 {
		useMetric = true
	}
	if rop > 0 {
		deltaT = advanceM / rop * 3600.0
		if deltaT <= 0 {
			deltaT = 1
		}
	} else {
		// Force MD step: ROP = advanceM per hour, Δt = 3600s
		rop = advanceM
		if rop <= 0 {
			rop = 1e-6
		}
		deltaT = 3600
		useMetric = true
	}

	mode := ctx.PDP.Mode
	// Wrapper never uses legacy ModeAuto hard-cut; map Auto / unset → hysteresis.
	if mode == ModeAuto || (mode != ModeSlide && mode != ModeRotate) {
		mode = modeFromRigHysteresis(ctx, rpm)
	}

	// Prefer derived/raw signals; leave NaN so ProjectDeadReckoning keeps survey attitude when absent.
	nbInc := math.NaN()
	if ctx.Derived != nil && ctx.Derived.IncNearBitComp.Valid {
		nbInc = DegToRad(ctx.Derived.IncNearBitComp.Value)
	} else if ctx.Realtime.Latest.IncNearBitRawDeg != nil {
		nbInc = DegToRad(*ctx.Realtime.Latest.IncNearBitRawDeg)
	}
	// Explicit non-zero PDP override only (JSON cannot carry NaN).
	if math.IsNaN(nbInc) && ctx.PDP.NearBitIncRad != 0 {
		nbInc = ctx.PDP.NearBitIncRad
	}
	nbTF := 0.0
	if ctx.Derived != nil && ctx.Derived.ToolfaceAvgActive.Valid {
		nbTF = DegToRad(ctx.Derived.ToolfaceAvgActive.Value)
	} else if ctx.Realtime.Latest.ToolfaceRawDeg != nil {
		nbTF = DegToRad(*ctx.Realtime.Latest.ToolfaceRawDeg)
	} else if ctx.PDP.NearBitToolfaceHSRad != 0 {
		nbTF = ctx.PDP.NearBitToolfaceHSRad
	}

	dls := ctx.PDP.DLSDegPerCL
	if dls <= 0 && ctx.Derived != nil && ctx.Derived.CurvatureObservedActive.Valid {
		dls = ctx.Derived.CurvatureObservedActive.Value
	}

	return DeadReckonInput{
		DeltaTSec:            deltaT,
		NearBitIncRad:        nbInc,
		NearBitToolfaceHSRad: nbTF,
		RPM:                  rpm,
		ROPMPerHr:            rop,
		UseMetricMD:          useMetric,
		DLSDegPerCL:          dls,
		SlideTrend:           ctx.PDP.SlideTrend,
		RotateTrend:          ctx.PDP.RotateTrend,
		RotateRPMBelow:       ctx.Policy.SlideMaxRpmForSlide,
		RotateRPMAbove:       ctx.Policy.SlideMinRpmForRotate,
		Mode:                 mode,
	}
}

func modeFromRigHysteresis(ctx ProjectionContext, rpm float64) SlideRotateMode {
	slideMax := ctx.Policy.SlideMaxRpmForSlide
	rotMin := ctx.Policy.SlideMinRpmForRotate
	if ctx.Derived != nil && ctx.Derived.RigState.Valid {
		switch ctx.Derived.RigState.Value {
		case RigDrillingSlide:
			return ModeSlide
		case RigDrillingRotate:
			return ModeRotate
		}
	}
	// Hysteresis when unknown: prefer rotate only if clearly above rotMin; otherwise slide if clearly below.
	if rpm >= rotMin {
		return ModeRotate
	}
	if rpm <= slideMax {
		return ModeSlide
	}
	// Mid band (rocking): soft bias toward slide dogleg with prior TF rather than thrashing.
	return ModeSlide
}
