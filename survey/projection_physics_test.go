package survey

import (
	"math"
	"testing"
)

// slideContextForTest drills a 5 m slide on a constant toolface while near-bit inclination changes by incDelta.
func slideContextForTest(tfDeg func(i int) float64, incDelta, sensorToHoleM float64) ProjectionContext {
	const n = 8
	end := int64(1_000_000)
	recent := make([]RealtimeSample, n)
	for i := range recent {
		f := float64(i) / (n - 1)
		md := 105 + 5*f
		recent[i] = RealtimeSample{
			SampleTimeMs: end - 60_000 + int64(60_000*f), DepthBitM: floatPtr(md), DepthHoleM: floatPtr(md + sensorToHoleM),
			IncNearBitRawDeg: floatPtr(45 + incDelta*f), ToolfaceRawDeg: floatPtr(tfDeg(i)),
			RPM: floatPtr(5), ROPMPerHr: floatPtr(30), PumpTotalLpm: floatPtr(500),
			RigStateHint: "DRILLING", RigSubStateHint: "SLIDE_DRILLING",
		}
	}
	return ProjectionContext{
		Base:     SurveyStationPose{MD: 100, IncDeg: 45, AziDeg: 90, TvdM: 100},
		Realtime: RealtimeWindow{Latest: recent[n-1], Recent: recent},
		Policy:   DefaultProjectionPolicy(), Derivation: DefaultDerivationPolicy(), EvaluationTimeMs: end,
	}
}

func methodResult(t *testing.T, ctx ProjectionContext, id string) ProjectionResult {
	t.Helper()
	for _, r := range RunProjectionEngine(ctx).AllResults {
		if r.MethodID == id {
			return r
		}
	}
	t.Fatalf("method %s did not run", id)
	return ProjectionResult{}
}

func TestSlideProjectionFollowsObservedDirection(t *testing.T) {
	for _, tc := range []struct {
		name         string
		tf, incDelta float64
		incSign      float64
		aziSign      float64
	}{
		{"build", 0, 1, 1, 0},
		{"drop", 180, -1, -1, 0},
		{"build and turn right", 45, 1, 1, 1},
		{"build and turn left", 315, 1, 1, -1},
		{"drop and turn right", 135, -1, -1, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := methodResult(t, slideContextForTest(func(int) float64 { return tc.tf }, tc.incDelta, 0.5), MethodSlide3D)
			if !r.Eligible.OK {
				t.Fatalf("ineligible: %v", r.Eligible.Reasons)
			}
			inc, azi := *r.State.IncProjDeg-45, *r.State.AziProjDeg-90
			if inc*tc.incSign <= 0.1 {
				t.Errorf("inclination change %.2f has the wrong sign", inc)
			}
			if tc.aziSign == 0 && math.Abs(azi) > 0.05 || tc.aziSign != 0 && azi*tc.aziSign <= 0.1 {
				t.Errorf("azimuth change %.2f, want sign %v", azi, tc.aziSign)
			}
		})
	}
}

// Inclination alone cannot show how fast a pure turn is curving, or explain a tool that answers
// against its toolface, so neither may be projected as if it were known.
func TestSlideProjectionRefusesUnobservableCurvature(t *testing.T) {
	for name, tc := range map[string]struct{ tf, incDelta float64 }{
		"pure right turn": {90, 0.2}, "pure left turn": {270, 0.2}, "drops while oriented to build": {0, -1},
	} {
		t.Run(name, func(t *testing.T) {
			if r := methodResult(t, slideContextForTest(func(int) float64 { return tc.tf }, tc.incDelta, 0.5), MethodSlide3D); r.Eligible.OK {
				t.Fatal("slide_3d ran on a curvature that was not observed")
			}
		})
	}
}

func TestToolfaceSpreadIsInDegrees(t *testing.T) {
	if got := circularStdDevDeg([]float64{0, 90, 0, 90}); math.Abs(got-47.7) > 0.1 {
		t.Errorf("0/90 spread = %.2f deg, want 47.7", got)
	}
	if got := circularStdDevDeg([]float64{0, 90, 180, 270}); got < 180 {
		t.Errorf("evenly scattered toolface spread = %.2f deg, want very large", got)
	}
	if got := circularStdDevDeg([]float64{12, 12, 12}); got > 1e-5 {
		t.Errorf("steady toolface spread = %v, want 0", got)
	}
	scattered := slideContextForTest(func(i int) float64 { return float64(i * 45) }, 1, 0.5)
	if r := methodResult(t, scattered, MethodSlide3D); r.Eligible.OK {
		t.Error("slide_3d ran on a scattered toolface")
	}
}

func TestTrendCrossesNorth(t *testing.T) {
	ctx := slideContextForTest(func(int) float64 { return 0 }, 1, 0.5)
	ctx.Base = SurveyStationPose{MD: 100, IncDeg: 45, AziDeg: 1}
	for i, azi := range []float64{357, 358, 359, 0} {
		ctx.RecentSurveys = append(ctx.RecentSurveys, SurveyStationPose{MD: 60 + 10*float64(i), IncDeg: 45, AziDeg: azi})
	}
	r := methodResult(t, ctx, MethodTrendN)
	if got := *r.State.AziProjDeg; math.Abs(got-2) > 1e-6 {
		t.Fatalf("trend azimuth = %.3f, want 2 (0.1 deg/m for 10 m past 1 deg)", got)
	}
}

// A steady trend is an arc: the position must match minimum curvature to the projected direction.
func TestTrendAndNearBitFollowAnArc(t *testing.T) {
	ctx := slideContextForTest(func(int) float64 { return 0 }, 1, 0.5)
	for i := 0; i < 4; i++ {
		ctx.RecentSurveys = append(ctx.RecentSurveys, SurveyStationPose{MD: 60 + 10*float64(i), IncDeg: 41 + float64(i), AziDeg: 90})
	}
	for _, id := range []string{MethodTrendN, MethodIncNearBitComp2D} {
		s := methodResult(t, ctx, id).State
		mc := MinimumCurvature(100, DegToRad(45), DegToRad(90), 110, DegToRad(*s.IncProjDeg), DegToRad(*s.AziProjDeg))
		if miss := norm3(s.NorthProjM-mc.DNS, s.EastProjM-mc.DEW, s.TvdProjM-100-mc.DTVD); miss > 1e-9 {
			t.Errorf("%s misses its own arc by %.4f m", id, miss)
		}
	}
}

func TestPrimaryIsNearBitThenStraightHold(t *testing.T) {
	ctx := slideContextForTest(func(int) float64 { return 0 }, 1, 0.5)
	if got := RunProjectionEngine(ctx).Primary.MethodID; got != MethodIncNearBitComp2D {
		t.Errorf("with near-bit inclination: picked %s", got)
	}
	ctx.Realtime.Latest.IncNearBitRawDeg = nil
	if got := RunProjectionEngine(ctx).Primary.MethodID; got != MethodTangent {
		t.Errorf("without near-bit inclination: picked %s", got)
	}
}

func TestMotorBendOnlyCompensatesSlides(t *testing.T) {
	nearBit := func(rpm float64, subState string) float64 {
		ctx := slideContextForTest(func(int) float64 { return 0 }, 0, 0.5)
		ctx.Policy.MotorBendDeg = floatPtr(1.5)
		ctx.Realtime.Latest.RPM, ctx.Realtime.Latest.RigSubStateHint = &rpm, subState
		return RunProjectionEngine(ctx).Derived.IncNearBitComp.Value
	}
	if got := nearBit(60, "ROTARY_DRILLING"); got != 45 {
		t.Errorf("rotating near-bit inclination = %v, want the raw 45", got)
	}
	if got := nearBit(5, "SLIDE_DRILLING"); got != 43.5 {
		t.Errorf("sliding near-bit inclination = %v, want 43.5", got)
	}
}
