package replay

import (
	"testing"

	"github.com/kevynwatkins/gosurveys/closedloop/types"
)

func makeTestWell() types.WellRecord {
	return types.WellRecord{
		WellID: "test-well-1",
		Rows: []types.WellRow{
			{TimestampMs: 1000, MD: 0, Inc: 0, Azi: 0, TVD: 0, NS: 0, EW: 0, BitDepthM: 0, HoleDepthM: 0, IsSurvey: true, QualityFlag: "ok"},
			{TimestampMs: 2000, MD: 100, Inc: 5, Azi: 10, TVD: 99.9, NS: 0.8, EW: 0.2, BitDepthM: 100, HoleDepthM: 100, IsSurvey: true, QualityFlag: "ok"},
			{TimestampMs: 3000, MD: 150, Inc: 5, Azi: 10, TVD: 149.7, NS: 1.2, EW: 0.3, BitDepthM: 150, HoleDepthM: 150, IsSurvey: false, QualityFlag: "ok"},
			{TimestampMs: 4000, MD: 200, Inc: 10, Azi: 15, TVD: 199.0, NS: 3.0, EW: 1.0, BitDepthM: 200, HoleDepthM: 200, IsSurvey: true, QualityFlag: "ok"},
			{TimestampMs: 5000, MD: 250, Inc: 10, Azi: 15, TVD: 248.0, NS: 4.0, EW: 1.5, BitDepthM: 250, HoleDepthM: 250, IsSurvey: false, QualityFlag: "ok"},
			{TimestampMs: 6000, MD: 300, Inc: 15, Azi: 20, TVD: 296.0, NS: 7.0, EW: 3.0, BitDepthM: 300, HoleDepthM: 300, IsSurvey: true, QualityFlag: "ok"},
			{TimestampMs: 7000, MD: 350, Inc: 15, Azi: 20, TVD: 345.0, NS: 9.0, EW: 4.0, BitDepthM: 350, HoleDepthM: 350, IsSurvey: false, QualityFlag: "ok"},
		},
	}
}

func makeTestManifest() types.DatasetManifest {
	return types.DatasetManifest{
		ID:        "dataset-1",
		Name:      "test dataset",
		WellCount: 1,
		RowCount:  7,
	}
}

func TestReplay_NoFutureDataLeakage(t *testing.T) {
	h := NewHarness(HarnessConfig{})
	well := makeTestWell()
	manifest := makeTestManifest()
	result := h.Run(manifest, []types.WellRecord{well})

	for _, wr := range result.WellResults {
		for _, snap := range wr.Snapshots {
			for _, row := range well.Rows {
				if row.IsSurvey && row.TimestampMs > snap.TimestampMs {
					if snap.FromMD >= row.MD {
						t.Errorf("future data leakage: snap at ts=%d used survey at ts=%d (MD=%f >= survey MD=%f)",
							snap.TimestampMs, row.TimestampMs, snap.FromMD, row.MD)
					}
				}
			}
		}
	}
}

func TestReplay_Deterministic(t *testing.T) {
	h := NewHarness(HarnessConfig{})
	well := makeTestWell()
	manifest := makeTestManifest()

	r1 := h.Run(manifest, []types.WellRecord{well})
	r2 := h.Run(manifest, []types.WellRecord{well})

	if r1.TotalSnaps != r2.TotalSnaps {
		t.Fatalf("determinism: snap count differs %d vs %d", r1.TotalSnaps, r2.TotalSnaps)
	}

	for i := range r1.WellResults {
		s1 := r1.WellResults[i].Snapshots
		s2 := r2.WellResults[i].Snapshots
		if len(s1) != len(s2) {
			t.Fatalf("determinism: well %d snap count %d vs %d", i, len(s1), len(s2))
		}
		for j := range s1 {
			if s1[j].ProjectedTVD != s2[j].ProjectedTVD ||
				s1[j].ProjectedNS != s2[j].ProjectedNS ||
				s1[j].ProjectedEW != s2[j].ProjectedEW {
				t.Errorf("determinism: snap %d differs", j)
			}
		}
	}
}

func TestReplay_SurveyStationsTracked(t *testing.T) {
	h := NewHarness(HarnessConfig{})
	well := makeTestWell()
	manifest := makeTestManifest()
	result := h.Run(manifest, []types.WellRecord{well})

	if len(result.WellResults) != 1 {
		t.Fatalf("expected 1 well result, got %d", len(result.WellResults))
	}

	snaps := result.WellResults[0].Snapshots
	if len(snaps) == 0 {
		t.Fatal("expected at least one projection snapshot")
	}

	surveyMDs := map[float64]bool{}
	for _, row := range well.Rows {
		if row.IsSurvey {
			surveyMDs[row.MD] = true
		}
	}

	for _, snap := range snaps {
		if !surveyMDs[snap.FromMD] {
			t.Errorf("projection FromMD=%f does not match any survey station MD", snap.FromMD)
		}
	}
}

func TestReplay_ProjectionsOnlyWhenDrillingAhead(t *testing.T) {
	well := types.WellRecord{
		WellID: "well-no-drill-ahead",
		Rows: []types.WellRow{
			{TimestampMs: 1000, MD: 100, Inc: 5, Azi: 10, TVD: 99, NS: 1, EW: 0, BitDepthM: 100, HoleDepthM: 100, IsSurvey: true, QualityFlag: "ok"},
			{TimestampMs: 2000, MD: 50, Inc: 5, Azi: 10, TVD: 50, NS: 0, EW: 0, BitDepthM: 50, HoleDepthM: 50, IsSurvey: false, QualityFlag: "ok"},
		},
	}

	h := NewHarness(HarnessConfig{})
	manifest := types.DatasetManifest{ID: "ds-2"}
	result := h.Run(manifest, []types.WellRecord{well})

	if result.TotalSnaps != 0 {
		t.Errorf("expected 0 projections when bit depth <= last survey MD, got %d", result.TotalSnaps)
	}
}

func TestReplay_EmptyWell(t *testing.T) {
	h := NewHarness(HarnessConfig{})
	well := types.WellRecord{WellID: "empty-well", Rows: nil}
	manifest := types.DatasetManifest{ID: "ds-3"}
	result := h.Run(manifest, []types.WellRecord{well})

	if result.TotalSnaps != 0 {
		t.Errorf("expected 0 snaps for empty well, got %d", result.TotalSnaps)
	}
	if len(result.WellResults) != 1 {
		t.Errorf("expected 1 well result, got %d", len(result.WellResults))
	}
}

func TestReplay_EmptyDataset(t *testing.T) {
	h := NewHarness(HarnessConfig{})
	manifest := types.DatasetManifest{ID: "ds-4"}
	result := h.Run(manifest, nil)

	if result.TotalSnaps != 0 {
		t.Errorf("expected 0 snaps for empty dataset, got %d", result.TotalSnaps)
	}
}

func TestReplay_WithOverlay(t *testing.T) {
	overlay := &types.OverlayConfig{
		Parameters: map[string]float64{
			"tvd_correction_gain": 0.1,
		},
	}
	hPlain := NewHarness(HarnessConfig{})
	hOverlay := NewHarness(HarnessConfig{Overlay: overlay})

	well := makeTestWell()
	manifest := makeTestManifest()

	rPlain := hPlain.Run(manifest, []types.WellRecord{well})
	rOverlay := hOverlay.Run(manifest, []types.WellRecord{well})

	if rPlain.TotalSnaps != rOverlay.TotalSnaps {
		t.Fatalf("overlay: snap count differs %d vs %d", rPlain.TotalSnaps, rOverlay.TotalSnaps)
	}

	if rPlain.TotalSnaps == 0 {
		t.Skip("no projections to compare")
	}

	for i, snapPlain := range rPlain.WellResults[0].Snapshots {
		snapOv := rOverlay.WellResults[0].Snapshots[i]
		if snapPlain.ProjectedTVD == snapOv.ProjectedTVD {
			t.Errorf("overlay: TVD should differ at step %d", i)
		}
	}
}

func TestReplay_BitDepthBelowLastSurvey(t *testing.T) {
	well := types.WellRecord{
		WellID: "well-bit-below",
		Rows: []types.WellRow{
			{TimestampMs: 1000, MD: 0, Inc: 0, Azi: 0, TVD: 0, NS: 0, EW: 0, BitDepthM: 0, HoleDepthM: 0, IsSurvey: true, QualityFlag: "ok"},
			{TimestampMs: 2000, MD: 100, Inc: 5, Azi: 10, TVD: 99, NS: 1, EW: 0, BitDepthM: 100, HoleDepthM: 100, IsSurvey: true, QualityFlag: "ok"},
			{TimestampMs: 3000, MD: 80, Inc: 5, Azi: 10, TVD: 79, NS: 0.5, EW: 0, BitDepthM: 80, HoleDepthM: 80, IsSurvey: false, QualityFlag: "ok"},
			{TimestampMs: 4000, MD: 100, Inc: 5, Azi: 10, TVD: 99, NS: 1, EW: 0, BitDepthM: 100, HoleDepthM: 100, IsSurvey: false, QualityFlag: "ok"},
		},
	}

	h := NewHarness(HarnessConfig{})
	manifest := types.DatasetManifest{ID: "ds-bit-below"}
	result := h.Run(manifest, []types.WellRecord{well})

	for _, wr := range result.WellResults {
		for _, snap := range wr.Snapshots {
			if snap.ProjectedMD <= 100 {
				t.Errorf("should not project when bit depth <= last survey MD, got projected MD=%f", snap.ProjectedMD)
			}
		}
	}
}

func TestReplay_SuspectRowsSkipped(t *testing.T) {
	well := types.WellRecord{
		WellID: "well-suspect",
		Rows: []types.WellRow{
			{TimestampMs: 1000, MD: 0, Inc: 0, Azi: 0, TVD: 0, NS: 0, EW: 0, BitDepthM: 0, HoleDepthM: 0, IsSurvey: true, QualityFlag: "ok"},
			{TimestampMs: 2000, MD: 100, Inc: 5, Azi: 10, TVD: 99, NS: 1, EW: 0, BitDepthM: 100, HoleDepthM: 100, IsSurvey: true, QualityFlag: "suspect"},
			{TimestampMs: 3000, MD: 150, Inc: 5, Azi: 10, TVD: 149, NS: 2, EW: 0, BitDepthM: 150, HoleDepthM: 150, IsSurvey: false, QualityFlag: "ok"},
		},
	}

	h := NewHarness(HarnessConfig{})
	manifest := types.DatasetManifest{ID: "ds-suspect"}
	result := h.Run(manifest, []types.WellRecord{well})

	for _, wr := range result.WellResults {
		for _, snap := range wr.Snapshots {
			if snap.FromMD == 100 {
				t.Errorf("suspect survey at MD=100 should not be used as projection base")
			}
		}
	}
}

func TestReplay_ExcludedRowsSkipped(t *testing.T) {
	well := types.WellRecord{
		WellID: "well-excluded",
		Rows: []types.WellRow{
			{TimestampMs: 1000, MD: 0, Inc: 0, Azi: 0, TVD: 0, NS: 0, EW: 0, BitDepthM: 0, HoleDepthM: 0, IsSurvey: true, QualityFlag: "ok"},
			{TimestampMs: 2000, MD: 100, Inc: 5, Azi: 10, TVD: 99, NS: 1, EW: 0, BitDepthM: 100, HoleDepthM: 100, IsSurvey: true, QualityFlag: "excluded"},
			{TimestampMs: 3000, MD: 150, Inc: 5, Azi: 10, TVD: 149, NS: 2, EW: 0, BitDepthM: 150, HoleDepthM: 150, IsSurvey: false, QualityFlag: "ok"},
		},
	}

	h := NewHarness(HarnessConfig{})
	manifest := types.DatasetManifest{ID: "ds-5"}
	result := h.Run(manifest, []types.WellRecord{well})

	for _, wr := range result.WellResults {
		for _, snap := range wr.Snapshots {
			if snap.FromMD == 100 {
				t.Errorf("excluded survey at MD=100 should not be used as projection base")
			}
		}
	}
}
