package promotion

import (
	"fmt"
	"testing"

	"github.com/kevynwatkins/gosurveys/closedloop/types"
)

func TestCanPromote_ValidTransitions(t *testing.T) {
	tests := []struct {
		from    types.PromotionStatus
		to      types.PromotionStatus
		allowed bool
	}{
		{types.StatusDraft, types.StatusEvaluated, true},
		{types.StatusDraft, types.StatusRejected, true},
		{types.StatusDraft, types.StatusActive, false},
		{types.StatusDraft, types.StatusArchived, false},
		{types.StatusEvaluated, types.StatusApproved, true},
		{types.StatusEvaluated, types.StatusRejected, true},
		{types.StatusEvaluated, types.StatusActive, false},
		{types.StatusApproved, types.StatusActive, true},
		{types.StatusApproved, types.StatusRejected, true},
		{types.StatusApproved, types.StatusArchived, true},
		{types.StatusApproved, types.StatusDraft, false},
		{types.StatusActive, types.StatusArchived, true},
		{types.StatusActive, types.StatusDraft, false},
		{types.StatusRejected, types.StatusArchived, true},
		{types.StatusRejected, types.StatusDraft, false},
		{types.StatusArchived, types.StatusDraft, false},
		{types.StatusArchived, types.StatusActive, false},
	}

	for _, tt := range tests {
		t.Run(fmt.Sprintf("%s->%s", tt.from, tt.to), func(t *testing.T) {
			got := CanPromote(tt.from, tt.to)
			if got != tt.allowed {
				t.Errorf("CanPromote(%s, %s) = %v, want %v", tt.from, tt.to, got, tt.allowed)
			}
		})
	}
}

func TestCanPromote_UnknownStatus(t *testing.T) {
	got := CanPromote(types.PromotionStatus("unknown"), types.StatusDraft)
	if got {
		t.Error("expected false for unknown status")
	}
}

func TestEvaluateForPromotion_PassingGuardrails(t *testing.T) {
	candidate := types.CandidateRecord{
		Score: types.ScoreResult{
			RunID:        "run-1",
			OverallScore: 70,
			MatchCount:   20,
			Guardrails: types.GuardrailCheck{
				Passed:                true,
				MinRequiredMatchCount: 10,
			},
		},
		BaselineScore: &types.ScoreResult{
			RunID:        "baseline",
			OverallScore: 50,
			MatchCount:   20,
		},
	}

	decision := EvaluateForPromotion(candidate)

	if !decision.Allowed {
		t.Errorf("expected promotion allowed, reasons: %v", decision.Reasons)
	}
	if !decision.GuardrailsPassed {
		t.Error("expected guardrails passed")
	}
}

func TestEvaluateForPromotion_FailingGuardrails(t *testing.T) {
	candidate := types.CandidateRecord{
		Score: types.ScoreResult{
			RunID:        "run-1",
			OverallScore: 70,
			MatchCount:   20,
			Guardrails: types.GuardrailCheck{
				Passed:                false,
				Failures:              []string{"mean error too high"},
				MinRequiredMatchCount: 10,
			},
		},
		BaselineScore: &types.ScoreResult{
			RunID:        "baseline",
			OverallScore: 50,
			MatchCount:   20,
		},
	}

	decision := EvaluateForPromotion(candidate)

	if decision.Allowed {
		t.Error("expected promotion not allowed with failing guardrails")
	}
	if decision.GuardrailsPassed {
		t.Error("expected guardrails not passed")
	}
	if len(decision.Reasons) == 0 {
		t.Error("expected reasons for rejection")
	}
}

func TestEvaluateForPromotion_MinMatchCount(t *testing.T) {
	candidate := types.CandidateRecord{
		Score: types.ScoreResult{
			RunID:        "run-1",
			OverallScore: 70,
			MatchCount:   5,
			Guardrails: types.GuardrailCheck{
				Passed:                true,
				MinRequiredMatchCount: 10,
			},
		},
		BaselineScore: &types.ScoreResult{
			RunID:        "baseline",
			OverallScore: 40,
			MatchCount:   20,
		},
	}

	decision := EvaluateForPromotion(candidate)

	if decision.Allowed {
		t.Error("expected promotion not allowed with insufficient matches")
	}
}

func TestEvaluateForPromotion_NoImprovementOverBaseline(t *testing.T) {
	candidate := types.CandidateRecord{
		Score: types.ScoreResult{
			RunID:        "run-1",
			OverallScore: 40,
			MatchCount:   20,
			Guardrails: types.GuardrailCheck{
				Passed:                true,
				MinRequiredMatchCount: 10,
			},
		},
		BaselineScore: &types.ScoreResult{
			RunID:        "baseline",
			OverallScore: 50,
			MatchCount:   20,
		},
	}

	decision := EvaluateForPromotion(candidate)

	if decision.Allowed {
		t.Error("expected promotion not allowed when candidate does not beat baseline")
	}
}

func TestEvaluateForPromotion_TieBaselineNotAllowed(t *testing.T) {
	candidate := types.CandidateRecord{
		Score: types.ScoreResult{
			RunID:        "run-1",
			OverallScore: 50,
			MatchCount:   20,
			Guardrails: types.GuardrailCheck{
				Passed:                true,
				MinRequiredMatchCount: 10,
			},
		},
		BaselineScore: &types.ScoreResult{
			RunID:        "baseline",
			OverallScore: 50,
			MatchCount:   20,
		},
	}

	decision := EvaluateForPromotion(candidate)

	if decision.Allowed {
		t.Error("expected promotion not allowed when candidate ties baseline (strict improvement required)")
	}
}

func TestEvaluateForPromotion_NoScore(t *testing.T) {
	candidate := types.CandidateRecord{}

	decision := EvaluateForPromotion(candidate)

	if decision.Allowed {
		t.Error("expected promotion not allowed when candidate has no score")
	}
}

func TestEvaluateForPromotion_GuardrailFailWithMultipleFailures(t *testing.T) {
	candidate := types.CandidateRecord{
		Score: types.ScoreResult{
			RunID:        "run-1",
			OverallScore: 70,
			MatchCount:   20,
			Guardrails: types.GuardrailCheck{
				Passed:                false,
				Failures:              []string{"mean error too high", "P95 error too high"},
				MinRequiredMatchCount: 10,
			},
		},
		BaselineScore: &types.ScoreResult{
			RunID:        "baseline",
			OverallScore: 50,
			MatchCount:   20,
		},
	}

	decision := EvaluateForPromotion(candidate)

	if decision.Allowed {
		t.Error("expected promotion not allowed with multiple guardrail failures")
	}
	if len(decision.Reasons) < 3 {
		t.Errorf("expected at least 3 reasons (1 guardrails + 2 failures), got %d", len(decision.Reasons))
	}
}

func TestEvaluateForPromotion_NoBaseline(t *testing.T) {
	candidate := types.CandidateRecord{
		Score: types.ScoreResult{
			RunID:        "run-1",
			OverallScore: 30,
			MatchCount:   20,
			Guardrails: types.GuardrailCheck{
				Passed:                true,
				MinRequiredMatchCount: 10,
			},
		},
	}

	decision := EvaluateForPromotion(candidate)

	if !decision.Allowed {
		t.Errorf("expected promotion allowed without baseline comparison, reasons: %v", decision.Reasons)
	}
}
