package types

import "testing"

func TestDefaultParameterBounds(t *testing.T) {
	bounds := DefaultParameterBounds()
	if len(bounds) == 0 {
		t.Fatal("expected non-empty default parameter bounds")
	}

	for _, b := range bounds {
		if b.Name == "" {
			t.Error("parameter bound has empty name")
		}
		if b.Min > b.Max {
			t.Errorf("parameter %s: min %f > max %f", b.Name, b.Min, b.Max)
		}
		if b.Step <= 0 {
			t.Errorf("parameter %s: step %f should be positive", b.Name, b.Step)
		}
	}
}

func TestDefaultGuardrails(t *testing.T) {
	g := DefaultGuardrails()
	if g.MaxAllowedMeanErrorM <= 0 {
		t.Error("expected positive MaxAllowedMeanErrorM")
	}
	if g.MaxAllowedP95ErrorM <= 0 {
		t.Error("expected positive MaxAllowedP95ErrorM")
	}
	if g.MaxAllowedTailRiskM <= 0 {
		t.Error("expected positive MaxAllowedTailRiskM")
	}
	if g.MinRequiredMatchCount <= 0 {
		t.Error("expected positive MinRequiredMatchCount")
	}
}
