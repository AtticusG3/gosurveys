package survey

import (
	"math"
	"testing"
)

func TestEvaluateSucopGateAlignedEnables(t *testing.T) {
	in := SucopGateInput{
		InclinationRad:     DegToRad(60),
		AzimuthRad:         DegToRad(10),
		DipAngleRad:        DegToRad(30),
		DeclinationRad:     DegToRad(10),
		TotalFieldExpected: 50000,
	}
	out := EvaluateSucopGate(in, SucopGateStateDisabled, SucopGateThresholds{
		EnableObservability:  0.20,
		DisableObservability: 0.15,
	})
	if !out.AllowSucop {
		t.Fatalf("expected allow, reasons=%v", out.Reasons)
	}
	if out.NextState != SucopGateStateEnabled {
		t.Fatalf("next state got %s", out.NextState)
	}
	if out.Observability < 0.99 {
		t.Fatalf("obs too low: %v", out.Observability)
	}
}

func TestEvaluateSucopGatePerpendicularDisables(t *testing.T) {
	in := SucopGateInput{
		InclinationRad:     DegToRad(0),
		AzimuthRad:         DegToRad(0),
		DipAngleRad:        DegToRad(0),
		DeclinationRad:     DegToRad(0),
		TotalFieldExpected: 50000,
	}
	out := EvaluateSucopGate(in, SucopGateStateDisabled, SucopGateThresholds{
		EnableObservability:  0.20,
		DisableObservability: 0.15,
	})
	if out.AllowSucop {
		t.Fatal("expected disable")
	}
	if out.NextState != SucopGateStateDisabled {
		t.Fatalf("next state got %s", out.NextState)
	}
	if out.Observability > 1e-12 {
		t.Fatalf("obs expected ~0 got %v", out.Observability)
	}
}

func TestEvaluateSucopGateHysteresis(t *testing.T) {
	thr := SucopGateThresholds{
		EnableObservability:  0.20,
		DisableObservability: 0.15,
	}
	// Force observability ~= 0.18 with dip=0 and inc=79.633 deg.
	inc := math.Acos(0.18)
	in := SucopGateInput{
		InclinationRad:     inc,
		AzimuthRad:         0,
		DipAngleRad:        DegToRad(90),
		DeclinationRad:     0,
		TotalFieldExpected: 50000,
	}
	disabledOut := EvaluateSucopGate(in, SucopGateStateDisabled, thr)
	if disabledOut.AllowSucop {
		t.Fatalf("expected disable while previous disabled, obs=%v", disabledOut.Observability)
	}
	enabledOut := EvaluateSucopGate(in, SucopGateStateEnabled, thr)
	if !enabledOut.AllowSucop {
		t.Fatalf("expected hold enabled while obs above disable threshold, obs=%v", enabledOut.Observability)
	}
}

func TestEvaluateSucopGateQcReasons(t *testing.T) {
	totalMeasured := 55000.0
	axialMeasured := 3000.0
	in := SucopGateInput{
		InclinationRad:     DegToRad(30),
		AzimuthRad:         DegToRad(10),
		DipAngleRad:        DegToRad(30),
		DeclinationRad:     DegToRad(10),
		TotalFieldExpected: 50000,
		TotalFieldMeasured: &totalMeasured,
		AxialFieldMeasured: &axialMeasured,
	}
	out := EvaluateSucopGate(in, SucopGateStateDisabled, SucopGateThresholds{
		EnableObservability:       0.20,
		DisableObservability:      0.15,
		UseMaxTotalFieldError:     true,
		MaxTotalFieldError:        1500,
		UseMaxAxialFieldError:     true,
		MaxAxialFieldError:        2500,
		UseMinPredictedAxialField: true,
		MinPredictedAxialField:    9000,
	})
	if out.AllowSucop {
		t.Fatal("expected disable due to qc")
	}
	reasonSet := map[SucopGateReason]bool{}
	for _, reason := range out.Reasons {
		reasonSet[reason] = true
	}
	if !reasonSet[SucopGateReasonTotalFieldMismatch] {
		t.Fatalf("expected total mismatch reason, reasons=%v", out.Reasons)
	}
}

func TestEvaluateSucopGateInvalidInput(t *testing.T) {
	in := SucopGateInput{
		InclinationRad:     math.NaN(),
		AzimuthRad:         0,
		DipAngleRad:        0,
		DeclinationRad:     0,
		TotalFieldExpected: 50000,
	}
	out := EvaluateSucopGate(in, SucopGateStateDisabled, SucopGateThresholds{})
	if out.AllowSucop {
		t.Fatal("expected invalid input to disable")
	}
	if len(out.Reasons) != 1 || out.Reasons[0] != SucopGateReasonInvalidInput {
		t.Fatalf("unexpected reasons=%v", out.Reasons)
	}
}
