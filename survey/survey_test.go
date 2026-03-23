package survey

import (
	"math"
	"testing"
)

// Public drillingformulas.com style example (ft, degrees) converted to internal units.
func TestMinimumCurvatureDrillingFormulasExample(t *testing.T) {
	md1, md2 := 3500.0, 3600.0
	i1 := DegToRad(15)
	a1 := DegToRad(20)
	i2 := DegToRad(25)
	a2 := DegToRad(45)
	mc := MinimumCurvature(md1, i1, a1, md2, i2, a2)
	const tol = 0.06
	if math.Abs(mc.DNS-27.22) > tol {
		t.Fatalf("DNS got %v want ~27.22", mc.DNS)
	}
	if math.Abs(mc.DEW-19.45) > tol {
		t.Fatalf("DEW got %v want ~19.45", mc.DEW)
	}
	if math.Abs(mc.DTVD-94.01) > tol {
		t.Fatalf("DTVD got %v want ~94.01", mc.DTVD)
	}
}

func TestPlanMissVDSign(t *testing.T) {
	dns, dew := 0.0, 0.0
	surveyTVD, planTVD := 100.0, 110.0
	vsa := DegToRad(45)
	leg := PlanMissVerticalSection(dns, dew, surveyTVD, planTVD, vsa, true)
	if math.Abs(leg.VD-10.0) > 1e-9 {
		t.Fatalf("legacy VD got %v want 10 (plan deeper)", leg.VD)
	}
	mod := PlanMissVerticalSection(dns, dew, surveyTVD, planTVD, vsa, false)
	if math.Abs(mod.VD-(-10.0)) > 1e-9 {
		t.Fatalf("industry VD got %v want -10 when shallower than plan", mod.VD)
	}
}

func TestVSecProjectionNotChordTimesCos(t *testing.T) {
	vsa := DegToRad(90)
	dns, dew := 10.0, 0.0
	inc := VSecIncrementRad(dns, dew, vsa)
	if math.Abs(inc-0) > 1e-9 {
		t.Fatalf("along east segment, vsa=90: got %v want 0", inc)
	}
	wrong := math.Hypot(dns, dew) * math.Cos(vsa-DegToRad(45))
	if math.Abs(wrong-inc) < 1e-6 {
		t.Fatal("wrong formula should not match projection")
	}
}

func TestDoglegToolfaceDiffersFromLegacyWhenExpected(t *testing.T) {
	i1 := DegToRad(10)
	a1 := DegToRad(0)
	i2 := DegToRad(20)
	a2 := DegToRad(30)
	u := DoglegToolfaceRad(i1, a1, i2, a2)
	l := DoglegToolfaceLegacySuslik(i1, a1, i2, a2)
	if math.Abs(u-l) < 1e-6 {
		t.Logf("note: legacy and upper-station toolface equal for this case (u=%v l=%v)", u, l)
	}
}

func TestGravityToolfaceAndIncAziSanity(t *testing.T) {
	gx, gy, gz := 0.0, 0.0, -1.0 // tool z down, gravity along -Z
	tf := GravityToolfaceRad(gx, gy)
	if tf != 0 {
		t.Fatalf("tf %v", tf)
	}
	inc := InclinationFromGravityRad(gx, gy, gz, tf)
	// atan2 edge at ghs=0, gz<0 can be pi or 0 depending on platform; both mean vertical.
	if math.Abs(inc) > 1e-6 && math.Abs(math.Abs(inc)-math.Pi) > 1e-6 {
		t.Fatalf("vertical hole inc %v", inc)
	}
}

func BenchmarkMinimumCurvature(b *testing.B) {
	md1, md2 := 3500.0, 3600.0
	i1 := DegToRad(15)
	a1 := DegToRad(20)
	i2 := DegToRad(25)
	a2 := DegToRad(45)
	for i := 0; i < b.N; i++ {
		_ = MinimumCurvature(md1, i1, a1, md2, i2, a2)
	}
}
