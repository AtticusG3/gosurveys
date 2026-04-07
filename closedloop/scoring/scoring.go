// Package scoring computes aggregate error metrics, slice breakdowns, tail
// risk statistics, guardrail checks, and a composite score from truth-matched
// projection data produced by the replay and truth resolution pipeline.
package scoring

import (
	"fmt"
	"math"
	"sort"
	"time"

	"github.com/kevynwatkins/gosurveys/closedloop/types"
)

// Version is the scoring algorithm version string.
const Version = "v1.0"

// Config controls scoring behaviour.
type Config struct {
	Guardrails types.GuardrailCheck
	// ThresholdM is the positional error threshold for tail risk counting.
	ThresholdM float64
}

// DefaultConfig returns a default scoring configuration.
func DefaultConfig() Config {
	return Config{
		Guardrails: types.DefaultGuardrails(),
		ThresholdM: 15.0,
	}
}

// mdSlice defines an MD-range bucket for slice metrics.
type mdSlice struct {
	name string
	lo   float64
	hi   float64
}

var defaultSlices = []mdSlice{
	{"0-500m", 0, 500},
	{"500-1000m", 500, 1000},
	{"1000-2000m", 1000, 2000},
	{"2000m+", 2000, math.Inf(1)},
}

// Score computes the full ScoreResult from truth-matched projections.
func Score(matches []types.TruthMatch, datasetID, configID, runID string, cfg Config) types.ScoreResult {
	now := time.Now().UTC()
	result := types.ScoreResult{
		RunID:          runID,
		DatasetID:      datasetID,
		ConfigID:       configID,
		ScoringVersion: Version,
		MatchCount:     len(matches),
		ComputedAt:     now,
	}

	if len(matches) == 0 {
		result.Guardrails = checkGuardrails(result.Metrics, result.TailRisk, 0, cfg.Guardrails)
		return result
	}

	errors := computePerMatchErrors(matches)
	result.Metrics = aggregateMetrics(errors)
	result.SliceMetrics = computeSliceMetrics(matches, errors)
	result.TailRisk = computeTailRisk(errors, cfg.ThresholdM)
	result.Guardrails = checkGuardrails(result.Metrics, result.TailRisk, len(matches), cfg.Guardrails)
	result.OverallScore = compositeScore(result.Metrics, result.TailRisk)

	return result
}

// perMatchError holds error values for one truth match.
type perMatchError struct {
	positionalM float64
	tvdM        float64
	incDeg      float64
	aziDeg      float64
	projMD      float64
}

func computePerMatchErrors(matches []types.TruthMatch) []perMatchError {
	out := make([]perMatchError, len(matches))
	for i, m := range matches {
		dTVD := m.Projection.ProjectedTVD - m.TruthTVD
		dNS := m.Projection.ProjectedNS - m.TruthNS
		dEW := m.Projection.ProjectedEW - m.TruthEW
		pos3D := math.Sqrt(dTVD*dTVD + dNS*dNS + dEW*dEW)

		out[i] = perMatchError{
			positionalM: pos3D,
			tvdM:        math.Abs(dTVD),
			incDeg:      math.Abs(m.Projection.ProjectedIncDeg - m.TruthIncDeg),
			aziDeg:      math.Abs(m.Projection.ProjectedAziDeg - m.TruthAziDeg),
			projMD:      m.Projection.ProjectedMD,
		}
	}
	return out
}

func aggregateMetrics(errors []perMatchError) types.ScoreMetrics {
	n := float64(len(errors))
	if n == 0 {
		return types.ScoreMetrics{}
	}

	var sumPos, sumTVD, sumInc, sumAzi float64
	var sumPosSq float64
	maxPos := 0.0
	posVals := make([]float64, len(errors))

	for i, e := range errors {
		sumPos += e.positionalM
		sumPosSq += e.positionalM * e.positionalM
		sumTVD += e.tvdM
		sumInc += e.incDeg
		sumAzi += e.aziDeg
		posVals[i] = e.positionalM
		if e.positionalM > maxPos {
			maxPos = e.positionalM
		}
	}

	sort.Float64s(posVals)

	return types.ScoreMetrics{
		MeanPositionalErrorM:   sumPos / n,
		MeanTVDErrorM:          sumTVD / n,
		MeanIncErrorDeg:        sumInc / n,
		MeanAziErrorDeg:        sumAzi / n,
		RMSPositionalErrorM:    math.Sqrt(sumPosSq / n),
		MaxPositionalErrorM:    maxPos,
		MedianPositionalErrorM: percentile(posVals, 0.50),
		P95PositionalErrorM:    percentile(posVals, 0.95),
	}
}

func computeSliceMetrics(matches []types.TruthMatch, errors []perMatchError) []types.SliceMetric {
	slices := make([]types.SliceMetric, len(defaultSlices))
	for si, s := range defaultSlices {
		slices[si].SliceName = s.name
		var sumPos, sumPosSq, sumTVD, sumInc, sumAzi float64
		cnt := 0
		for i, e := range errors {
			md := matches[i].Projection.ProjectedMD
			if md >= s.lo && md < s.hi {
				sumPos += e.positionalM
				sumPosSq += e.positionalM * e.positionalM
				sumTVD += e.tvdM
				sumInc += e.incDeg
				sumAzi += e.aziDeg
				cnt++
			}
		}
		slices[si].MatchCount = cnt
		if cnt > 0 {
			fn := float64(cnt)
			slices[si].MeanPositionalErrorM = sumPos / fn
			slices[si].RMSPositionalErrorM = math.Sqrt(sumPosSq / fn)
			slices[si].MeanTVDErrorM = sumTVD / fn
			slices[si].MeanIncErrorDeg = sumInc / fn
			slices[si].MeanAziErrorDeg = sumAzi / fn
		}
	}
	return slices
}

func computeTailRisk(errors []perMatchError, thresholdM float64) types.TailRiskStats {
	if len(errors) == 0 {
		return types.TailRiskStats{}
	}

	posVals := make([]float64, len(errors))
	for i, e := range errors {
		posVals[i] = e.positionalM
	}
	sort.Float64s(posVals)

	n := len(posVals)
	decileStart := n - n/10
	if decileStart >= n {
		decileStart = n - 1
	}
	worstDecile := posVals[decileStart:]

	var sumW, maxW float64
	for _, v := range worstDecile {
		sumW += v
		if v > maxW {
			maxW = v
		}
	}

	exceedCount := 0
	for _, v := range posVals {
		if v > thresholdM {
			exceedCount++
		}
	}

	return types.TailRiskStats{
		WorstDecileMeanErrorM:   sumW / float64(len(worstDecile)),
		WorstDecileMaxErrorM:    maxW,
		P99PositionalErrorM:     percentile(posVals, 0.99),
		ExceedsThresholdCount:   exceedCount,
		ExceedsThresholdPercent: float64(exceedCount) / float64(n) * 100,
	}
}

func checkGuardrails(metrics types.ScoreMetrics, tail types.TailRiskStats, matchCount int, g types.GuardrailCheck) types.GuardrailCheck {
	out := g
	out.Passed = true
	out.Failures = nil

	if matchCount < g.MinRequiredMatchCount {
		out.Passed = false
		out.Failures = append(out.Failures, fmt.Sprintf("match count %d < minimum %d", matchCount, g.MinRequiredMatchCount))
	}
	if metrics.MeanPositionalErrorM > g.MaxAllowedMeanErrorM {
		out.Passed = false
		out.Failures = append(out.Failures, fmt.Sprintf("mean positional error %.2fm > max %.2fm", metrics.MeanPositionalErrorM, g.MaxAllowedMeanErrorM))
	}
	if metrics.P95PositionalErrorM > g.MaxAllowedP95ErrorM {
		out.Passed = false
		out.Failures = append(out.Failures, fmt.Sprintf("P95 positional error %.2fm > max %.2fm", metrics.P95PositionalErrorM, g.MaxAllowedP95ErrorM))
	}
	if tail.WorstDecileMeanErrorM > g.MaxAllowedTailRiskM {
		out.Passed = false
		out.Failures = append(out.Failures, fmt.Sprintf("worst decile mean %.2fm > max %.2fm", tail.WorstDecileMeanErrorM, g.MaxAllowedTailRiskM))
	}

	return out
}

// compositeScore converts error metrics to a 0-100 score where higher is better.
// It uses a weighted combination of mean, P95, and tail risk errors, then
// normalises so that 0 error => 100, and saturates at 0 for large errors.
func compositeScore(metrics types.ScoreMetrics, tail types.TailRiskStats) float64 {
	const (
		wMean = 0.4
		wP95  = 0.3
		wTail = 0.3
		normM = 20.0 // reference error in metres for normalisation
	)
	weightedErr := wMean*metrics.MeanPositionalErrorM +
		wP95*metrics.P95PositionalErrorM +
		wTail*tail.WorstDecileMeanErrorM

	score := 100.0 - (weightedErr/normM)*100.0
	if score < 0 {
		score = 0
	}
	if score > 100 {
		score = 100
	}
	return score
}

// percentile returns the p-th percentile (0..1) from a sorted slice using linear interpolation.
func percentile(sorted []float64, p float64) float64 {
	n := len(sorted)
	if n == 0 {
		return 0
	}
	if n == 1 {
		return sorted[0]
	}
	idx := p * float64(n-1)
	lo := int(math.Floor(idx))
	hi := lo + 1
	if hi >= n {
		return sorted[n-1]
	}
	frac := idx - float64(lo)
	return sorted[lo]*(1-frac) + sorted[hi]*frac
}
