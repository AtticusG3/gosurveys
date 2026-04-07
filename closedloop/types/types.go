// Package types defines shared data structures for the closed-loop
// optimisation subsystem that replays historical wellbore data against the
// projection engine and scores the results.
package types

import (
	"encoding/json"
	"time"
)

// DatasetManifest describes a historical well dataset for replay.
type DatasetManifest struct {
	ID           string           `json:"id"`
	Name         string           `json:"name"`
	Description  string           `json:"description"`
	WellCount    int              `json:"wellCount"`
	RowCount     int              `json:"rowCount"`
	CreatedAt    time.Time        `json:"createdAt"`
	Version      string           `json:"version"`
	QualityStats DataQualityStats `json:"qualityStats"`
}

// DataQualityStats tracks data quality counts.
type DataQualityStats struct {
	TotalRows    int `json:"totalRows"`
	ValidRows    int `json:"validRows"`
	ExcludedRows int `json:"excludedRows"`
	NullSentinel int `json:"nullSentinel"`
}

// WellRecord is a single historical well for replay.
type WellRecord struct {
	WellID string    `json:"wellId"`
	Rows   []WellRow `json:"rows"`
}

// WellRow is one timestep in a historical well.
type WellRow struct {
	TimestampMs int64   `json:"timestampMs"`
	MD          float64 `json:"md"`
	Inc         float64 `json:"inc"`
	Azi         float64 `json:"azi"`
	TVD         float64 `json:"tvd"`
	NS          float64 `json:"ns"`
	EW          float64 `json:"ew"`
	BitDepthM   float64 `json:"bitDepthM"`
	HoleDepthM  float64 `json:"holeDepthM"`
	Gx          float64 `json:"gx"`
	Gy          float64 `json:"gy"`
	Gz          float64 `json:"gz"`
	Bx          float64 `json:"bx"`
	By          float64 `json:"by"`
	Bz          float64 `json:"bz"`
	RPM         float64 `json:"rpm"`
	ROPMPerHr   float64 `json:"ropMPerHr"`
	DLSDeg30m   float64 `json:"dlsDeg30m"`
	ToolfaceDeg float64 `json:"toolfaceDeg"`
	IsSurvey    bool    `json:"isSurvey"`
	QualityFlag string  `json:"qualityFlag"`
}

// ProjectionSnapshot captures one projection event during replay.
type ProjectionSnapshot struct {
	StepIndex       int     `json:"stepIndex"`
	WellID          string  `json:"wellId"`
	TimestampMs     int64   `json:"timestampMs"`
	FromMD          float64 `json:"fromMd"`
	ProjectedMD     float64 `json:"projectedMd"`
	ProjectedTVD    float64 `json:"projectedTvd"`
	ProjectedNS     float64 `json:"projectedNs"`
	ProjectedEW     float64 `json:"projectedEw"`
	ProjectedIncDeg float64 `json:"projectedIncDeg"`
	ProjectedAziDeg float64 `json:"projectedAziDeg"`
	MethodUsed      string  `json:"methodUsed"`
}

// TruthMatch pairs a projection with its resolved ground truth.
type TruthMatch struct {
	Projection   ProjectionSnapshot `json:"projection"`
	TruthMD      float64            `json:"truthMd"`
	TruthTVD     float64            `json:"truthTvd"`
	TruthNS      float64            `json:"truthNs"`
	TruthEW      float64            `json:"truthEw"`
	TruthIncDeg  float64            `json:"truthIncDeg"`
	TruthAziDeg  float64            `json:"truthAziDeg"`
	MatchQuality string             `json:"matchQuality"`
	MDDelta      float64            `json:"mdDelta"`
}

// OverlayConfig holds tunable parameters for the optimization overlay.
type OverlayConfig struct {
	ID          string             `json:"id"`
	Version     string             `json:"version"`
	Description string             `json:"description"`
	Parameters  map[string]float64 `json:"parameters"`
	CreatedAt   time.Time          `json:"createdAt"`
}

// ParameterBound defines the search range for one tunable parameter.
type ParameterBound struct {
	Name string  `json:"name"`
	Min  float64 `json:"min"`
	Max  float64 `json:"max"`
	Step float64 `json:"step"`
}

// DefaultParameterBounds returns the default search bounds.
func DefaultParameterBounds() []ParameterBound {
	return []ParameterBound{
		{Name: "tvd_correction_gain", Min: -0.1, Max: 0.1, Step: 0.01},
		{Name: "ns_correction_gain", Min: -0.1, Max: 0.1, Step: 0.01},
		{Name: "ew_correction_gain", Min: -0.1, Max: 0.1, Step: 0.01},
		{Name: "inc_correction_gain", Min: -0.05, Max: 0.05, Step: 0.005},
		{Name: "azi_correction_gain", Min: -0.05, Max: 0.05, Step: 0.005},
		{Name: "dls_scale_factor", Min: 0.8, Max: 1.2, Step: 0.02},
		{Name: "curvature_scale", Min: 0.8, Max: 1.2, Step: 0.02},
		{Name: "trend_blend_weight", Min: 0.0, Max: 1.0, Step: 0.1},
		{Name: "tangent_blend_weight", Min: 0.0, Max: 1.0, Step: 0.1},
	}
}

// ScoreResult holds the complete scoring output for a replay run.
type ScoreResult struct {
	RunID          string         `json:"runId"`
	DatasetID      string         `json:"datasetId"`
	ConfigID       string         `json:"configId"`
	ScoringVersion string         `json:"scoringVersion"`
	OverallScore   float64        `json:"overallScore"`
	Metrics        ScoreMetrics   `json:"metrics"`
	SliceMetrics   []SliceMetric  `json:"sliceMetrics"`
	TailRisk       TailRiskStats  `json:"tailRisk"`
	Guardrails     GuardrailCheck `json:"guardrails"`
	MatchCount     int            `json:"matchCount"`
	ComputedAt     time.Time      `json:"computedAt"`
}

// ScoreMetrics holds aggregate error statistics.
type ScoreMetrics struct {
	MeanPositionalErrorM   float64 `json:"meanPositionalErrorM"`
	MeanTVDErrorM          float64 `json:"meanTvdErrorM"`
	MeanIncErrorDeg        float64 `json:"meanIncErrorDeg"`
	MeanAziErrorDeg        float64 `json:"meanAziErrorDeg"`
	RMSPositionalErrorM    float64 `json:"rmsPositionalErrorM"`
	MaxPositionalErrorM    float64 `json:"maxPositionalErrorM"`
	MedianPositionalErrorM float64 `json:"medianPositionalErrorM"`
	P95PositionalErrorM    float64 `json:"p95PositionalErrorM"`
}

// SliceMetric holds error statistics for one MD-range slice.
type SliceMetric struct {
	SliceName            string  `json:"sliceName"`
	MatchCount           int     `json:"matchCount"`
	MeanPositionalErrorM float64 `json:"meanPositionalErrorM"`
	RMSPositionalErrorM  float64 `json:"rmsPositionalErrorM"`
	MeanTVDErrorM        float64 `json:"meanTvdErrorM"`
	MeanIncErrorDeg      float64 `json:"meanIncErrorDeg"`
	MeanAziErrorDeg      float64 `json:"meanAziErrorDeg"`
}

// TailRiskStats captures worst-case error behaviour.
type TailRiskStats struct {
	WorstDecileMeanErrorM   float64 `json:"worstDecileMeanErrorM"`
	WorstDecileMaxErrorM    float64 `json:"worstDecileMaxErrorM"`
	P99PositionalErrorM     float64 `json:"p99PositionalErrorM"`
	ExceedsThresholdCount   int     `json:"exceedsThresholdCount"`
	ExceedsThresholdPercent float64 `json:"exceedsThresholdPercent"`
}

// GuardrailCheck records whether production safety thresholds are met.
type GuardrailCheck struct {
	Passed                bool     `json:"passed"`
	Failures              []string `json:"failures"`
	MaxAllowedMeanErrorM  float64  `json:"maxAllowedMeanErrorM"`
	MaxAllowedP95ErrorM   float64  `json:"maxAllowedP95ErrorM"`
	MaxAllowedTailRiskM   float64  `json:"maxAllowedTailRiskM"`
	MinRequiredMatchCount int      `json:"minRequiredMatchCount"`
}

// DefaultGuardrails returns sensible production defaults.
func DefaultGuardrails() GuardrailCheck {
	return GuardrailCheck{
		MaxAllowedMeanErrorM:  5.0,
		MaxAllowedP95ErrorM:   15.0,
		MaxAllowedTailRiskM:   25.0,
		MinRequiredMatchCount: 10,
	}
}

// PromotionStatus tracks the lifecycle of a candidate.
type PromotionStatus string

const (
	StatusDraft     PromotionStatus = "draft"
	StatusEvaluated PromotionStatus = "evaluated"
	StatusApproved  PromotionStatus = "approved"
	StatusActive    PromotionStatus = "active"
	StatusRejected  PromotionStatus = "rejected"
	StatusArchived  PromotionStatus = "archived"
)

// CandidateRecord is an optimisation candidate in the registry.
type CandidateRecord struct {
	ID               string          `json:"id"`
	ParentID         string          `json:"parentId"`
	DatasetID        string          `json:"datasetId"`
	DatasetVersion   string          `json:"datasetVersion"`
	ScoringVersion   string          `json:"scoringVersion"`
	OverlayConfig    OverlayConfig   `json:"overlayConfig"`
	ResidualModelRef string          `json:"residualModelRef"`
	Score            ScoreResult     `json:"score"`
	BaselineScore    *ScoreResult    `json:"baselineScore,omitempty"`
	RuntimeMs        int64           `json:"runtimeMs"`
	Status           PromotionStatus `json:"status"`
	CreatedAt        time.Time       `json:"createdAt"`
	PromotedAt       *time.Time      `json:"promotedAt,omitempty"`
	PromotedBy       string          `json:"promotedBy,omitempty"`
	Notes            string          `json:"notes"`
}

// OptimisationRun tracks a single optimisation execution.
type OptimisationRun struct {
	ID          string          `json:"id"`
	DatasetID   string          `json:"datasetId"`
	Strategy    string          `json:"strategy"`
	Status      string          `json:"status"`
	Candidates  []string        `json:"candidates"`
	BestScore   float64         `json:"bestScore"`
	BaseScore   float64         `json:"baseScore"`
	Iterations  int             `json:"iterations"`
	StartedAt   time.Time       `json:"startedAt"`
	CompletedAt *time.Time      `json:"completedAt,omitempty"`
	Config      json.RawMessage `json:"config"`
}

// ResidualModel is an abstract reference to a trained residual correction model.
type ResidualModel struct {
	ID          string             `json:"id"`
	Type        string             `json:"type"`
	Version     string             `json:"version"`
	Weights     map[string]float64 `json:"weights"`
	CreatedAt   time.Time          `json:"createdAt"`
	DatasetID   string             `json:"datasetId"`
	Description string             `json:"description"`
}

// ResidualCorrection is the output of applying a residual model.
type ResidualCorrection struct {
	TVDCorrectionM   float64 `json:"tvdCorrectionM"`
	NSCorrectionM    float64 `json:"nsCorrectionM"`
	EWCorrectionM    float64 `json:"ewCorrectionM"`
	IncCorrectionDeg float64 `json:"incCorrectionDeg"`
	AziCorrectionDeg float64 `json:"aziCorrectionDeg"`
}

// ComparisonReport compares baseline vs candidate performance.
type ComparisonReport struct {
	BaselineScore    ScoreResult       `json:"baselineScore"`
	CandidateScore   ScoreResult       `json:"candidateScore"`
	CandidateID      string            `json:"candidateId"`
	ScoreDelta       float64           `json:"scoreDelta"`
	MetricDeltas     ScoreMetrics      `json:"metricDeltas"`
	SliceComparisons []SliceComparison `json:"sliceComparisons"`
	GuardrailsPassed bool              `json:"guardrailsPassed"`
	Recommendation   string            `json:"recommendation"`
}

// SliceComparison compares one MD-range slice between baseline and candidate.
type SliceComparison struct {
	SliceName        string  `json:"sliceName"`
	BaselineMeanErr  float64 `json:"baselineMeanErr"`
	CandidateMeanErr float64 `json:"candidateMeanErr"`
	Improvement      float64 `json:"improvement"`
}
