package reports

import (
	"fmt"
	"strings"

	"github.com/kevynwatkins/gosurveys/closedloop/types"
)

// GenerateComparison builds a head-to-head comparison report between
// a baseline and candidate scoring result.
func GenerateComparison(baseline, candidate types.ScoreResult, candidateID string) types.ComparisonReport {
	report := types.ComparisonReport{
		BaselineScore:  baseline,
		CandidateScore: candidate,
		CandidateID:    candidateID,
		ScoreDelta:     candidate.OverallScore - baseline.OverallScore,
		MetricDeltas:   computeMetricDeltas(baseline.Metrics, candidate.Metrics),
	}

	report.SliceComparisons = computeSliceComparisons(baseline.SliceMetrics, candidate.SliceMetrics)
	report.GuardrailsPassed = candidate.Guardrails.Passed
	report.Recommendation = determineRecommendation(report)

	return report
}

func computeMetricDeltas(baseline, candidate types.ScoreMetrics) types.ScoreMetrics {
	return types.ScoreMetrics{
		MeanPositionalErrorM:   candidate.MeanPositionalErrorM - baseline.MeanPositionalErrorM,
		MeanTVDErrorM:          candidate.MeanTVDErrorM - baseline.MeanTVDErrorM,
		MeanIncErrorDeg:        candidate.MeanIncErrorDeg - baseline.MeanIncErrorDeg,
		MeanAziErrorDeg:        candidate.MeanAziErrorDeg - baseline.MeanAziErrorDeg,
		RMSPositionalErrorM:    candidate.RMSPositionalErrorM - baseline.RMSPositionalErrorM,
		MaxPositionalErrorM:    candidate.MaxPositionalErrorM - baseline.MaxPositionalErrorM,
		MedianPositionalErrorM: candidate.MedianPositionalErrorM - baseline.MedianPositionalErrorM,
		P95PositionalErrorM:    candidate.P95PositionalErrorM - baseline.P95PositionalErrorM,
	}
}

func computeSliceComparisons(baselineSlices, candidateSlices []types.SliceMetric) []types.SliceComparison {
	baseMap := make(map[string]types.SliceMetric, len(baselineSlices))
	for _, s := range baselineSlices {
		baseMap[s.SliceName] = s
	}
	candMap := make(map[string]types.SliceMetric, len(candidateSlices))
	for _, s := range candidateSlices {
		candMap[s.SliceName] = s
	}

	seen := make(map[string]bool)
	var comparisons []types.SliceComparison

	for _, bs := range baselineSlices {
		seen[bs.SliceName] = true
		cs := candMap[bs.SliceName]
		comparisons = append(comparisons, types.SliceComparison{
			SliceName:        bs.SliceName,
			BaselineMeanErr:  bs.MeanPositionalErrorM,
			CandidateMeanErr: cs.MeanPositionalErrorM,
			Improvement:      bs.MeanPositionalErrorM - cs.MeanPositionalErrorM,
		})
	}

	for _, cs := range candidateSlices {
		if seen[cs.SliceName] {
			continue
		}
		comparisons = append(comparisons, types.SliceComparison{
			SliceName:        cs.SliceName,
			BaselineMeanErr:  0,
			CandidateMeanErr: cs.MeanPositionalErrorM,
			Improvement:      -cs.MeanPositionalErrorM,
		})
	}
	return comparisons
}

func determineRecommendation(report types.ComparisonReport) string {
	if !report.GuardrailsPassed {
		return "reject"
	}
	if report.ScoreDelta < 0 {
		return "promote"
	}
	if report.ScoreDelta == 0 {
		return "review"
	}
	return "reject"
}

// FormatSummary produces a human-readable text summary of a comparison report.
func FormatSummary(report types.ComparisonReport) string {
	var b strings.Builder

	fmt.Fprintf(&b, "Comparison Report for Candidate %s\n", report.CandidateID)
	fmt.Fprintf(&b, "=====================================\n\n")
	fmt.Fprintf(&b, "Baseline Score:  %.4f\n", report.BaselineScore.OverallScore)
	fmt.Fprintf(&b, "Candidate Score: %.4f\n", report.CandidateScore.OverallScore)
	fmt.Fprintf(&b, "Delta:           %+.4f\n\n", report.ScoreDelta)

	d := report.MetricDeltas
	fmt.Fprintf(&b, "Metric Deltas:\n")
	fmt.Fprintf(&b, "  %-30s %+.4f\n", "MeanPositionalErrorM", d.MeanPositionalErrorM)
	fmt.Fprintf(&b, "  %-30s %+.4f\n", "MeanTVDErrorM", d.MeanTVDErrorM)
	fmt.Fprintf(&b, "  %-30s %+.4f\n", "MeanIncErrorDeg", d.MeanIncErrorDeg)
	fmt.Fprintf(&b, "  %-30s %+.4f\n", "MeanAziErrorDeg", d.MeanAziErrorDeg)
	fmt.Fprintf(&b, "  %-30s %+.4f\n", "RMSPositionalErrorM", d.RMSPositionalErrorM)
	fmt.Fprintf(&b, "  %-30s %+.4f\n", "MaxPositionalErrorM", d.MaxPositionalErrorM)
	fmt.Fprintf(&b, "  %-30s %+.4f\n", "MedianPositionalErrorM", d.MedianPositionalErrorM)
	fmt.Fprintf(&b, "  %-30s %+.4f\n", "P95PositionalErrorM", d.P95PositionalErrorM)
	b.WriteString("\n")

	if len(report.SliceComparisons) > 0 {
		fmt.Fprintf(&b, "Slice Comparisons:\n")
		for _, sc := range report.SliceComparisons {
			fmt.Fprintf(&b, "  %-20s baseline=%.4f candidate=%.4f improvement=%+.4f\n",
				sc.SliceName, sc.BaselineMeanErr, sc.CandidateMeanErr, sc.Improvement)
		}
		b.WriteString("\n")
	}

	fmt.Fprintf(&b, "Guardrails Passed: %v\n", report.GuardrailsPassed)
	fmt.Fprintf(&b, "Recommendation:    %s\n", report.Recommendation)

	return b.String()
}
