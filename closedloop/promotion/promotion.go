package promotion

import (
	"fmt"

	"github.com/kevynwatkins/gosurveys/closedloop/types"
)

// ValidTransitions maps each status to the statuses it may transition to.
var ValidTransitions = map[types.PromotionStatus][]types.PromotionStatus{
	types.StatusDraft:     {types.StatusEvaluated, types.StatusRejected},
	types.StatusEvaluated: {types.StatusApproved, types.StatusRejected},
	types.StatusApproved:  {types.StatusActive, types.StatusRejected, types.StatusArchived},
	types.StatusActive:    {types.StatusArchived},
	types.StatusRejected:  {types.StatusArchived},
	types.StatusArchived:  {},
}

// CanPromote returns true if transitioning from current to next is allowed.
func CanPromote(current, next types.PromotionStatus) bool {
	allowed, ok := ValidTransitions[current]
	if !ok {
		return false
	}
	for _, s := range allowed {
		if s == next {
			return true
		}
	}
	return false
}

// PromotionDecision captures the outcome of evaluating a candidate for promotion.
type PromotionDecision struct {
	Allowed          bool     `json:"allowed"`
	Reasons          []string `json:"reasons"`
	GuardrailsPassed bool     `json:"guardrails_passed"`
}

// EvaluateForPromotion checks whether a candidate meets the criteria for promotion.
// It uses guardrail results from the candidate's scored run (candidate.Score.Guardrails),
// enforces minimum match count from those guardrails (with defaults if unset), and
// requires strict score improvement over baseline when a baseline is present (overall
// score is higher-is-better; see scoring.compositeScore).
func EvaluateForPromotion(candidate types.CandidateRecord) PromotionDecision {
	decision := PromotionDecision{
		Allowed:          true,
		GuardrailsPassed: true,
	}

	hasScore := candidate.Score.RunID != ""
	if !hasScore {
		decision.Allowed = false
		decision.GuardrailsPassed = false
		decision.Reasons = append(decision.Reasons, "candidate has no score")
		return decision
	}

	g := candidate.Score.Guardrails
	base := types.DefaultGuardrails()
	if g.MinRequiredMatchCount == 0 {
		g.MinRequiredMatchCount = base.MinRequiredMatchCount
	}
	if g.MaxAllowedMeanErrorM == 0 {
		g.MaxAllowedMeanErrorM = base.MaxAllowedMeanErrorM
	}
	if g.MaxAllowedP95ErrorM == 0 {
		g.MaxAllowedP95ErrorM = base.MaxAllowedP95ErrorM
	}
	if g.MaxAllowedTailRiskM == 0 {
		g.MaxAllowedTailRiskM = base.MaxAllowedTailRiskM
	}

	decision.GuardrailsPassed = g.Passed
	if !g.Passed {
		decision.Allowed = false
		decision.Reasons = append(decision.Reasons, "guardrails did not pass")
		for _, f := range g.Failures {
			decision.Reasons = append(decision.Reasons, fmt.Sprintf("guardrail failure: %s", f))
		}
	}

	if candidate.Score.MatchCount < g.MinRequiredMatchCount {
		decision.Allowed = false
		decision.Reasons = append(decision.Reasons,
			fmt.Sprintf("insufficient match count: %d < %d required",
				candidate.Score.MatchCount, g.MinRequiredMatchCount))
	}

	if candidate.BaselineScore != nil && candidate.BaselineScore.RunID != "" {
		if candidate.Score.OverallScore <= candidate.BaselineScore.OverallScore {
			decision.Allowed = false
			decision.Reasons = append(decision.Reasons,
				fmt.Sprintf("no improvement over baseline: candidate %.4f <= baseline %.4f (higher score is better)",
					candidate.Score.OverallScore, candidate.BaselineScore.OverallScore))
		}
	}

	if decision.Allowed {
		decision.Reasons = append(decision.Reasons, "all promotion criteria met")
	}

	return decision
}
