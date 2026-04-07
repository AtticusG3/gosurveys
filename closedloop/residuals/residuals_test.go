package residuals

import (
	"math"
	"testing"

	"github.com/kevynwatkins/gosurveys/closedloop/types"
)

const floatTol = 1e-9

func almostEqual(a, b, tol float64) bool {
	return math.Abs(a-b) < tol
}

func makeTrainingMatches() []types.TruthMatch {
	return []types.TruthMatch{
		{
			Projection: types.ProjectionSnapshot{
				ProjectedTVD: 100, ProjectedNS: 10, ProjectedEW: 5,
				ProjectedIncDeg: 5, ProjectedAziDeg: 10,
			},
			TruthTVD: 102, TruthNS: 12, TruthEW: 6,
			TruthIncDeg: 6, TruthAziDeg: 11,
		},
		{
			Projection: types.ProjectionSnapshot{
				ProjectedTVD: 200, ProjectedNS: 20, ProjectedEW: 10,
				ProjectedIncDeg: 10, ProjectedAziDeg: 20,
			},
			TruthTVD: 204, TruthNS: 24, TruthEW: 12,
			TruthIncDeg: 12, TruthAziDeg: 22,
		},
	}
}

func TestNullModel_ReturnsZeroCorrections(t *testing.T) {
	nm := NewNullModel("null-1")

	if err := nm.Train(nil); err != nil {
		t.Fatalf("null model train should not error: %v", err)
	}

	snap := types.ProjectionSnapshot{ProjectedTVD: 100, ProjectedNS: 10}
	corr := nm.Predict(snap)

	if corr.TVDCorrectionM != 0 || corr.NSCorrectionM != 0 || corr.EWCorrectionM != 0 {
		t.Error("null model should return zero corrections")
	}
	if corr.IncCorrectionDeg != 0 || corr.AziCorrectionDeg != 0 {
		t.Error("null model should return zero angle corrections")
	}

	if nm.ID() != "null-1" {
		t.Errorf("expected ID=null-1, got %s", nm.ID())
	}
	if nm.Enabled() {
		t.Error("null model should not be enabled")
	}
}

func TestLinearResidualModel_TrainAndPredict(t *testing.T) {
	m := NewLinearResidualModel("linear-1", 1.0)
	matches := makeTrainingMatches()

	if m.Enabled() {
		t.Error("model should not be enabled before training")
	}

	if err := m.Train(matches); err != nil {
		t.Fatalf("train failed: %v", err)
	}

	if !m.Enabled() {
		t.Error("model should be enabled after training")
	}

	snap := types.ProjectionSnapshot{ProjectedTVD: 150, ProjectedNS: 15, ProjectedEW: 7}
	corr := m.Predict(snap)

	expectedTVD := ((102.0 - 100.0) + (204.0 - 200.0)) / 2.0
	expectedNS := ((12.0 - 10.0) + (24.0 - 20.0)) / 2.0
	expectedEW := ((6.0 - 5.0) + (12.0 - 10.0)) / 2.0

	if !almostEqual(corr.TVDCorrectionM, expectedTVD, floatTol) {
		t.Errorf("TVD correction: expected %f, got %f", expectedTVD, corr.TVDCorrectionM)
	}
	if !almostEqual(corr.NSCorrectionM, expectedNS, floatTol) {
		t.Errorf("NS correction: expected %f, got %f", expectedNS, corr.NSCorrectionM)
	}
	if !almostEqual(corr.EWCorrectionM, expectedEW, floatTol) {
		t.Errorf("EW correction: expected %f, got %f", expectedEW, corr.EWCorrectionM)
	}
}

func TestLinearResidualModel_GainFactor(t *testing.T) {
	m := NewLinearResidualModel("linear-half", 0.5)
	matches := makeTrainingMatches()
	_ = m.Train(matches)

	snap := types.ProjectionSnapshot{}
	corr := m.Predict(snap)

	fullGain := NewLinearResidualModel("linear-full", 1.0)
	_ = fullGain.Train(matches)
	fullCorr := fullGain.Predict(snap)

	if !almostEqual(corr.TVDCorrectionM, fullCorr.TVDCorrectionM*0.5, floatTol) {
		t.Errorf("gain=0.5: expected half of full correction, got %f vs %f",
			corr.TVDCorrectionM, fullCorr.TVDCorrectionM*0.5)
	}
}

func TestLinearResidualModel_GainClamped(t *testing.T) {
	m := NewLinearResidualModel("clamped-high", 2.0)
	matches := makeTrainingMatches()
	_ = m.Train(matches)
	corr := m.Predict(types.ProjectionSnapshot{})

	mFull := NewLinearResidualModel("full", 1.0)
	_ = mFull.Train(matches)
	fullCorr := mFull.Predict(types.ProjectionSnapshot{})

	if !almostEqual(corr.TVDCorrectionM, fullCorr.TVDCorrectionM, floatTol) {
		t.Errorf("gain clamped to 1.0: expected same as gain=1.0, got %f vs %f",
			corr.TVDCorrectionM, fullCorr.TVDCorrectionM)
	}

	mNeg := NewLinearResidualModel("clamped-neg", -1.0)
	_ = mNeg.Train(matches)
	negCorr := mNeg.Predict(types.ProjectionSnapshot{})
	if negCorr.TVDCorrectionM != 0 {
		t.Errorf("gain clamped to 0: expected 0, got %f", negCorr.TVDCorrectionM)
	}
}

func TestLinearResidualModel_TrainEmpty(t *testing.T) {
	m := NewLinearResidualModel("empty", 1.0)
	err := m.Train(nil)
	if err == nil {
		t.Error("expected error training on empty match set")
	}
	if m.Enabled() {
		t.Error("model should not be enabled after failed training")
	}
}

func TestLinearResidualModel_PredictBeforeTrain(t *testing.T) {
	m := NewLinearResidualModel("untrained", 1.0)
	corr := m.Predict(types.ProjectionSnapshot{})
	if corr.TVDCorrectionM != 0 || corr.NSCorrectionM != 0 {
		t.Error("untrained model should return zero corrections")
	}
}

func TestApply_CorrectlyAdjustsSnapshot(t *testing.T) {
	snap := types.ProjectionSnapshot{
		StepIndex:       1,
		WellID:          "w1",
		TimestampMs:     1000,
		FromMD:          100,
		ProjectedMD:     150,
		ProjectedTVD:    149,
		ProjectedNS:     10,
		ProjectedEW:     5,
		ProjectedIncDeg: 5,
		ProjectedAziDeg: 10,
		MethodUsed:      "tangent",
	}
	corr := types.ResidualCorrection{
		TVDCorrectionM:   2.0,
		NSCorrectionM:    1.5,
		EWCorrectionM:    0.5,
		IncCorrectionDeg: 0.3,
		AziCorrectionDeg: -0.2,
	}

	result := Apply(snap, corr)

	if !almostEqual(result.ProjectedTVD, 151, floatTol) {
		t.Errorf("expected TVD=151, got %f", result.ProjectedTVD)
	}
	if !almostEqual(result.ProjectedNS, 11.5, floatTol) {
		t.Errorf("expected NS=11.5, got %f", result.ProjectedNS)
	}
	if !almostEqual(result.ProjectedEW, 5.5, floatTol) {
		t.Errorf("expected EW=5.5, got %f", result.ProjectedEW)
	}
	if !almostEqual(result.ProjectedIncDeg, 5.3, floatTol) {
		t.Errorf("expected Inc=5.3, got %f", result.ProjectedIncDeg)
	}
	if !almostEqual(result.ProjectedAziDeg, 9.8, floatTol) {
		t.Errorf("expected Azi=9.8, got %f", result.ProjectedAziDeg)
	}

	if result.StepIndex != snap.StepIndex || result.WellID != snap.WellID ||
		result.TimestampMs != snap.TimestampMs || result.FromMD != snap.FromMD ||
		result.ProjectedMD != snap.ProjectedMD || result.MethodUsed != snap.MethodUsed {
		t.Error("non-corrected fields should be preserved")
	}
}

func TestApply_ZeroCorrection(t *testing.T) {
	snap := types.ProjectionSnapshot{
		ProjectedTVD:    100,
		ProjectedNS:     10,
		ProjectedEW:     5,
		ProjectedIncDeg: 5,
		ProjectedAziDeg: 10,
	}
	corr := types.ResidualCorrection{}

	result := Apply(snap, corr)

	if result.ProjectedTVD != 100 || result.ProjectedNS != 10 || result.ProjectedEW != 5 {
		t.Error("zero correction should leave snapshot unchanged")
	}
}

func TestLinearResidualModel_ID(t *testing.T) {
	m := NewLinearResidualModel("test-id-123", 1.0)
	if m.ID() != "test-id-123" {
		t.Errorf("expected ID=test-id-123, got %s", m.ID())
	}
}

func TestDisabledModelReturnsZero(t *testing.T) {
	nm := NewNullModel("null")
	if nm.Enabled() {
		t.Error("null model is disabled by definition")
	}
	corr := nm.Predict(types.ProjectionSnapshot{ProjectedTVD: 500})
	if corr.TVDCorrectionM != 0 {
		t.Errorf("disabled model should return 0, got %f", corr.TVDCorrectionM)
	}
}

func TestCorrectedMatches_AppliesTrainedModel(t *testing.T) {
	matches := makeTrainingMatches()
	m := NewLinearResidualModel("m1", 1.0)
	if err := m.Train(matches); err != nil {
		t.Fatal(err)
	}
	out, err := CorrectedMatches(matches, m)
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != len(matches) {
		t.Fatalf("len %d, want %d", len(out), len(matches))
	}
	if out[0].TruthTVD != matches[0].TruthTVD {
		t.Error("truth must be unchanged")
	}
	if out[0].Projection.ProjectedTVD == matches[0].Projection.ProjectedTVD {
		t.Error("expected projection to change after residual")
	}
}

func TestCorrectedMatches_RequiresEnabledModel(t *testing.T) {
	m := NewLinearResidualModel("m2", 1.0)
	_, err := CorrectedMatches(makeTrainingMatches(), m)
	if err == nil {
		t.Error("expected error when model not trained")
	}
}
