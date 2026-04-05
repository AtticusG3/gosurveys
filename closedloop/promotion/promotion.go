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
// It inspects guardrail thresholds, minimum match count, and improvement over baseline.
func EvaluateForPromotion(candidate types.CandidateRecord, guardrails types.GuardrailCheck) PromotionDecision {
	decision := PromotionDecision{
		Allowed:          true,
		GuardrailsPassed: true,
	}

	if !guardrails.Passed {
		decision.Allowed = false
		decision.GuardrailsPassed = false
		decision.Reasons = append(decision.Reasons, "guardrails did not pass")
		for _, f := range guardrails.Failures {
			decision.Reasons = append(decision.Reasons, fmt.Sprintf("guardrail failure: %s", f))
		}
	}

	hasScore := candidate.Score.RunID != ""
	if hasScore && candidate.Score.MatchCount < guardrails.MinRequiredMatchCount {
		decision.Allowed = false
		decision.Reasons = append(decision.Reasons,
			fmt.Sprintf("insufficient match count: %d < %d required",
				candidate.Score.MatchCount, guardrails.MinRequiredMatchCount))
	}

	if hasScore && candidate.BaselineScore != nil {
		if candidate.Score.OverallScore >= candidate.BaselineScore.OverallScore {
			decision.Allowed = false
			decision.Reasons = append(decision.Reasons,
				fmt.Sprintf("no improvement over baseline: candidate %.4f >= baseline %.4f",
					candidate.Score.OverallScore, candidate.BaselineScore.OverallScore))
		}
	}

	if !hasScore {
		decision.Allowed = false
		decision.Reasons = append(decision.Reasons, "candidate has no score")
	}

	if decision.Allowed {
		decision.Reasons = append(decision.Reasons, "all promotion criteria met")
	}

	return decision
}
