package truth

import (
	"math"
	"testing"

	"github.com/kevynwatkins/gosurveys/closedloop/types"
)

func makeTestSnapshots() []types.ProjectionSnapshot {
	return []types.ProjectionSnapshot{
		{StepIndex: 0, WellID: "w1", TimestampMs: 3000, FromMD: 100, ProjectedMD: 150, ProjectedTVD: 149, ProjectedNS: 2, ProjectedEW: 0.5, ProjectedIncDeg: 5, ProjectedAziDeg: 10},
		{StepIndex: 1, WellID: "w1", TimestampMs: 5000, FromMD: 200, ProjectedMD: 250, ProjectedTVD: 248, ProjectedNS: 4, ProjectedEW: 1.5, ProjectedIncDeg: 10, ProjectedAziDeg: 15},
		{StepIndex: 2, WellID: "w1", TimestampMs: 7000, FromMD: 300, ProjectedMD: 350, ProjectedTVD: 345, ProjectedNS: 9, ProjectedEW: 4, ProjectedIncDeg: 15, ProjectedAziDeg: 20},
	}
}

func makeTestWellForTruth() types.WellRecord {
	return types.WellRecord{
		WellID: "w1",
		Rows: []types.WellRow{
			{TimestampMs: 1000, MD: 0, Inc: 0, Azi: 0, TVD: 0, NS: 0, EW: 0, IsSurvey: true, QualityFlag: "ok"},
			{TimestampMs: 2000, MD: 100, Inc: 5, Azi: 10, TVD: 99.9, NS: 0.8, EW: 0.2, IsSurvey: true, QualityFlag: "ok"},
			{TimestampMs: 4000, MD: 150, Inc: 5, Azi: 10, TVD: 149.7, NS: 1.2, EW: 0.3, IsSurvey: true, QualityFlag: "ok"},
			{TimestampMs: 6000, MD: 250, Inc: 10, Azi: 15, TVD: 248.5, NS: 4.2, EW: 1.6, IsSurvey: true, QualityFlag: "ok"},
			{TimestampMs: 8000, MD: 350, Inc: 15, Azi: 20, TVD: 346.0, NS: 9.5, EW: 4.2, IsSurvey: true, QualityFlag: "ok"},
		},
	}
}

func TestResolve_ExactMDMatch(t *testing.T) {
	r := NewResolver(ResolverConfig{MDToleranceM: 5.0})
	snap := types.ProjectionSnapshot{
		StepIndex: 0, WellID: "w1", TimestampMs: 3000,
		ProjectedMD: 250, ProjectedTVD: 248, ProjectedNS: 4, ProjectedEW: 1.5,
		ProjectedIncDeg: 10, ProjectedAziDeg: 15,
	}
	well := makeTestWellForTruth()

	matches := r.Resolve([]types.ProjectionSnapshot{snap}, well)

	if len(matches) == 0 {
		t.Fatal("expected at least one match")
	}

	m := matches[0]
	if m.MatchQuality != "exact" {
		t.Errorf("expected quality=exact, got %q", m.MatchQuality)
	}
	if m.TruthMD != 250 {
		t.Errorf("expected TruthMD=250, got %f", m.TruthMD)
	}
}

func TestResolve_NearestWithinTolerance(t *testing.T) {
	r := NewResolver(ResolverConfig{MDToleranceM: 5.0})
	snap := types.ProjectionSnapshot{
		StepIndex: 0, WellID: "w1", TimestampMs: 3000,
		ProjectedMD: 252, ProjectedTVD: 250, ProjectedNS: 4, ProjectedEW: 1.5,
		ProjectedIncDeg: 10, ProjectedAziDeg: 15,
	}
	well := makeTestWellForTruth()

	matches := r.Resolve([]types.ProjectionSnapshot{snap}, well)

	if len(matches) == 0 {
		t.Fatal("expected a match within tolerance")
	}
	m := matches[0]
	if m.MatchQuality != "nearest" && m.MatchQuality != "interpolated" {
		t.Errorf("expected quality=nearest or interpolated, got %q", m.MatchQuality)
	}
	if math.Abs(m.MDDelta) > 5.0 {
		t.Errorf("MD delta %f exceeds tolerance", m.MDDelta)
	}
}

func TestResolve_NoMatchBeyondTolerance(t *testing.T) {
	r := NewResolver(ResolverConfig{MDToleranceM: 1.0})
	snap := types.ProjectionSnapshot{
		StepIndex: 0, WellID: "w1", TimestampMs: 3000,
		ProjectedMD: 180,
	}
	well := makeTestWellForTruth()

	matches := r.Resolve([]types.ProjectionSnapshot{snap}, well)

	if len(matches) != 0 {
		t.Errorf("expected no match beyond tolerance, got %d", len(matches))
	}
}

func TestResolve_ExcludedQualitySkipped(t *testing.T) {
	r := NewResolver(ResolverConfig{MDToleranceM: 5.0})
	snap := types.ProjectionSnapshot{
		StepIndex: 0, WellID: "w1", TimestampMs: 1000,
		ProjectedMD: 100,
	}
	well := types.WellRecord{
		WellID: "w1",
		Rows: []types.WellRow{
			{TimestampMs: 2000, MD: 100, Inc: 5, Azi: 10, TVD: 99, NS: 1, EW: 0, IsSurvey: true, QualityFlag: "excluded"},
			{TimestampMs: 3000, MD: 100, Inc: 5, Azi: 10, TVD: 99, NS: 1, EW: 0, IsSurvey: true, QualityFlag: "suspect"},
		},
	}

	matches := r.Resolve([]types.ProjectionSnapshot{snap}, well)
	if len(matches) != 0 {
		t.Errorf("expected no match when all truth rows are excluded/suspect, got %d", len(matches))
	}
}

func TestResolve_Deterministic(t *testing.T) {
	r := NewResolver(DefaultResolverConfig())
	snaps := makeTestSnapshots()
	well := makeTestWellForTruth()

	m1 := r.Resolve(snaps, well)
	m2 := r.Resolve(snaps, well)

	if len(m1) != len(m2) {
		t.Fatalf("determinism: match count %d vs %d", len(m1), len(m2))
	}
	for i := range m1 {
		if m1[i].TruthMD != m2[i].TruthMD || m1[i].TruthTVD != m2[i].TruthTVD {
			t.Errorf("determinism: match %d differs", i)
		}
	}
}

func TestResolve_NoTruthRows(t *testing.T) {
	r := NewResolver(DefaultResolverConfig())
	snap := types.ProjectionSnapshot{TimestampMs: 1000, ProjectedMD: 100}
	well := types.WellRecord{WellID: "w1", Rows: []types.WellRow{
		{TimestampMs: 2000, MD: 100, IsSurvey: false, QualityFlag: "ok"},
	}}

	matches := r.Resolve([]types.ProjectionSnapshot{snap}, well)
	if len(matches) != 0 {
		t.Errorf("expected no matches with no survey truth rows, got %d", len(matches))
	}
}

func TestResolve_OnlyFutureTruth(t *testing.T) {
	r := NewResolver(ResolverConfig{MDToleranceM: 5.0})
	snap := types.ProjectionSnapshot{
		TimestampMs: 5000,
		ProjectedMD: 100,
	}
	well := types.WellRecord{
		WellID: "w1",
		Rows: []types.WellRow{
			{TimestampMs: 3000, MD: 100, Inc: 5, Azi: 10, TVD: 99, NS: 1, EW: 0, IsSurvey: true, QualityFlag: "ok"},
			{TimestampMs: 8000, MD: 100, Inc: 5, Azi: 10, TVD: 99.5, NS: 1.1, EW: 0.1, IsSurvey: true, QualityFlag: "ok"},
		},
	}

	matches := r.Resolve([]types.ProjectionSnapshot{snap}, well)
	if len(matches) != 1 {
		t.Fatalf("expected 1 match from future truth only, got %d", len(matches))
	}
	if matches[0].TruthMD != 100 {
		t.Errorf("expected TruthMD=100, got %f", matches[0].TruthMD)
	}
}

func TestResolve_BestMatch_ExactAmongMultiple(t *testing.T) {
	r := NewResolver(ResolverConfig{MDToleranceM: 5.0})
	snap := types.ProjectionSnapshot{
		TimestampMs: 1000,
		ProjectedMD: 200,
		ProjectedTVD: 198, ProjectedNS: 3, ProjectedEW: 1,
		ProjectedIncDeg: 10, ProjectedAziDeg: 15,
	}
	well := types.WellRecord{
		WellID: "w1",
		Rows: []types.WellRow{
			{TimestampMs: 2000, MD: 198, Inc: 9, Azi: 14, TVD: 196, NS: 2.5, EW: 0.8, IsSurvey: true, QualityFlag: "ok"},
			{TimestampMs: 3000, MD: 200, Inc: 10, Azi: 15, TVD: 199, NS: 3.1, EW: 1.1, IsSurvey: true, QualityFlag: "ok"},
			{TimestampMs: 4000, MD: 203, Inc: 11, Azi: 16, TVD: 201, NS: 3.5, EW: 1.3, IsSurvey: true, QualityFlag: "ok"},
		},
	}

	matches := r.Resolve([]types.ProjectionSnapshot{snap}, well)
	if len(matches) != 1 {
		t.Fatalf("expected 1 match, got %d", len(matches))
	}
	if matches[0].MatchQuality != "exact" {
		t.Errorf("expected quality=exact when exact MD match exists among multiple candidates, got %q", matches[0].MatchQuality)
	}
	if matches[0].TruthMD != 200 {
		t.Errorf("expected TruthMD=200, got %f", matches[0].TruthMD)
	}
}

func TestResolve_BestMatch_Interpolated(t *testing.T) {
	r := NewResolver(ResolverConfig{MDToleranceM: 5.0})
	snap := types.ProjectionSnapshot{
		TimestampMs: 1000,
		ProjectedMD: 202,
		ProjectedTVD: 200, ProjectedNS: 3, ProjectedEW: 1,
		ProjectedIncDeg: 10, ProjectedAziDeg: 15,
	}
	well := types.WellRecord{
		WellID: "w1",
		Rows: []types.WellRow{
			{TimestampMs: 2000, MD: 200, Inc: 10, Azi: 15, TVD: 198, NS: 3.0, EW: 1.0, IsSurvey: true, QualityFlag: "ok"},
			{TimestampMs: 3000, MD: 204, Inc: 11, Azi: 16, TVD: 202, NS: 3.4, EW: 1.4, IsSurvey: true, QualityFlag: "ok"},
		},
	}

	matches := r.Resolve([]types.ProjectionSnapshot{snap}, well)
	if len(matches) != 1 {
		t.Fatalf("expected 1 match, got %d", len(matches))
	}
	if matches[0].MatchQuality != "interpolated" {
		t.Errorf("expected quality=interpolated when projected MD is bracketed, got %q", matches[0].MatchQuality)
	}
	if matches[0].TruthMD != 202 {
		t.Errorf("expected interpolated TruthMD=202, got %f", matches[0].TruthMD)
	}
	if matches[0].MDDelta != 0 {
		t.Errorf("expected MDDelta=0 for interpolated, got %f", matches[0].MDDelta)
	}
	expectedTVD := 198.0 + 0.5*(202.0-198.0)
	if math.Abs(matches[0].TruthTVD-expectedTVD) > 0.01 {
		t.Errorf("expected interpolated TVD=%.2f, got %.2f", expectedTVD, matches[0].TruthTVD)
	}
}

func TestResolve_BestMatch_NearestFallback(t *testing.T) {
	r := NewResolver(ResolverConfig{MDToleranceM: 5.0})
	snap := types.ProjectionSnapshot{
		TimestampMs: 1000,
		ProjectedMD: 200,
		ProjectedTVD: 198, ProjectedNS: 3, ProjectedEW: 1,
		ProjectedIncDeg: 10, ProjectedAziDeg: 15,
	}
	well := types.WellRecord{
		WellID: "w1",
		Rows: []types.WellRow{
			{TimestampMs: 2000, MD: 202, Inc: 10, Azi: 15, TVD: 200, NS: 3.1, EW: 1.1, IsSurvey: true, QualityFlag: "ok"},
			{TimestampMs: 3000, MD: 204, Inc: 11, Azi: 16, TVD: 202, NS: 3.3, EW: 1.3, IsSurvey: true, QualityFlag: "ok"},
		},
	}

	matches := r.Resolve([]types.ProjectionSnapshot{snap}, well)
	if len(matches) != 1 {
		t.Fatalf("expected 1 match, got %d", len(matches))
	}
	if matches[0].MatchQuality != "nearest" {
		t.Errorf("expected quality=nearest for one-sided fallback, got %q", matches[0].MatchQuality)
	}
	if matches[0].TruthMD != 202 {
		t.Errorf("expected nearest TruthMD=202, got %f", matches[0].TruthMD)
	}
}

func TestResolve_MultipleSnapshots(t *testing.T) {
	r := NewResolver(ResolverConfig{MDToleranceM: 5.0})
	snaps := makeTestSnapshots()
	well := makeTestWellForTruth()

	matches := r.Resolve(snaps, well)
	if len(matches) == 0 {
		t.Fatal("expected matches for multiple snapshots")
	}
	for _, m := range matches {
		if m.MatchQuality == "" {
			t.Error("expected non-empty match quality")
		}
	}
}

func TestResolve_ZeroTolerance_DefaultsTo5(t *testing.T) {
	r := NewResolver(ResolverConfig{MDToleranceM: 0})
	snap := types.ProjectionSnapshot{
		TimestampMs: 1000,
		ProjectedMD: 252,
	}
	well := types.WellRecord{
		WellID: "w1",
		Rows: []types.WellRow{
			{TimestampMs: 2000, MD: 250, Inc: 10, Azi: 15, TVD: 248, NS: 4, EW: 1.5, IsSurvey: true, QualityFlag: "ok"},
		},
	}
	matches := r.Resolve([]types.ProjectionSnapshot{snap}, well)
	if len(matches) != 1 {
		t.Fatalf("expected 1 match with default tolerance, got %d", len(matches))
	}
}
