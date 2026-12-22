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

// selectionOrder lists the methods the engine may pick, best first. A method earns a place by beating a
// straight hold in TestBacktestEngineBeatsHoldingStraight; the others still run, as alternates to compare.
// Confidence scores do not decide: ranking by them did worse than holding straight.
var selectionOrder = []string{MethodIncNearBitComp2D, MethodTangent}

func selectPrimary(candidates []ProjectionResult) (ProjectionResult, string) {
	for _, id := range selectionOrder {
		for _, c := range candidates {
			if c.MethodID == id {
				return c, "backtest_order"
			}
		}
	}
	return candidates[0], "first_eligible" // custom method sets only
}

// RunProjectionEngine derives signals if needed, runs all registered methods, and selects primary.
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

	primary, reason := selectPrimary(candidates)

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
