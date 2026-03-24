package survey

import "math"

type SucopGateState string

const (
	SucopGateStateEnabled  SucopGateState = "ENABLED"
	SucopGateStateDisabled SucopGateState = "DISABLED"
)

type SucopGateReason string

const (
	SucopGateReasonOK                        SucopGateReason = "OK"
	SucopGateReasonObservabilityTooLow       SucopGateReason = "OBSERVABILITY_TOO_LOW"
	SucopGateReasonPredictedAxialTooLow      SucopGateReason = "PREDICTED_AXIAL_FIELD_TOO_LOW"
	SucopGateReasonTotalFieldMismatch        SucopGateReason = "TOTAL_FIELD_MISMATCH"
	SucopGateReasonAxialFieldMismatch        SucopGateReason = "AXIAL_FIELD_MISMATCH"
	SucopGateReasonInvalidInput              SucopGateReason = "INVALID_INPUT"
	SucopGateReasonLegacyFormulaDisagreement SucopGateReason = "LEGACY_FORMULA_DISAGREEMENT"
)

type SucopGateMode string

const (
	SucopGateModeLegacyOnly SucopGateMode = "legacy_only"
	SucopGateModeAdvisory   SucopGateMode = "advisory"
	SucopGateModeAuthority  SucopGateMode = "authority"
)

type SucopGateVec3 struct {
	North float64
	East  float64
	Down  float64
}

type SucopGateDebug struct {
	ToolAxis          SucopGateVec3
	MagneticFieldUnit SucopGateVec3
	DotProduct        float64
}

type SucopGateThresholds struct {
	EnableObservability  float64
	DisableObservability float64

	UseMinPredictedAxialField bool
	MinPredictedAxialField    float64

	UseMaxTotalFieldError bool
	MaxTotalFieldError    float64

	UseMaxAxialFieldError bool
	MaxAxialFieldError    float64
}

type SucopGateInput struct {
	InclinationRad     float64
	AzimuthRad         float64
	DipAngleRad        float64
	DeclinationRad     float64
	TotalFieldExpected float64
	TotalFieldMeasured *float64
	AxialFieldMeasured *float64
}

type SucopGateResult struct {
	NextState           SucopGateState
	AllowSucop          bool
	Observability       float64
	PredictedAxialField float64
	TotalFieldError     *float64
	AxialFieldError     *float64
	Reasons             []SucopGateReason
	Debug               SucopGateDebug
}

func buildToolAxisNED(incRad, aziRad float64) SucopGateVec3 {
	si := math.Sin(incRad)
	return SucopGateVec3{
		North: si * math.Cos(aziRad),
		East:  si * math.Sin(aziRad),
		Down:  math.Cos(incRad),
	}
}

func buildMagneticFieldUnitNED(dipRad, declRad float64) SucopGateVec3 {
	horizontal := math.Cos(dipRad)
	return SucopGateVec3{
		North: horizontal * math.Cos(declRad),
		East:  horizontal * math.Sin(declRad),
		Down:  math.Sin(dipRad),
	}
}

func dotNED(a, b SucopGateVec3) float64 {
	return a.North*b.North + a.East*b.East + a.Down*b.Down
}

func finite(v float64) bool {
	return !math.IsNaN(v) && !math.IsInf(v, 0)
}

func normalizeThresholds(in SucopGateThresholds) SucopGateThresholds {
	out := in
	if !finite(out.EnableObservability) {
		out.EnableObservability = 0.20
	}
	if !finite(out.DisableObservability) {
		out.DisableObservability = 0.15
	}
	// Ensure hysteresis window is valid even if settings are misconfigured.
	if out.EnableObservability < out.DisableObservability {
		out.EnableObservability = out.DisableObservability
	}
	return out
}

func EvaluateSucopGate(input SucopGateInput, previousState SucopGateState, thresholds SucopGateThresholds) SucopGateResult {
	fail := func(reason SucopGateReason) SucopGateResult {
		return SucopGateResult{
			NextState:           SucopGateStateDisabled,
			AllowSucop:          false,
			Observability:       0,
			PredictedAxialField: 0,
			Reasons:             []SucopGateReason{reason},
			Debug: SucopGateDebug{
				ToolAxis:          SucopGateVec3{},
				MagneticFieldUnit: SucopGateVec3{},
				DotProduct:        0,
			},
		}
	}

	if !finite(input.InclinationRad) || !finite(input.AzimuthRad) || !finite(input.DipAngleRad) || !finite(input.DeclinationRad) || !finite(input.TotalFieldExpected) {
		return fail(SucopGateReasonInvalidInput)
	}
	if input.TotalFieldExpected <= 0 {
		return fail(SucopGateReasonInvalidInput)
	}

	thr := normalizeThresholds(thresholds)
	toolAxis := buildToolAxisNED(input.InclinationRad, input.AzimuthRad)
	fieldUnit := buildMagneticFieldUnitNED(input.DipAngleRad, input.DeclinationRad)
	rawDot := dotNED(toolAxis, fieldUnit)
	observability := math.Abs(rawDot)
	predictedAxial := math.Abs(input.TotalFieldExpected * rawDot)

	reasons := make([]SucopGateReason, 0, 4)

	geometryPass := false
	if previousState == SucopGateStateEnabled {
		geometryPass = observability > thr.DisableObservability
	} else {
		geometryPass = observability >= thr.EnableObservability
	}
	if !geometryPass {
		reasons = append(reasons, SucopGateReasonObservabilityTooLow)
	}

	predictedAxialPass := true
	if thr.UseMinPredictedAxialField {
		predictedAxialPass = predictedAxial >= thr.MinPredictedAxialField
		if !predictedAxialPass {
			reasons = append(reasons, SucopGateReasonPredictedAxialTooLow)
		}
	}

	totalFieldPass := true
	var totalFieldError *float64
	if input.TotalFieldMeasured != nil && finite(*input.TotalFieldMeasured) && thr.UseMaxTotalFieldError {
		v := math.Abs(*input.TotalFieldMeasured - input.TotalFieldExpected)
		totalFieldError = &v
		totalFieldPass = v <= thr.MaxTotalFieldError
		if !totalFieldPass {
			reasons = append(reasons, SucopGateReasonTotalFieldMismatch)
		}
	}

	axialFieldPass := true
	var axialFieldError *float64
	if input.AxialFieldMeasured != nil && finite(*input.AxialFieldMeasured) && thr.UseMaxAxialFieldError {
		v := math.Abs(math.Abs(*input.AxialFieldMeasured) - predictedAxial)
		axialFieldError = &v
		axialFieldPass = v <= thr.MaxAxialFieldError
		if !axialFieldPass {
			reasons = append(reasons, SucopGateReasonAxialFieldMismatch)
		}
	}

	allow := geometryPass && predictedAxialPass && totalFieldPass && axialFieldPass
	nextState := SucopGateStateDisabled
	if allow {
		nextState = SucopGateStateEnabled
	}
	if allow && len(reasons) == 0 {
		reasons = append(reasons, SucopGateReasonOK)
	}

	return SucopGateResult{
		NextState:           nextState,
		AllowSucop:          allow,
		Observability:       observability,
		PredictedAxialField: predictedAxial,
		TotalFieldError:     totalFieldError,
		AxialFieldError:     axialFieldError,
		Reasons:             reasons,
		Debug: SucopGateDebug{
			ToolAxis:          toolAxis,
			MagneticFieldUnit: fieldUnit,
			DotProduct:        rawDot,
		},
	}
}
