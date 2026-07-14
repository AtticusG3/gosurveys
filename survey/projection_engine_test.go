package survey

import (
	"math"
	"testing"
)

func TestIncAziFromTangentNEDRoundTrip(t *testing.T) {
	inc, azi := DegToRad(30), DegToRad(45)
	tn, te, td := TangentNEDFromIncAzi(inc, azi)
	inc2, azi2 := IncAziFromTangentNED(tn, te, td)
	if math.Abs(inc-inc2) > 1e-9 || math.Abs(ShortestAngleDiff(azi, azi2)) > 1e-9 {
		t.Fatalf("round trip failed: got %v %v", RadToDeg(inc2), RadToDeg(azi2))
	}
}

func TestIntegrateConstantCurvaturePureBuild(t *testing.T) {
	// TF=0 high-side: inclination should increase for positive curvature.
	k := CurvatureDegPer30mToRadPerM(3) // 3 deg/30m
	out := IntegrateConstantCurvatureNED(0, 0, 0, DegToRad(20), DegToRad(90), 30, k, 0, 0.5)
	if out.IncRad <= DegToRad(20) {
		t.Fatalf("expected build: inc %v -> %v", 20.0, RadToDeg(out.IncRad))
	}
}

func TestIntegrateConstantCurvaturePureDrop(t *testing.T) {
	k := CurvatureDegPer30mToRadPerM(3)
	out := IntegrateConstantCurvatureNED(0, 0, 0, DegToRad(20), DegToRad(90), 30, k, math.Pi, 0.5)
	if out.IncRad >= DegToRad(20) {
		t.Fatalf("expected drop: inc %v -> %v", 20.0, RadToDeg(out.IncRad))
	}
}

func TestRunProjectionEngineRunsFiveMethods(t *testing.T) {
	depth := 110.0
	hole := 110.5
	incNB := 22.0
	tf := 10.0
	rpm := 5.0
	rop := 30.0
	pump := 500.0
	ctx := ProjectionContext{
		Base: SurveyStationPose{MD: 100, IncDeg: 20, AziDeg: 90, NorthM: 0, EastM: 0, TvdM: 100},
		RecentSurveys: []SurveyStationPose{
			{MD: 70, IncDeg: 18, AziDeg: 90},
			{MD: 85, IncDeg: 19, AziDeg: 90},
			{MD: 95, IncDeg: 19.5, AziDeg: 90},
		},
		Realtime: RealtimeWindow{
			Latest: RealtimeSample{
				SampleTimeMs: 1_000_000, DepthBitM: &depth, DepthHoleM: &hole,
				IncNearBitRawDeg: &incNB, ToolfaceRawDeg: &tf, RPM: &rpm, ROPMPerHr: &rop, PumpTotalLpm: &pump,
				RigStateHint: "DRILLING", RigSubStateHint: "SLIDE_DRILLING",
			},
			Recent: []RealtimeSample{},
		},
		Policy:           DefaultProjectionPolicy(),
		Derivation:       DefaultDerivationPolicy(),
		EvaluationTimeMs: 1_000_000,
		VSADeg:           0,
		PDP:              PDPExtras{UseMetricMD: true, NearBitIncRad: math.NaN(), NearBitToolfaceHSRad: math.NaN()},
	}
	// Build a short slide window so slide_3d can become eligible.
	ctx.Realtime.Recent = synthesizeSlideWindow(depth-5, depth, 1_000_000-60_000, 1_000_000, 15)

	out := RunProjectionEngine(ctx)
	if len(out.AllResults) != 5 {
		t.Fatalf("expected 5 methods, got %d", len(out.AllResults))
	}
	ids := map[string]bool{}
	for _, r := range out.AllResults {
		ids[r.MethodID] = true
	}
	for _, id := range []string{MethodTangent, MethodTrendN, MethodIncNearBitComp2D, MethodSlide3D, MethodPDPDeadReckon} {
		if !ids[id] {
			t.Fatalf("missing method %s", id)
		}
	}
	if out.Primary.State == nil && out.Primary.Eligible.OK {
		t.Fatal("primary eligible but nil state")
	}
	// Alternates should exclude primary among eligible
	for _, a := range out.Alternates {
		if a.MethodID == out.Primary.MethodID {
			t.Fatalf("alternate duplicates primary %s", a.MethodID)
		}
	}
}

func synthesizeSlideWindow(md0, md1 float64, t0, t1 int64, tfDeg float64) []RealtimeSample {
	n := 8
	out := make([]RealtimeSample, n)
	for i := 0; i < n; i++ {
		frac := float64(i) / float64(n-1)
		md := md0 + (md1-md0)*frac
		tm := t0 + int64(float64(t1-t0)*frac)
		hole := md + 0.5
		inc := 20.0 + frac*1.5
		rpm := 5.0
		rop := 30.0
		pump := 500.0
		tf := tfDeg
		mdc := md
		out[i] = RealtimeSample{
			SampleTimeMs: tm, DepthBitM: &mdc, DepthHoleM: &hole,
			IncNearBitRawDeg: &inc, ToolfaceRawDeg: &tf, RPM: &rpm, ROPMPerHr: &rop, PumpTotalLpm: &pump,
		}
	}
	return out
}

func TestClassifyRPMHysteresis(t *testing.T) {
	// Mid band with no prior -> UNKNOWN
	if classifyRPMHysteresis(30, 20, 45, RigUnknown) != RigDrillingUnknown {
		t.Fatal("expected unknown in mid band")
	}
	// Stay rotate while in mid band
	if classifyRPMHysteresis(30, 20, 45, RigDrillingRotate) != RigDrillingRotate {
		t.Fatal("expected stay rotate")
	}
	// Drop to slide only below slideMax
	if classifyRPMHysteresis(10, 20, 45, RigDrillingRotate) != RigDrillingSlide {
		t.Fatal("expected flip to slide")
	}
}

func TestConfidenceDistanceMonotonic(t *testing.T) {
	s1 := distanceScore(10, 200)
	s2 := distanceScore(100, 200)
	if s2 >= s1 {
		t.Fatalf("distance score should decrease with advance: %v vs %v", s1, s2)
	}
}

func TestPDPMethodEligible(t *testing.T) {
	depth := 120.0
	hole := 120.2
	rop := 25.0
	rpm := 8.0
	ctx := ProjectionContext{
		Base: SurveyStationPose{MD: 100, IncDeg: 15, AziDeg: 0, NorthM: 0, EastM: 0, TvdM: 100},
		Realtime: RealtimeWindow{
			Latest: RealtimeSample{
				SampleTimeMs: 1000, DepthBitM: &depth, DepthHoleM: &hole,
				ROPMPerHr: &rop, RPM: &rpm, PumpTotalLpm: floatPtr(500),
				RigStateHint: "DRILLING",
			},
		},
		Policy:           DefaultProjectionPolicy(),
		Derivation:       DefaultDerivationPolicy(),
		EvaluationTimeMs: 1000,
		PDP:              PDPExtras{UseMetricMD: true, NearBitIncRad: math.NaN(), NearBitToolfaceHSRad: math.NaN()},
	}
	m := pdpDeadReckonMethod{}
	res := m.Project(ctx)
	if !res.Eligible.OK || res.State == nil {
		t.Fatalf("pdp ineligible: %#v", res.Eligible)
	}
	if res.Confidence.ConfidenceClass == ConfidenceHIGH {
		t.Fatal("pdp must be capped at MEDIUM")
	}
	if res.State.MdProjM <= ctx.Base.MD {
		t.Fatal("expected MD advance")
	}
}
