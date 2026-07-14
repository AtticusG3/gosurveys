package survey

import "math"

// ClassifyConfidence maps total score to class bands.
func ClassifyConfidence(score float64) string {
	if score >= 80 {
		return ConfidenceHIGH
	}
	if score >= 60 {
		return ConfidenceMEDIUM
	}
	if score >= 35 {
		return ConfidenceLOW
	}
	return ConfidenceFALLBACK
}

// AssembleConfidenceScore applies the formal weighted model.
func AssembleConfidenceScore(
	evidence, geometry, freshness, stability, distance float64,
	penalties []PenaltyEntry,
) (total float64, outPenalties []PenaltyEntry) {
	raw := 0.30*evidence + 0.20*geometry + 0.15*freshness + 0.20*stability + 0.15*distance
	var pen float64
	for _, p := range penalties {
		pen += p.Points
	}
	total = math.Max(0, math.Min(100, raw-pen))
	return total, penalties
}

// CapConfidenceAtMedium forces HIGH down to MEDIUM (tangent / 2d / pdp policy).
func CapConfidenceAtMedium(total float64, class string) (float64, string) {
	if class == ConfidenceHIGH {
		return math.Min(total, 79), ConfidenceMEDIUM
	}
	return total, class
}

// IneligibleConfidence is the empty score for failed canRun.
func IneligibleConfidence() ProjectionConfidenceBreakdown {
	return ProjectionConfidenceBreakdown{
		TotalScore:      0,
		ConfidenceClass: ConfidenceFALLBACK,
		Penalties: []PenaltyEntry{{
			Code:   "INELIGIBLE",
			Points: 0,
			Detail: "Method is not eligible",
		}},
	}
}

func distanceScore(advanceM, maxAdvanceM float64) float64 {
	lim := maxAdvanceM
	if lim < 1e-6 {
		lim = 1e-6
	}
	return 100 * math.Max(0, 1-advanceM/lim)
}

func emptyUsage() ProjectionInputUsage { return ProjectionInputUsage{} }

func emptyDiag() ProjectionDiagnostics {
	return ProjectionDiagnostics{
		StaleSignals:    nil,
		DegradedSignals: nil,
		Notes:           nil,
	}
}

func ineligibleResult(methodID string, reasons, warnings []string) ProjectionResult {
	return ProjectionResult{
		MethodID: methodID,
		Eligible: ProjectionEligibility{OK: false, Reasons: reasons, Warnings: warnings},
		State:    nil,
		Confidence: IneligibleConfidence(),
		Assumptions: nil,
		InputUsage:  emptyUsage(),
		Diagnostics: ProjectionDiagnostics{Notes: reasons},
	}
}
