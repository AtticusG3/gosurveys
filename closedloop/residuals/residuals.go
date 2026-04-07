package residuals

import (
	"fmt"

	"github.com/kevynwatkins/gosurveys/closedloop/types"
)

// Model defines the interface for residual correction models.
type Model interface {
	Train(matches []types.TruthMatch) error
	Predict(snap types.ProjectionSnapshot) types.ResidualCorrection
	ID() string
	Enabled() bool
}

// LinearResidualModel computes mean residuals across all truth matches
// and applies them scaled by a configurable gain factor.
type LinearResidualModel struct {
	id      string
	gain    float64
	trained bool

	meanTVD float64
	meanNS  float64
	meanEW  float64
	meanInc float64
	meanAzi float64
}

// NewLinearResidualModel creates a linear residual model with the given ID and gain factor.
// Gain should be in (0, 1]; values outside this range are clamped.
func NewLinearResidualModel(id string, gain float64) *LinearResidualModel {
	if gain < 0 {
		gain = 0
	}
	if gain > 1 {
		gain = 1
	}
	return &LinearResidualModel{
		id:   id,
		gain: gain,
	}
}

// Train computes mean residual (truth - projection) for each dimension.
func (m *LinearResidualModel) Train(matches []types.TruthMatch) error {
	if len(matches) == 0 {
		return fmt.Errorf("residuals: cannot train on empty match set")
	}

	var sumTVD, sumNS, sumEW, sumInc, sumAzi float64
	for _, tm := range matches {
		sumTVD += tm.TruthTVD - tm.Projection.ProjectedTVD
		sumNS += tm.TruthNS - tm.Projection.ProjectedNS
		sumEW += tm.TruthEW - tm.Projection.ProjectedEW
		sumInc += tm.TruthIncDeg - tm.Projection.ProjectedIncDeg
		sumAzi += tm.TruthAziDeg - tm.Projection.ProjectedAziDeg
	}

	n := float64(len(matches))
	m.meanTVD = sumTVD / n
	m.meanNS = sumNS / n
	m.meanEW = sumEW / n
	m.meanInc = sumInc / n
	m.meanAzi = sumAzi / n
	m.trained = true

	return nil
}

// Predict returns the mean correction scaled by the gain factor.
func (m *LinearResidualModel) Predict(_ types.ProjectionSnapshot) types.ResidualCorrection {
	if !m.trained {
		return types.ResidualCorrection{}
	}
	return types.ResidualCorrection{
		TVDCorrectionM:   m.meanTVD * m.gain,
		NSCorrectionM:    m.meanNS * m.gain,
		EWCorrectionM:    m.meanEW * m.gain,
		IncCorrectionDeg: m.meanInc * m.gain,
		AziCorrectionDeg: m.meanAzi * m.gain,
	}
}

// ID returns the model identifier.
func (m *LinearResidualModel) ID() string { return m.id }

// Enabled returns true once the model has been trained.
func (m *LinearResidualModel) Enabled() bool { return m.trained }

// NullModel is a no-op residual model that always returns zero corrections.
type NullModel struct {
	id string
}

// NewNullModel creates a null (baseline) model.
func NewNullModel(id string) *NullModel {
	return &NullModel{id: id}
}

// Train is a no-op for the null model.
func (n *NullModel) Train(_ []types.TruthMatch) error { return nil }

// Predict always returns zero corrections.
func (n *NullModel) Predict(_ types.ProjectionSnapshot) types.ResidualCorrection {
	return types.ResidualCorrection{}
}

// ID returns the model identifier.
func (n *NullModel) ID() string { return n.id }

// Enabled always returns false for the null model.
func (n *NullModel) Enabled() bool { return false }

// CorrectedMatches applies a trained, enabled Model to each match's projection only,
// keeping truth fields unchanged. Used for offline evaluation of an additive residual
// layer on an existing truth-matched set (closed-loop optimisation using historical ground truth).
func CorrectedMatches(matches []types.TruthMatch, model Model) ([]types.TruthMatch, error) {
	if model == nil {
		return nil, fmt.Errorf("residuals: model is nil")
	}
	if !model.Enabled() {
		return nil, fmt.Errorf("residuals: model is not enabled (train first)")
	}
	out := make([]types.TruthMatch, len(matches))
	for i, m := range matches {
		out[i] = m
		out[i].Projection = Apply(m.Projection, model.Predict(m.Projection))
	}
	return out, nil
}

// Apply adds a residual correction to a projection snapshot, returning the corrected snapshot.
func Apply(snap types.ProjectionSnapshot, correction types.ResidualCorrection) types.ProjectionSnapshot {
	return types.ProjectionSnapshot{
		StepIndex:       snap.StepIndex,
		WellID:          snap.WellID,
		TimestampMs:     snap.TimestampMs,
		FromMD:          snap.FromMD,
		ProjectedMD:     snap.ProjectedMD,
		ProjectedTVD:    snap.ProjectedTVD + correction.TVDCorrectionM,
		ProjectedNS:     snap.ProjectedNS + correction.NSCorrectionM,
		ProjectedEW:     snap.ProjectedEW + correction.EWCorrectionM,
		ProjectedIncDeg: snap.ProjectedIncDeg + correction.IncCorrectionDeg,
		ProjectedAziDeg: snap.ProjectedAziDeg + correction.AziCorrectionDeg,
		MethodUsed:      snap.MethodUsed,
	}
}
