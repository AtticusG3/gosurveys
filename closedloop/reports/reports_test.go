package reports

import (
	"math"
	"strings"
	"testing"

	"github.com/kevynwatkins/gosurveys/closedloop/types"
)

const floatTol = 1e-9

func almostEqual(a, b, tol float64) bool {
	return math.Abs(a-b) < tol
}

func makeBaselineScore() types.ScoreResult {
	return types.ScoreResult{
		RunID:        "baseline-run",
		OverallScore: 50.0,
		Metrics: types.ScoreMetrics{
			MeanPositionalErrorM:   3.0,
			MeanTVDErrorM:          2.0,
			MeanIncErrorDeg:        1.0,
			MeanAziErrorDeg:        1.5,
			RMSPositionalErrorM:    4.0,
			MaxPositionalErrorM:    8.0,
			MedianPositionalErrorM: 2.5,
			P95PositionalErrorM:    7.0,
		},
		SliceMetrics: []types.SliceMetric{
			{SliceName: "0-500m", MatchCount: 10, MeanPositionalErrorM: 2.0},
			{SliceName: "500-1000m", MatchCount: 8, MeanPositionalErrorM: 4.0},
		},
		Guardrails: types.GuardrailCheck{Passed: true},
		MatchCount: 18,
	}
}

func makeCandidateScore() types.ScoreResult {
	return types.ScoreResult{
		RunID:        "candidate-run",
		OverallScore: 40.0,
		Metrics: types.ScoreMetrics{
			MeanPositionalErrorM:   2.0,
			MeanTVDErrorM:          1.5,
			MeanIncErrorDeg:        0.8,
			MeanAziErrorDeg:        1.0,
			RMSPositionalErrorM:    3.0,
			MaxPositionalErrorM:    6.0,
			MedianPositionalErrorM: 1.8,
			P95PositionalErrorM:    5.5,
		},
		SliceMetrics: []types.SliceMetric{
			{SliceName: "0-500m", MatchCount: 10, MeanPositionalErrorM: 1.5},
			{SliceName: "500-1000m", MatchCount: 8, MeanPositionalErrorM: 3.0},
		},
		Guardrails: types.GuardrailCheck{Passed: true},
		MatchCount: 18,
	}
}

func TestGenerateComparison_CorrectDeltas(t *testing.T) {
	baseline := makeBaselineScore()
	candidate := makeCandidateScore()

	report := GenerateComparison(baseline, candidate, "cand-1")

	expectedDelta := 40.0 - 50.0
	if !almostEqual(report.ScoreDelta, expectedDelta, floatTol) {
		t.Errorf("expected score delta=%f, got %f", expectedDelta, report.ScoreDelta)
	}

	if !almostEqual(report.MetricDeltas.MeanPositionalErrorM, 2.0-3.0, floatTol) {
		t.Errorf("mean positional delta: expected %f, got %f", 2.0-3.0, report.MetricDeltas.MeanPositionalErrorM)
	}
	if !almostEqual(report.MetricDeltas.MeanTVDErrorM, 1.5-2.0, floatTol) {
		t.Errorf("mean TVD delta: expected %f, got %f", 1.5-2.0, report.MetricDeltas.MeanTVDErrorM)
	}
	if !almostEqual(report.MetricDeltas.RMSPositionalErrorM, 3.0-4.0, floatTol) {
		t.Errorf("RMS delta: expected %f, got %f", 3.0-4.0, report.MetricDeltas.RMSPositionalErrorM)
	}

	if report.CandidateID != "cand-1" {
		t.Errorf("expected candidateID=cand-1, got %s", report.CandidateID)
	}
}

func TestGenerateComparison_SliceComparisons(t *testing.T) {
	baseline := makeBaselineScore()
	candidate := makeCandidateScore()

	report := GenerateComparison(baseline, candidate, "cand-1")

	if len(report.SliceComparisons) != 2 {
		t.Fatalf("expected 2 slice comparisons, got %d", len(report.SliceComparisons))
	}

	sc := report.SliceComparisons[0]
	if sc.SliceName != "0-500m" {
		t.Errorf("expected first slice 0-500m, got %s", sc.SliceName)
	}
	if !almostEqual(sc.Improvement, 2.0-1.5, floatTol) {
		t.Errorf("expected improvement=%f, got %f", 2.0-1.5, sc.Improvement)
	}
}

func TestRecommendation_Promote(t *testing.T) {
	baseline := makeBaselineScore()
	candidate := makeCandidateScore()

	report := GenerateComparison(baseline, candidate, "cand-1")

	if report.Recommendation != "promote" {
		t.Errorf("expected recommendation=promote (negative delta + guardrails passed), got %s", report.Recommendation)
	}
}

func TestRecommendation_Reject_GuardrailsFailed(t *testing.T) {
	baseline := makeBaselineScore()
	candidate := makeCandidateScore()
	candidate.Guardrails.Passed = false

	report := GenerateComparison(baseline, candidate, "cand-1")

	if report.Recommendation != "reject" {
		t.Errorf("expected recommendation=reject when guardrails fail, got %s", report.Recommendation)
	}
}

func TestRecommendation_Reject_Worse(t *testing.T) {
	baseline := makeBaselineScore()
	candidate := makeCandidateScore()
	candidate.OverallScore = 60.0

	report := GenerateComparison(baseline, candidate, "cand-1")

	if report.Recommendation != "reject" {
		t.Errorf("expected recommendation=reject when candidate is worse, got %s", report.Recommendation)
	}
}

func TestRecommendation_Review_Equal(t *testing.T) {
	baseline := makeBaselineScore()
	candidate := makeCandidateScore()
	candidate.OverallScore = baseline.OverallScore

	report := GenerateComparison(baseline, candidate, "cand-1")

	if report.Recommendation != "review" {
		t.Errorf("expected recommendation=review when scores equal, got %s", report.Recommendation)
	}
}

func TestFormatSummary_NonEmpty(t *testing.T) {
	baseline := makeBaselineScore()
	candidate := makeCandidateScore()
	report := GenerateComparison(baseline, candidate, "cand-1")

	summary := FormatSummary(report)

	if len(summary) == 0 {
		t.Fatal("expected non-empty summary")
	}
	if !strings.Contains(summary, "cand-1") {
		t.Error("summary should contain candidate ID")
	}
	if !strings.Contains(summary, "promote") {
		t.Error("summary should contain recommendation")
	}
	if !strings.Contains(summary, "Baseline Score") {
		t.Error("summary should contain 'Baseline Score'")
	}
	if !strings.Contains(summary, "Candidate Score") {
		t.Error("summary should contain 'Candidate Score'")
	}
	if !strings.Contains(summary, "Metric Deltas") {
		t.Error("summary should contain 'Metric Deltas'")
	}
}

func TestFormatSummary_WithSlices(t *testing.T) {
	baseline := makeBaselineScore()
	candidate := makeCandidateScore()
	report := GenerateComparison(baseline, candidate, "cand-1")

	summary := FormatSummary(report)
	if !strings.Contains(summary, "0-500m") {
		t.Error("summary should contain slice names")
	}
	if !strings.Contains(summary, "Slice Comparisons") {
		t.Error("summary should contain Slice Comparisons section")
	}
}

func TestGenerateComparison_EmptySlices(t *testing.T) {
	baseline := types.ScoreResult{OverallScore: 50, Guardrails: types.GuardrailCheck{Passed: true}}
	candidate := types.ScoreResult{OverallScore: 40, Guardrails: types.GuardrailCheck{Passed: true}}

	report := GenerateComparison(baseline, candidate, "cand-2")

	if len(report.SliceComparisons) != 0 {
		t.Errorf("expected 0 slice comparisons with no slices, got %d", len(report.SliceComparisons))
	}
	if report.Recommendation != "promote" {
		t.Errorf("expected promote, got %s", report.Recommendation)
	}
}

func TestGenerateComparison_MismatchedSlices(t *testing.T) {
	baseline := types.ScoreResult{
		OverallScore: 50,
		Guardrails:   types.GuardrailCheck{Passed: true},
		SliceMetrics: []types.SliceMetric{
			{SliceName: "0-500m", MeanPositionalErrorM: 3.0},
		},
	}
	candidate := types.ScoreResult{
		OverallScore: 40,
		Guardrails:   types.GuardrailCheck{Passed: true},
		SliceMetrics: []types.SliceMetric{
			{SliceName: "0-500m", MeanPositionalErrorM: 2.0},
			{SliceName: "500-1000m", MeanPositionalErrorM: 4.0},
		},
	}

	report := GenerateComparison(baseline, candidate, "cand-3")

	if len(report.SliceComparisons) != 2 {
		t.Errorf("expected 2 slice comparisons, got %d", len(report.SliceComparisons))
	}
}
