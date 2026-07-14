package survey

import "math"

// Projection method identifiers (must stay stable for UI / API).
const (
	MethodTangent          = "tangent"
	MethodTrendN           = "trend_n"
	MethodIncNearBitComp2D = "inc_near_bit_comp_2d"
	MethodSlide3D          = "slide_3d"
	MethodPDPDeadReckon    = "pdp_dead_reckon"
)

// Confidence classes from formal projection contracts.
const (
	ConfidenceHIGH     = "HIGH"
	ConfidenceMEDIUM   = "MEDIUM"
	ConfidenceLOW      = "LOW"
	ConfidenceFALLBACK = "FALLBACK"
)

// QualityFlag for derived signals.
const (
	QualityGOOD     = "GOOD"
	QualityUSABLE   = "USABLE"
	QualityDEGRADED = "DEGRADED"
	QualitySTALE    = "STALE"
	QualityINVALID  = "INVALID"
	QualityMISSING  = "MISSING"
)

// RigStateDerived is the interpreted drilling regime.
type RigStateDerived string

const (
	RigDrillingSlide   RigStateDerived = "DRILLING_SLIDE"
	RigDrillingRotate  RigStateDerived = "DRILLING_ROTATE"
	RigDrillingUnknown RigStateDerived = "DRILLING_UNKNOWN"
	RigOffBottom       RigStateDerived = "OFF_BOTTOM"
	RigConnection      RigStateDerived = "CONNECTION"
	RigReaming         RigStateDerived = "REAMING"
	RigTripping        RigStateDerived = "TRIPPING"
	RigUnknown         RigStateDerived = "UNKNOWN"
)

// CompensationMode for IncNearBitComp.
type CompensationMode string

const (
	CompNone               CompensationMode = "NONE"
	CompPassThroughFlagged CompensationMode = "PASS_THROUGH_FLAGGED"
	CompTFBendHeuristic    CompensationMode = "TF_BEND_HEURISTIC"
	CompEmpiricalResponse  CompensationMode = "EMPIRICAL_RESPONSE_MODEL"
)

// SurveyStationPose is authoritative survey geometry at a station (degrees for attitude at JSON edge).
type SurveyStationPose struct {
	MD     float64 `json:"md"`
	IncDeg float64 `json:"incDeg"`
	AziDeg float64 `json:"aziDeg"`
	NorthM float64 `json:"northM"`
	EastM  float64 `json:"eastM"`
	TvdM   float64 `json:"tvdM"`
	VSecM  float64 `json:"vSecM"`
}

// RealtimeSample is raw telemetry for derivation (degrees for angles).
type RealtimeSample struct {
	ID               string   `json:"id"`
	SampleTimeMs     int64    `json:"sampleTimeMs"`
	DepthBitM        *float64 `json:"depthBitM"`
	DepthHoleM       *float64 `json:"depthHoleM"`
	IncNearBitRawDeg *float64 `json:"incNearBitRawDeg"`
	ToolfaceRawDeg   *float64 `json:"toolfaceRawDeg"`
	RPM              *float64 `json:"rpm"`
	ROPMPerHr        *float64 `json:"ropMPerHr"`
	PumpTotalLpm     *float64 `json:"pumpTotalLpm"`
	RigStateHint     string   `json:"rigStateHint,omitempty"`
	RigSubStateHint  string   `json:"rigSubStateHint,omitempty"`
}

// RealtimeWindow is latest + recent causal samples.
type RealtimeWindow struct {
	Latest RealtimeSample   `json:"latest"`
	Recent []RealtimeSample `json:"recent"`
}

// SignalMeta accompanies derived values.
type SignalMeta struct {
	Source       string   `json:"source"`
	SampleTimeMs int64    `json:"sampleTimeMs"`
	Quality      string   `json:"quality"`
	Notes        []string `json:"notes,omitempty"`
}

// FloatWithMeta is a nullable float with quality meta.
type FloatWithMeta struct {
	Valid bool       `json:"valid"`
	Value float64    `json:"value"`
	Meta  SignalMeta `json:"meta"`
}

// RigStateWithMeta wraps RigStateDerived.
type RigStateWithMeta struct {
	Valid bool            `json:"valid"`
	Value RigStateDerived `json:"value"`
	Meta  SignalMeta      `json:"meta"`
}

// SlideInterval is a stabilized slide window product.
type SlideInterval struct {
	ID                         string  `json:"id"`
	StartTimeMs                int64   `json:"startTimeMs"`
	EndTimeMs                  int64   `json:"endTimeMs"`
	StartDepthBitM             float64 `json:"startDepthBitM"`
	EndDepthBitM               float64 `json:"endDepthBitM"`
	AdvanceMdM                 float64 `json:"advanceMdM"`
	ToolfaceAvgDeg             float64 `json:"toolfaceAvgDeg"`
	IncNearBitDeltaDeg         float64 `json:"incNearBitDeltaDeg"`
	CurvatureObservedDegPer30m float64 `json:"curvatureObservedDegPer30m"`
	StableSampleCount          int     `json:"stableSampleCount"`
	TfStdDevDeg                float64 `json:"tfStdDevDeg"`
}

// DerivedRealtimeSignals is the interpreted RT layer.
type DerivedRealtimeSignals struct {
	RigState                   RigStateWithMeta `json:"rigState"`
	AdvanceMd                  FloatWithMeta    `json:"advanceMd"`
	IncNearBitComp             FloatWithMeta    `json:"incNearBitComp"`
	ActiveSlideInterval        *SlideInterval   `json:"activeSlideInterval"`
	LastCompletedSlideInterval *SlideInterval   `json:"lastCompletedSlideInterval"`
	ToolfaceAvgActive          FloatWithMeta    `json:"toolfaceAvgActive"`
	IncNearBitDeltaActive      FloatWithMeta    `json:"incNearBitDeltaActive"`
	CurvatureObservedActive    FloatWithMeta    `json:"curvatureObservedActive"`
	PrevRigState               RigStateDerived  `json:"prevRigState,omitempty"`
}

// ProjectionPolicyRuntime mirrors TS ProjectionPolicyRuntime + lag.
type ProjectionPolicyRuntime struct {
	MaxProjectionAdvanceM   float64  `json:"maxProjectionAdvanceM"`
	MaxAllowedSampleGapMs   int64    `json:"maxAllowedSampleGapMs"`
	TrendMinRecentSurveys   int      `json:"trendMinRecentSurveys"`
	TrendMaxAziSpanDeg      float64  `json:"trendMaxAziSpanDeg"`
	Inc2dBlendWeight        float64  `json:"inc2dBlendWeight"`
	SlideMinRpmForRotate    float64  `json:"slideMinRpmForRotate"`
	SlideMaxRpmForSlide     float64  `json:"slideMaxRpmForSlide"`
	MinRopMPerHrForDrilling float64  `json:"minRopMPerHrForDrilling"`
	MotorBendDeg            *float64 `json:"motorBendDeg"`
	IncNearBitCompKb        float64  `json:"incNearBitCompKb"`
	StaleSignalThresholdMs  int64    `json:"staleSignalThresholdMs"`
	TelemetryLagSec         float64  `json:"telemetryLagSec"`
}

// DerivationPolicyRuntime mirrors TS DerivationPolicyRuntime.
type DerivationPolicyRuntime struct {
	RpmSlideMax                float64          `json:"rpmSlideMax"`
	RpmRotateMin               float64          `json:"rpmRotateMin"`
	MinRopForDrilling          float64          `json:"minRopForDrilling"`
	MinStableSlideSamples      int              `json:"minStableSlideSamples"`
	MinStableSlideDurationMs   int64            `json:"minStableSlideDurationMs"`
	MinStableSlideAdvanceM     float64          `json:"minStableSlideAdvanceM"`
	TfStabilityToleranceDeg    float64          `json:"tfStabilityToleranceDeg"`
	MaxAllowedSampleGapMs      int64            `json:"maxAllowedSampleGapMs"`
	CompensationMode           CompensationMode `json:"compensationMode"`
	SlideDeltaStartTrimSamples int              `json:"slideDeltaStartTrimSamples"`
	SlideDeltaEndTrimSamples   int              `json:"slideDeltaEndTrimSamples"`
	PumpOnLpm                  float64          `json:"pumpOnLpm"`
}

// DefaultProjectionPolicy returns sensible defaults matching the Tauri app.
func DefaultProjectionPolicy() ProjectionPolicyRuntime {
	return ProjectionPolicyRuntime{
		MaxProjectionAdvanceM:   200,
		MaxAllowedSampleGapMs:   120_000,
		TrendMinRecentSurveys:   3,
		TrendMaxAziSpanDeg:      45,
		Inc2dBlendWeight:        0.65,
		SlideMinRpmForRotate:    45,
		SlideMaxRpmForSlide:     20,
		MinRopMPerHrForDrilling: 0.25,
		IncNearBitCompKb:        1,
		StaleSignalThresholdMs:  300_000,
		TelemetryLagSec:         0,
	}
}

// DefaultDerivationPolicy returns Tauri-aligned slide gates.
func DefaultDerivationPolicy() DerivationPolicyRuntime {
	return DerivationPolicyRuntime{
		RpmSlideMax:                20,
		RpmRotateMin:               45,
		MinRopForDrilling:          0.25,
		MinStableSlideSamples:      4,
		MinStableSlideDurationMs:   30_000,
		MinStableSlideAdvanceM:     0.3,
		TfStabilityToleranceDeg:    25,
		MaxAllowedSampleGapMs:      120_000,
		CompensationMode:           CompTFBendHeuristic,
		SlideDeltaStartTrimSamples: 1,
		SlideDeltaEndTrimSamples:   1,
		PumpOnLpm:                  200,
	}
}

// PDPExtras supplies optional inputs for the pdp_dead_reckon method.
type PDPExtras struct {
	SlideTrend           *SegmentTrend   `json:"slideTrend,omitempty"`
	RotateTrend          *SegmentTrend   `json:"rotateTrend,omitempty"`
	DLSDegPerCL          float64         `json:"dlsDegPerCL"`
	Mode                 SlideRotateMode `json:"mode"`
	NearBitIncRad        float64         `json:"nearBitIncRad"`
	NearBitToolfaceHSRad float64         `json:"nearBitToolfaceHSRad"`
	RPM                  float64         `json:"rpm"`
	ROPMPerHr            float64         `json:"ropMPerHr"`
	UseMetricMD          bool            `json:"useMetricMD"`
}

// ProjectionContext is the frozen engine input.
type ProjectionContext struct {
	Base             SurveyStationPose        `json:"base"`
	RecentSurveys    []SurveyStationPose      `json:"recentSurveys"`
	Realtime         RealtimeWindow           `json:"realtime"`
	Derived          *DerivedRealtimeSignals  `json:"derived,omitempty"`
	Policy           ProjectionPolicyRuntime  `json:"policy"`
	Derivation       DerivationPolicyRuntime  `json:"derivation"`
	EvaluationTimeMs int64                    `json:"evaluationTimeMs"`
	VSADeg           float64                  `json:"vsaDeg"`
	PDP              PDPExtras                `json:"pdp"`
}

// ProjectionEligibility is canRun output.
type ProjectionEligibility struct {
	OK       bool     `json:"ok"`
	Reasons  []string `json:"reasons"`
	Warnings []string `json:"warnings"`
}

// ProjectionAssumption documents method assumptions.
type ProjectionAssumption struct {
	Code   string `json:"code"`
	Detail string `json:"detail"`
}

// ProjectionInputUsage tracks typed inputs consumed.
type ProjectionInputUsage struct {
	UsedSurveyBase             bool `json:"usedSurveyBase"`
	UsedRecentSurveys          bool `json:"usedRecentSurveys"`
	UsedAdvanceMd              bool `json:"usedAdvanceMd"`
	UsedIncNearBitComp         bool `json:"usedIncNearBitComp"`
	UsedIncNearBitDelta        bool `json:"usedIncNearBitDelta"`
	UsedToolfaceAvg            bool `json:"usedToolfaceAvg"`
	UsedCurvatureObserved      bool `json:"usedCurvatureObserved"`
	UsedActiveSlideInterval    bool `json:"usedActiveSlideInterval"`
	UsedCompletedSlideInterval bool `json:"usedCompletedSlideInterval"`
	UsedNearBitRaw             bool `json:"usedNearBitRaw"`
}

// ProjectionDiagnostics holds replay notes.
type ProjectionDiagnostics struct {
	AdvanceMdM                  *float64 `json:"advanceMdM"`
	EstimatedCurvatureDegPer30m *float64 `json:"estimatedCurvatureDegPer30m"`
	AverageToolfaceDeg          *float64 `json:"averageToolfaceDeg"`
	RecentSurveyCount           int      `json:"recentSurveyCount"`
	StaleSignals                []string `json:"staleSignals"`
	DegradedSignals             []string `json:"degradedSignals"`
	Notes                       []string `json:"notes"`
}

// PenaltyEntry is an explicit confidence deduction.
type PenaltyEntry struct {
	Code   string  `json:"code"`
	Points float64 `json:"points"`
	Detail string  `json:"detail"`
}

// ProjectionConfidenceBreakdown is the formal score model.
type ProjectionConfidenceBreakdown struct {
	TotalScore      float64        `json:"totalScore"`
	ConfidenceClass string         `json:"confidenceClass"`
	EvidenceScore   float64        `json:"evidenceScore"`
	GeometryScore   float64        `json:"geometryScore"`
	FreshnessScore  float64        `json:"freshnessScore"`
	StabilityScore  float64        `json:"stabilityScore"`
	DistanceScore   float64        `json:"distanceScore"`
	Penalties       []PenaltyEntry `json:"penalties"`
}

// ProjectionState is the projected bit pose (degrees).
type ProjectionState struct {
	MdProjM    float64  `json:"mdProjM"`
	IncProjDeg *float64 `json:"incProjDeg"`
	AziProjDeg *float64 `json:"aziProjDeg"`
	NorthProjM float64  `json:"northProjM"`
	EastProjM  float64  `json:"eastProjM"`
	TvdProjM   float64  `json:"tvdProjM"`
}

// ProjectionResult is one method output.
type ProjectionResult struct {
	MethodID    string                         `json:"methodId"`
	Eligible    ProjectionEligibility          `json:"eligible"`
	State       *ProjectionState               `json:"state"`
	Confidence  ProjectionConfidenceBreakdown  `json:"confidence"`
	Assumptions []ProjectionAssumption         `json:"assumptions"`
	InputUsage  ProjectionInputUsage           `json:"inputUsage"`
	Diagnostics ProjectionDiagnostics          `json:"diagnostics"`
}

// ProjectionEngineOutput is the hybrid selection result.
type ProjectionEngineOutput struct {
	Primary         ProjectionResult          `json:"primary"`
	Alternates      []ProjectionResult        `json:"alternates"`
	SelectionReason string                    `json:"selectionReason"`
	Derived         DerivedRealtimeSignals    `json:"derived"`
	AllResults      []ProjectionResult        `json:"allResults"`
}

func floatPtr(v float64) *float64 { return &v }

func wrapAziDeg(deg float64) float64 {
	o := math.Mod(deg, 360)
	if o < 0 {
		o += 360
	}
	return o
}

func clampIncDeg(deg float64) float64 {
	if deg < 0 {
		return 0
	}
	if deg > 180 {
		return 180
	}
	return deg
}
