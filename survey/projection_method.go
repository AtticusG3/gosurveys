package survey

import "sync"

// ProjectionMethod is one parallel project-ahead estimator.
type ProjectionMethod interface {
	ID() string
	DisplayName() string
	CanRun(ctx ProjectionContext) ProjectionEligibility
	Project(ctx ProjectionContext) ProjectionResult
}

var (
	methodMu       sync.RWMutex
	defaultMethods []ProjectionMethod
)

func init() {
	RegisterDefaultProjectionMethods(
		tangentMethod{},
		trendNMethod{},
		inc2dMethod{},
		slide3dMethod{},
		pdpDeadReckonMethod{},
	)
}

// RegisterDefaultProjectionMethods replaces the default method set (tests / custom engines).
func RegisterDefaultProjectionMethods(methods ...ProjectionMethod) {
	methodMu.Lock()
	defer methodMu.Unlock()
	defaultMethods = append([]ProjectionMethod(nil), methods...)
}

// DefaultProjectionMethods returns a copy of the registered method list.
func DefaultProjectionMethods() []ProjectionMethod {
	methodMu.RLock()
	defer methodMu.RUnlock()
	out := make([]ProjectionMethod, len(defaultMethods))
	copy(out, defaultMethods)
	return out
}

// RunProjectionEngine derives signals if needed, runs all registered methods, ranks, and selects primary.
func RunProjectionEngine(ctx ProjectionContext) ProjectionEngineOutput {
	derived := ctx.Derived
	var derivedVal DerivedRealtimeSignals
	if derived == nil {
		derivedVal = DeriveRealtimeSignals(DeriveInput{
			SurveyAnchorMD:         ctx.Base.MD,
			Realtime:               ctx.Realtime,
			EvaluationTimeMs:       ctx.EvaluationTimeMs,
			StaleSignalThresholdMs: ctx.Policy.StaleSignalThresholdMs,
			MaxProjectionAdvanceM:  ctx.Policy.MaxProjectionAdvanceM,
			MotorBendDeg:           ctx.Policy.MotorBendDeg,
			IncNearBitCompKb:       ctx.Policy.IncNearBitCompKb,
			Policy:                 ctx.Derivation,
			TelemetryLagSec:        ctx.Policy.TelemetryLagSec,
			PrevRigState:           RigUnknown,
		})
		derived = &derivedVal
	} else {
		derivedVal = *derived
	}

	work := ctx
	work.Derived = derived

	methods := DefaultProjectionMethods()
	all := make([]ProjectionResult, 0, len(methods))
	for _, m := range methods {
		all = append(all, m.Project(work))
	}

	candidates := make([]ProjectionResult, 0, len(all))
	for _, r := range all {
		if r.Eligible.OK && r.State != nil {
			candidates = append(candidates, r)
		}
	}

	if len(candidates) == 0 {
		// best-effort: first eligible-ish tangent if present
		primary := all[0]
		for _, r := range all {
			if r.MethodID == MethodTangent {
				primary = r
				break
			}
		}
		return ProjectionEngineOutput{
			Primary:         primary,
			Alternates:      nil,
			SelectionReason: "no_eligible_methods_show_best_effort",
			Derived:         derivedVal,
			AllResults:      all,
		}
	}

	// Rank by score descending.
	for i := 0; i < len(candidates); i++ {
		for j := i + 1; j < len(candidates); j++ {
			if candidates[j].Confidence.TotalScore > candidates[i].Confidence.TotalScore {
				candidates[i], candidates[j] = candidates[j], candidates[i]
			}
		}
	}

	primary := candidates[0]
	reason := "highest_confidence_score"

	var slideRes, trendRes, pdpRes *ProjectionResult
	for i := range candidates {
		c := &candidates[i]
		switch c.MethodID {
		case MethodSlide3D:
			slideRes = c
		case MethodTrendN:
			trendRes = c
		case MethodPDPDeadReckon:
			pdpRes = c
		}
	}

	rs := RigUnknown
	if derived.RigState.Valid {
		rs = derived.RigState.Value
	}
	sliding := rs == RigDrillingSlide
	rotating := rs == RigDrillingRotate
	rocking := rs == RigDrillingUnknown

	if sliding && slideRes != nil && trendRes != nil &&
		slideRes.Confidence.TotalScore+5 >= trendRes.Confidence.TotalScore {
		primary = *slideRes
		reason = "tie_break_prefer_slide_when_slide_like"
	} else if rotating && trendRes != nil && slideRes != nil &&
		trendRes.Confidence.TotalScore+5 >= slideRes.Confidence.TotalScore {
		primary = *trendRes
		reason = "tie_break_prefer_trend_when_rotating"
	} else if rocking && pdpRes != nil && slideRes == nil &&
		pdpRes.Confidence.TotalScore+3 >= primary.Confidence.TotalScore {
		primary = *pdpRes
		reason = "tie_break_prefer_pdp_when_rocking_no_slide"
	}

	alternates := make([]ProjectionResult, 0, len(candidates)-1)
	for _, c := range candidates {
		if c.MethodID != primary.MethodID {
			alternates = append(alternates, c)
		}
	}

	return ProjectionEngineOutput{
		Primary:         primary,
		Alternates:      alternates,
		SelectionReason: reason,
		Derived:         derivedVal,
		AllResults:      all,
	}
}

// AdvanceMDFromDerived returns AdvanceMD or geometric fallback.
func AdvanceMDFromDerived(derived *DerivedRealtimeSignals, geomFallback float64) float64 {
	if derived != nil && derived.AdvanceMd.Valid && derived.AdvanceMd.Value >= 0 {
		return derived.AdvanceMd.Value
	}
	return geomFallback
}
