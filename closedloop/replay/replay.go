// Package replay implements a historical replay harness that feeds well data
// through the projection adapter one timestep at a time, ensuring no future
// data leakage, and collects projection snapshots for truth resolution.
package replay

import (
	"sort"

	"github.com/kevynwatkins/gosurveys/closedloop/adapter"
	"github.com/kevynwatkins/gosurveys/closedloop/types"
)

// HarnessConfig controls how the replay harness behaves.
type HarnessConfig struct {
	Overlay *types.OverlayConfig
}

// ReplayResult is the aggregate output of replaying an entire dataset.
type ReplayResult struct {
	DatasetID   string             `json:"datasetId"`
	WellResults []WellReplayResult `json:"wellResults"`
	TotalSnaps  int                `json:"totalSnaps"`
}

// WellReplayResult holds snapshots for a single well.
type WellReplayResult struct {
	WellID    string                    `json:"wellId"`
	Snapshots []types.ProjectionSnapshot `json:"snapshots"`
}

// Harness replays historical well data through the projection engine.
type Harness struct {
	adapter *adapter.ProjectionAdapter
	config  HarnessConfig
}

// NewHarness creates a replay harness with the given configuration.
func NewHarness(cfg HarnessConfig) *Harness {
	return &Harness{
		adapter: &adapter.ProjectionAdapter{},
		config:  cfg,
	}
}

// Run replays the full dataset and returns projection snapshots.
// It is deterministic given the same inputs.
func (h *Harness) Run(manifest types.DatasetManifest, wells []types.WellRecord) ReplayResult {
	result := ReplayResult{DatasetID: manifest.ID}

	for _, well := range wells {
		wr := h.replayWell(well)
		result.TotalSnaps += len(wr.Snapshots)
		result.WellResults = append(result.WellResults, wr)
	}

	return result
}

// surveyStation is a lightweight record of an accepted survey seen so far.
type surveyStation struct {
	md     float64
	incDeg float64
	aziDeg float64
	tvd    float64
	ns     float64
	ew     float64
}

func (h *Harness) replayWell(well types.WellRecord) WellReplayResult {
	wr := WellReplayResult{WellID: well.WellID}

	rows := make([]types.WellRow, len(well.Rows))
	copy(rows, well.Rows)
	sort.Slice(rows, func(i, j int) bool {
		return rows[i].TimestampMs < rows[j].TimestampMs
	})

	var surveys []surveyStation
	stepIdx := 0

	for i, row := range rows {
		if row.QualityFlag == "excluded" || row.QualityFlag == "suspect" {
			continue
		}

		if row.IsSurvey {
			surveys = append(surveys, surveyStation{
				md:     row.MD,
				incDeg: row.Inc,
				aziDeg: row.Azi,
				tvd:    row.TVD,
				ns:     row.NS,
				ew:     row.EW,
			})
			continue
		}

		if len(surveys) == 0 {
			continue
		}

		lastSvy := surveys[len(surveys)-1]

		if row.BitDepthM <= lastSvy.md {
			continue
		}

		advanceM := row.BitDepthM - lastSvy.md
		if advanceM <= 0 {
			continue
		}

		snap := h.adapter.ProjectTangent(
			lastSvy.md, lastSvy.incDeg, lastSvy.aziDeg,
			lastSvy.tvd, lastSvy.ns, lastSvy.ew,
			advanceM,
		)
		snap.StepIndex = stepIdx
		snap.WellID = well.WellID
		snap.TimestampMs = row.TimestampMs

		if h.config.Overlay != nil {
			snap = h.adapter.ApplyOverlay(snap, *h.config.Overlay)
		}

		wr.Snapshots = append(wr.Snapshots, snap)
		stepIdx++

		_ = i // consumed via range
	}

	return wr
}
