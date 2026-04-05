package scoring

import (
	"math"
	"testing"

	"github.com/kevynwatkins/gosurveys/closedloop/types"
)

const floatTol = 1e-6

func almostEqual(a, b, tol float64) bool {
	return math.Abs(a-b) < tol
}

func makeZeroErrorMatches(n int) []types.TruthMatch {
	matches := make([]types.TruthMatch, n)
	for i := 0; i < n; i++ {
		md := float64(100 + i*50)
		matches[i] = types.TruthMatch{
			Projection: types.ProjectionSnapshot{
				ProjectedMD:     md,
				ProjectedTVD:    md * 0.99,
				ProjectedNS:     float64(i),
				ProjectedEW:     float64(i) * 0.5,
				ProjectedIncDeg: 5,
				ProjectedAziDeg: 10,
			},
			TruthMD:     md,
			TruthTVD:    md * 0.99,
			TruthNS:     float64(i),
			TruthEW:     float64(i) * 0.5,
			TruthIncDeg: 5,
			TruthAziDeg: 10,
		}
	}
	return matches
}

func makeKnownErrorMatches() []types.TruthMatch {
	return []types.TruthMatch{
		{
			Projection: types.ProjectionSnapshot{
				ProjectedMD: 100, ProjectedTVD: 100, ProjectedNS: 0, ProjectedEW: 0,
				ProjectedIncDeg: 5, ProjectedAziDeg: 10,
			},
			TruthMD: 100, TruthTVD: 101, TruthNS: 1, TruthEW: 1,
			TruthIncDeg: 6, TruthAziDeg: 11,
		},
		{
			Projection: types.ProjectionSnapshot{
				ProjectedMD: 200, ProjectedTVD: 200, ProjectedNS: 5, ProjectedEW: 5,
				ProjectedIncDeg: 10, ProjectedAziDeg: 15,
			},
			TruthMD: 200, TruthTVD: 202, TruthNS: 7, TruthEW: 6,
			TruthIncDeg: 12, TruthAziDeg: 17,
		},
		{
			Projection: types.ProjectionSnapshot{
				ProjectedMD: 600, ProjectedTVD: 590, ProjectedNS: 20, ProjectedEW: 10,
				ProjectedIncDeg: 20, ProjectedAziDeg: 30,
			},
			TruthMD: 600, TruthTVD: 593, TruthNS: 22, TruthEW: 11,
			TruthIncDeg: 22, TruthAziDeg: 32,
		},
		{
			Projection: types.ProjectionSnapshot{
				ProjectedMD: 1500, ProjectedTVD: 1400, ProjectedNS: 100, ProjectedEW: 50,
				ProjectedIncDeg: 45, ProjectedAziDeg: 90,
			},
			TruthMD: 1500, TruthTVD: 1401, TruthNS: 101, TruthEW: 51,
			TruthIncDeg: 46, TruthAziDeg: 91,
		},
	}
}

func TestScore_ZeroErrors(t *testing.T) {
	matches := makeZeroErrorMatches(20)
	cfg := DefaultConfig()
	result := Score(matches, "ds-1", "cfg-1", "run-1", cfg)

	if !almostEqual(result.Metrics.MeanPositionalErrorM, 0, floatTol) {
		t.Errorf("zero error: mean positional error should be 0, got %f", result.Metrics.MeanPositionalErrorM)
	}
	if !almostEqual(result.Metrics.RMSPositionalErrorM, 0, floatTol) {
		t.Errorf("zero error: RMS should be 0, got %f", result.Metrics.RMSPositionalErrorM)
	}
	if !almostEqual(result.OverallScore, 100, floatTol) {
		t.Errorf("zero error: overall score should be 100, got %f", result.OverallScore)
	}
	if !result.Guardrails.Passed {
		t.Errorf("zero error: guardrails should pass, failures: %v", result.Guardrails.Failures)
	}
}

func TestScore_KnownErrors(t *testing.T) {
	matches := makeKnownErrorMatches()
	cfg := Config{
		Guardrails: types.GuardrailCheck{
			MaxAllowedMeanErrorM:  10.0,
			MaxAllowedP95ErrorM:   30.0,
			MaxAllowedTailRiskM:   50.0,
			MinRequiredMatchCount: 2,
		},
		ThresholdM: 15.0,
	}
	result := Score(matches, "ds-1", "cfg-1", "run-1", cfg)

	if result.MatchCount != 4 {
		t.Errorf("expected match count=4, got %d", result.MatchCount)
	}
	if result.Metrics.MeanPositionalErrorM <= 0 {
		t.Error("expected non-zero mean positional error")
	}
	if result.Metrics.MaxPositionalErrorM < result.Metrics.MeanPositionalErrorM {
		t.Error("max should be >= mean")
	}
	if result.Metrics.RMSPositionalErrorM < result.Metrics.MeanPositionalErrorM {
		t.Error("RMS should be >= mean")
	}
	if result.OverallScore < 0 || result.OverallScore > 100 {
		t.Errorf("score out of range: %f", result.OverallScore)
	}
}

func TestScore_GuardrailFail_MeanError(t *testing.T) {
	matches := makeKnownErrorMatches()
	cfg := Config{
		Guardrails: types.GuardrailCheck{
			MaxAllowedMeanErrorM:  0.001,
			MaxAllowedP95ErrorM:   100,
			MaxAllowedTailRiskM:   100,
			MinRequiredMatchCount: 1,
		},
		ThresholdM: 15.0,
	}
	result := Score(matches, "ds", "cfg", "run", cfg)

	if result.Guardrails.Passed {
		t.Error("guardrails should fail when mean error threshold is very low")
	}
}

func TestScore_GuardrailFail_MatchCount(t *testing.T) {
	matches := makeKnownErrorMatches()
	cfg := Config{
		Guardrails: types.GuardrailCheck{
			MaxAllowedMeanErrorM:  100,
			MaxAllowedP95ErrorM:   100,
			MaxAllowedTailRiskM:   100,
			MinRequiredMatchCount: 1000,
		},
		ThresholdM: 15.0,
	}
	result := Score(matches, "ds", "cfg", "run", cfg)

	if result.Guardrails.Passed {
		t.Error("guardrails should fail when match count is below minimum")
	}
}

func TestScore_SliceBreakdown(t *testing.T) {
	matches := makeKnownErrorMatches()
	cfg := DefaultConfig()
	result := Score(matches, "ds", "cfg", "run", cfg)

	if len(result.SliceMetrics) == 0 {
		t.Fatal("expected slice metrics")
	}

	sliceNames := map[string]bool{}
	totalInSlices := 0
	for _, s := range result.SliceMetrics {
		sliceNames[s.SliceName] = true
		totalInSlices += s.MatchCount
	}

	if !sliceNames["0-500m"] {
		t.Error("expected 0-500m slice")
	}
	if !sliceNames["1000-2000m"] {
		t.Error("expected 1000-2000m slice")
	}
	if totalInSlices != len(matches) {
		t.Errorf("slice match total %d != overall %d", totalInSlices, len(matches))
	}
}

func TestScore_TailRisk(t *testing.T) {
	matches := makeKnownErrorMatches()
	cfg := Config{
		Guardrails: types.GuardrailCheck{
			MaxAllowedMeanErrorM:  100,
			MaxAllowedP95ErrorM:   100,
			MaxAllowedTailRiskM:   100,
			MinRequiredMatchCount: 1,
		},
		ThresholdM: 0.5,
	}
	result := Score(matches, "ds", "cfg", "run", cfg)

	if result.TailRisk.WorstDecileMeanErrorM <= 0 {
		t.Error("expected non-zero worst decile mean")
	}
	if result.TailRisk.WorstDecileMaxErrorM < result.TailRisk.WorstDecileMeanErrorM {
		t.Error("worst decile max should be >= mean")
	}
	if result.TailRisk.ExceedsThresholdCount == 0 {
		t.Error("expected some exceeding threshold with very low threshold")
	}
}

func TestScore_EmptyMatches(t *testing.T) {
	cfg := DefaultConfig()
	result := Score(nil, "ds", "cfg", "run", cfg)

	if result.MatchCount != 0 {
		t.Errorf("expected 0 matches, got %d", result.MatchCount)
	}
	if result.OverallScore != 0 {
		t.Errorf("expected 0 score for empty, got %f", result.OverallScore)
	}
	if result.Guardrails.Passed {
		t.Error("guardrails should fail with 0 matches")
	}
}

func TestScore_SingleMatch(t *testing.T) {
	matches := []types.TruthMatch{{
		Projection: types.ProjectionSnapshot{
			ProjectedMD: 100, ProjectedTVD: 100, ProjectedNS: 0, ProjectedEW: 0,
			ProjectedIncDeg: 5, ProjectedAziDeg: 10,
		},
		TruthMD: 100, TruthTVD: 101, TruthNS: 1, TruthEW: 1,
		TruthIncDeg: 6, TruthAziDeg: 11,
	}}

	cfg := Config{
		Guardrails: types.GuardrailCheck{
			MaxAllowedMeanErrorM:  100,
			MaxAllowedP95ErrorM:   100,
			MaxAllowedTailRiskM:   100,
			MinRequiredMatchCount: 1,
		},
		ThresholdM: 15.0,
	}
	result := Score(matches, "ds", "cfg", "run", cfg)

	if result.MatchCount != 1 {
		t.Errorf("expected 1 match, got %d", result.MatchCount)
	}
	if result.Metrics.MeanPositionalErrorM <= 0 {
		t.Error("expected positive error for non-zero differences")
	}
	if result.Metrics.MedianPositionalErrorM != result.Metrics.MeanPositionalErrorM {
		t.Errorf("with 1 match, median should equal mean: %f vs %f",
			result.Metrics.MedianPositionalErrorM, result.Metrics.MeanPositionalErrorM)
	}
}

func TestScore_AllGuardrailsPass(t *testing.T) {
	matches := makeZeroErrorMatches(20)
	cfg := Config{
		Guardrails: types.GuardrailCheck{
			MaxAllowedMeanErrorM:  100,
			MaxAllowedP95ErrorM:   100,
			MaxAllowedTailRiskM:   100,
			MinRequiredMatchCount: 5,
		},
		ThresholdM: 15.0,
	}
	result := Score(matches, "ds", "cfg", "run", cfg)

	if !result.Guardrails.Passed {
		t.Errorf("expected all guardrails to pass, failures: %v", result.Guardrails.Failures)
	}
	if len(result.Guardrails.Failures) != 0 {
		t.Errorf("expected no failures, got %v", result.Guardrails.Failures)
	}
}

func TestScore_CompositeScore_ClampedAt100(t *testing.T) {
	matches := makeZeroErrorMatches(20)
	cfg := DefaultConfig()
	result := Score(matches, "ds", "cfg", "run", cfg)

	if result.OverallScore > 100 {
		t.Errorf("score should be clamped at 100, got %f", result.OverallScore)
	}
	if !almostEqual(result.OverallScore, 100, 0.01) {
		t.Errorf("zero error matches should produce score=100, got %f", result.OverallScore)
	}
}

func TestScore_CompositeScore_ModerateErrors(t *testing.T) {
	matches := makeKnownErrorMatches()
	cfg := Config{
		Guardrails: types.GuardrailCheck{
			MaxAllowedMeanErrorM:  100,
			MaxAllowedP95ErrorM:   100,
			MaxAllowedTailRiskM:   100,
			MinRequiredMatchCount: 1,
		},
		ThresholdM: 15.0,
	}
	result := Score(matches, "ds", "cfg", "run", cfg)

	if result.OverallScore <= 0 || result.OverallScore >= 100 {
		t.Errorf("moderate errors should produce score between 0 and 100, got %f", result.OverallScore)
	}
}

func TestScore_GuardrailFail_P95Error(t *testing.T) {
	matches := makeKnownErrorMatches()
	cfg := Config{
		Guardrails: types.GuardrailCheck{
			MaxAllowedMeanErrorM:  100,
			MaxAllowedP95ErrorM:   0.001,
			MaxAllowedTailRiskM:   100,
			MinRequiredMatchCount: 1,
		},
		ThresholdM: 15.0,
	}
	result := Score(matches, "ds", "cfg", "run", cfg)

	if result.Guardrails.Passed {
		t.Error("guardrails should fail when P95 threshold is very low")
	}
}

func TestScore_GuardrailFail_TailRisk(t *testing.T) {
	matches := makeKnownErrorMatches()
	cfg := Config{
		Guardrails: types.GuardrailCheck{
			MaxAllowedMeanErrorM:  100,
			MaxAllowedP95ErrorM:   100,
			MaxAllowedTailRiskM:   0.001,
			MinRequiredMatchCount: 1,
		},
		ThresholdM: 15.0,
	}
	result := Score(matches, "ds", "cfg", "run", cfg)

	if result.Guardrails.Passed {
		t.Error("guardrails should fail when tail risk threshold is very low")
	}
}

func TestPercentile(t *testing.T) {
	sorted := []float64{1, 2, 3, 4, 5, 6, 7, 8, 9, 10}

	p50 := percentile(sorted, 0.50)
	if !almostEqual(p50, 5.5, 0.01) {
		t.Errorf("P50 expected ~5.5, got %f", p50)
	}

	p0 := percentile(sorted, 0.0)
	if !almostEqual(p0, 1, floatTol) {
		t.Errorf("P0 expected 1, got %f", p0)
	}

	p100 := percentile(sorted, 1.0)
	if !almostEqual(p100, 10, floatTol) {
		t.Errorf("P100 expected 10, got %f", p100)
	}

	pEmpty := percentile(nil, 0.5)
	if pEmpty != 0 {
		t.Errorf("percentile of empty should be 0, got %f", pEmpty)
	}
}
