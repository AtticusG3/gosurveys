package adapter

import (
	"math"
	"testing"

	"github.com/kevynwatkins/gosurveys/closedloop/types"
	"github.com/kevynwatkins/gosurveys/survey"
)

const floatTol = 1e-9

func almostEqual(a, b, tol float64) bool {
	return math.Abs(a-b) < tol
}

func TestProjectTangent_Vertical(t *testing.T) {
	a := &ProjectionAdapter{}
	snap := a.ProjectTangent(0, 0, 0, 0, 0, 0, 100)

	if !almostEqual(snap.ProjectedMD, 100, floatTol) {
		t.Errorf("expected MD=100, got %f", snap.ProjectedMD)
	}
	if !almostEqual(snap.ProjectedTVD, 100, floatTol) {
		t.Errorf("vertical well: expected TVD=100, got %f", snap.ProjectedTVD)
	}
	if !almostEqual(snap.ProjectedNS, 0, floatTol) {
		t.Errorf("vertical well: expected NS=0, got %f", snap.ProjectedNS)
	}
	if !almostEqual(snap.ProjectedEW, 0, floatTol) {
		t.Errorf("vertical well: expected EW=0, got %f", snap.ProjectedEW)
	}
	if snap.MethodUsed != "tangent" {
		t.Errorf("expected method tangent, got %s", snap.MethodUsed)
	}
}

func TestProjectTangent_Horizontal_North(t *testing.T) {
	a := &ProjectionAdapter{}
	snap := a.ProjectTangent(100, 90, 0, 100, 0, 0, 50)

	if !almostEqual(snap.ProjectedTVD, 100, floatTol) {
		t.Errorf("horizontal north: expected TVD=100, got %f", snap.ProjectedTVD)
	}
	if !almostEqual(snap.ProjectedNS, 50, floatTol) {
		t.Errorf("horizontal north: expected NS=50, got %f", snap.ProjectedNS)
	}
	if !almostEqual(snap.ProjectedEW, 0, floatTol) {
		t.Errorf("horizontal north: expected EW=0, got %f", snap.ProjectedEW)
	}
}

func TestProjectTangent_45deg_Inc_East(t *testing.T) {
	a := &ProjectionAdapter{}
	snap := a.ProjectTangent(200, 45, 90, 200, 50, 50, 100)

	incRad := math.Pi / 4
	aziRad := math.Pi / 2
	expectedTVD := 200 + 100*math.Cos(incRad)
	expectedNS := 50 + 100*math.Sin(incRad)*math.Cos(aziRad)
	expectedEW := 50 + 100*math.Sin(incRad)*math.Sin(aziRad)

	if !almostEqual(snap.ProjectedTVD, expectedTVD, floatTol) {
		t.Errorf("45-deg east: expected TVD=%f, got %f", expectedTVD, snap.ProjectedTVD)
	}
	if !almostEqual(snap.ProjectedNS, expectedNS, floatTol) {
		t.Errorf("45-deg east: expected NS=%f, got %f", expectedNS, snap.ProjectedNS)
	}
	if !almostEqual(snap.ProjectedEW, expectedEW, floatTol) {
		t.Errorf("45-deg east: expected EW=%f, got %f", expectedEW, snap.ProjectedEW)
	}
}

func TestProjectTangent_ZeroAdvance(t *testing.T) {
	a := &ProjectionAdapter{}
	snap := a.ProjectTangent(100, 30, 60, 90, 10, 20, 0)

	if !almostEqual(snap.ProjectedMD, 100, floatTol) {
		t.Errorf("zero advance: expected MD=100, got %f", snap.ProjectedMD)
	}
	if !almostEqual(snap.ProjectedTVD, 90, floatTol) {
		t.Errorf("zero advance: TVD should be unchanged, got %f", snap.ProjectedTVD)
	}
}

func TestProjectDeadReckoning_WrapsEngine(t *testing.T) {
	a := &ProjectionAdapter{}
	prev := survey.DeadReckonState{
		MD:  100,
		TVD: 100,
		NS:  0,
		EW:  0,
		Inc: 0,
		Azi: 0,
	}
	input := survey.DeadReckonInput{
		DeltaTSec:   60,
		ROPMPerHr:   60,
		UseMetricMD: true,
		Mode:        survey.ModeSlide,
	}
	next, snap := a.ProjectDeadReckoning(prev, input)

	if next.MD <= prev.MD {
		t.Errorf("expected MD to advance, got %f", next.MD)
	}
	if snap.MethodUsed != "dead_reckoning" {
		t.Errorf("expected method dead_reckoning, got %s", snap.MethodUsed)
	}
	if snap.FromMD != prev.MD {
		t.Errorf("expected FromMD=%f, got %f", prev.MD, snap.FromMD)
	}
	if snap.ProjectedMD != next.MD {
		t.Errorf("expected ProjectedMD=%f, got %f", next.MD, snap.ProjectedMD)
	}
}

func TestApplyOverlay_Corrections(t *testing.T) {
	a := &ProjectionAdapter{}
	snap := types.ProjectionSnapshot{
		ProjectedTVD:    100,
		ProjectedNS:     200,
		ProjectedEW:     300,
		ProjectedIncDeg: 45,
		ProjectedAziDeg: 90,
	}
	overlay := types.OverlayConfig{
		Parameters: map[string]float64{
			"tvd_correction_gain": 0.1,
			"ns_correction_gain":  -0.05,
			"ew_correction_gain":  0.02,
			"inc_correction_gain": 0.01,
			"azi_correction_gain": -0.01,
		},
	}

	result := a.ApplyOverlay(snap, overlay)

	expectedTVD := 100 + 0.1*100
	expectedNS := 200 + (-0.05)*200
	expectedEW := 300 + 0.02*300
	expectedInc := 45 + 0.01*45
	expectedAzi := 90 + (-0.01)*90

	if !almostEqual(result.ProjectedTVD, expectedTVD, floatTol) {
		t.Errorf("overlay TVD: expected %f, got %f", expectedTVD, result.ProjectedTVD)
	}
	if !almostEqual(result.ProjectedNS, expectedNS, floatTol) {
		t.Errorf("overlay NS: expected %f, got %f", expectedNS, result.ProjectedNS)
	}
	if !almostEqual(result.ProjectedEW, expectedEW, floatTol) {
		t.Errorf("overlay EW: expected %f, got %f", expectedEW, result.ProjectedEW)
	}
	if !almostEqual(result.ProjectedIncDeg, expectedInc, floatTol) {
		t.Errorf("overlay Inc: expected %f, got %f", expectedInc, result.ProjectedIncDeg)
	}
	if !almostEqual(result.ProjectedAziDeg, expectedAzi, floatTol) {
		t.Errorf("overlay Azi: expected %f, got %f", expectedAzi, result.ProjectedAziDeg)
	}
}

func TestApplyOverlay_NilParams(t *testing.T) {
	a := &ProjectionAdapter{}
	snap := types.ProjectionSnapshot{
		ProjectedTVD:    100,
		ProjectedNS:     200,
		ProjectedEW:     300,
		ProjectedIncDeg: 45,
		ProjectedAziDeg: 90,
	}
	overlay := types.OverlayConfig{}

	result := a.ApplyOverlay(snap, overlay)

	if result.ProjectedTVD != 100 || result.ProjectedNS != 200 || result.ProjectedEW != 300 {
		t.Errorf("nil params: expected unchanged snapshot, got TVD=%f NS=%f EW=%f",
			result.ProjectedTVD, result.ProjectedNS, result.ProjectedEW)
	}
}

func TestApplyOverlay_EmptyParams(t *testing.T) {
	a := &ProjectionAdapter{}
	snap := types.ProjectionSnapshot{
		ProjectedTVD:    100,
		ProjectedNS:     200,
		ProjectedEW:     300,
		ProjectedIncDeg: 45,
		ProjectedAziDeg: 90,
	}
	overlay := types.OverlayConfig{
		Parameters: map[string]float64{},
	}

	result := a.ApplyOverlay(snap, overlay)

	if result.ProjectedTVD != 100 || result.ProjectedNS != 200 || result.ProjectedEW != 300 {
		t.Errorf("empty params: expected unchanged snapshot, got TVD=%f NS=%f EW=%f",
			result.ProjectedTVD, result.ProjectedNS, result.ProjectedEW)
	}
}

func TestRecalcChain(t *testing.T) {
	a := &ProjectionAdapter{}
	anchor := &survey.Station{
		MD: 0, Inc: 0, Azi: 0, TVD: 0, NS: 0, EW: 0,
	}
	s1 := &survey.Station{MD: 100, Inc: 5 * math.Pi / 180, Azi: 10 * math.Pi / 180}
	s2 := &survey.Station{MD: 200, Inc: 10 * math.Pi / 180, Azi: 15 * math.Pi / 180}

	a.RecalcChain(anchor, []*survey.Station{s1, s2}, 0)

	if s1.TVD == 0 && s1.MD != 0 {
		t.Error("expected RecalcChain to compute non-zero TVD for s1")
	}
	if s2.TVD == 0 && s2.MD != 0 {
		t.Error("expected RecalcChain to compute non-zero TVD for s2")
	}
}

func TestMinCurv(t *testing.T) {
	a := &ProjectionAdapter{}
	seg := a.MinCurv(0, 0, 0, 100, 5*math.Pi/180, 10*math.Pi/180)

	if seg.DeltaMD == 0 {
		t.Error("expected non-zero DeltaMD from MinCurv")
	}
}

func TestApplyOverlay_PartialParams(t *testing.T) {
	a := &ProjectionAdapter{}
	snap := types.ProjectionSnapshot{
		ProjectedTVD:    100,
		ProjectedNS:     200,
		ProjectedEW:     300,
		ProjectedIncDeg: 45,
		ProjectedAziDeg: 90,
	}
	overlay := types.OverlayConfig{
		Parameters: map[string]float64{
			"tvd_correction_gain": 0.1,
		},
	}

	result := a.ApplyOverlay(snap, overlay)

	if !almostEqual(result.ProjectedTVD, 110, floatTol) {
		t.Errorf("partial: expected TVD=110, got %f", result.ProjectedTVD)
	}
	if result.ProjectedNS != 200 {
		t.Errorf("partial: NS should be unchanged, got %f", result.ProjectedNS)
	}
}
