package survey

import (
	"math"
	"testing"
)

// surveyUnitVec returns the usual NED / minimum-curvature unit tangent:
// North = sin(I)cos(A), East = sin(I)sin(A), Down = cos(I).
func surveyUnitVec(inc, azi float64) (n, e, d float64) {
	si := math.Sin(inc)
	return si * math.Cos(azi), si * math.Sin(azi), math.Cos(inc)
}

func dotSurvey(inc1, azi1, inc2, azi2 float64) float64 {
	n1, e1, d1 := surveyUnitVec(inc1, azi1)
	n2, e2, d2 := surveyUnitVec(inc2, azi2)
	return n1*n2 + e1*e2 + d1*d2
}

func doglegFromDotProduct(inc1, azi1, inc2, azi2 float64) float64 {
	c := dotSurvey(inc1, azi1, inc2, azi2)
	if c > 1 {
		c = 1
	}
	if c < -1 {
		c = -1
	}
	return math.Acos(c)
}

// minimumCurvatureFromDotProduct uses the textbook dot product for beta and the
// closed-form RF = (2/beta)*tan(beta/2) (limit 1 at beta=0). It does not call
// DoglegAngleRad or ratioFactor, so it cross-checks those helpers.
func minimumCurvatureFromDotProduct(md1, inc1, azi1, md2, inc2, azi2 float64) (dmd, dtvd, dns, dew, beta, rf float64) {
	dmd = md2 - md1
	if dmd <= 0 {
		dmd = 1e-5
	}
	beta = doglegFromDotProduct(inc1, azi1, inc2, azi2)
	if beta < 1e-15 {
		rf = 1
	} else {
		rf = 2 * math.Tan(beta*0.5) / beta
	}
	n1, e1, d1 := surveyUnitVec(inc1, azi1)
	n2, e2, d2 := surveyUnitVec(inc2, azi2)
	h := dmd * 0.5 * rf
	dtvd = h * (d1 + d2)
	dns = h * (n1 + n2)
	dew = h * (e1 + e2)
	return dmd, dtvd, dns, dew, beta, rf
}

const accTol = 1e-9

func TestDoglegAngleVsDotProduct(t *testing.T) {
	cases := []struct {
		i1, a1, i2, a2 float64
	}{
		{DegToRad(15), DegToRad(20), DegToRad(25), DegToRad(45)},
		{DegToRad(0), DegToRad(0), DegToRad(3), DegToRad(10)},
		{DegToRad(89), DegToRad(270), DegToRad(89), DegToRad(280)},
		{DegToRad(45), DegToRad(0), DegToRad(45), DegToRad(90)},
	}
	for _, c := range cases {
		bSin := DoglegAngleRad(c.i1, c.a1, c.i2, c.a2)
		bDot := doglegFromDotProduct(c.i1, c.a1, c.i2, c.a2)
		if math.Abs(bSin-bDot) > accTol && math.Abs(bSin-bDot) > accTol*math.Max(1, math.Abs(bDot)) {
			t.Errorf("dogleg mismatch sin=%v dot=%v (i1,a1,i2,a2)=(%v,%v,%v,%v)",
				bSin, bDot, c.i1, c.a1, c.i2, c.a2)
		}
	}
}

func TestMinimumCurvatureVsDotProductFormulation(t *testing.T) {
	md1, md2 := 3500.0, 3600.0
	i1 := DegToRad(15)
	a1 := DegToRad(20)
	i2 := DegToRad(25)
	a2 := DegToRad(45)

	mc := MinimumCurvature(md1, i1, a1, md2, i2, a2)
	_, wantTVD, wantNS, wantEW, wantBeta, wantRF := minimumCurvatureFromDotProduct(md1, i1, a1, md2, i2, a2)

	if math.Abs(mc.DTVD-wantTVD) > accTol {
		t.Fatalf("DTVD got %v want %v", mc.DTVD, wantTVD)
	}
	if math.Abs(mc.DNS-wantNS) > accTol {
		t.Fatalf("DNS got %v want %v", mc.DNS, wantNS)
	}
	if math.Abs(mc.DEW-wantEW) > accTol {
		t.Fatalf("DEW got %v want %v", mc.DEW, wantEW)
	}
	if math.Abs(mc.DoglegRad-wantBeta) > accTol {
		t.Fatalf("DoglegRad got %v want %v", mc.DoglegRad, wantBeta)
	}
	if math.Abs(mc.RF-wantRF) > accTol {
		t.Fatalf("RF got %v want %v", mc.RF, wantRF)
	}
}

func TestMinimumCurvatureStraightHoleTangentLine(t *testing.T) {
	const dmd = 100.0
	inc := DegToRad(30)
	azi := DegToRad(45)
	md1, md2 := 1000.0, 1000.0+dmd
	mc := MinimumCurvature(md1, inc, azi, md2, inc, azi)
	if mc.DoglegRad > 1e-12 {
		t.Fatalf("dogleg should be 0, got %v", mc.DoglegRad)
	}
	wantTVD := dmd * math.Cos(inc)
	wantNS := dmd * math.Sin(inc) * math.Cos(azi)
	wantEW := dmd * math.Sin(inc) * math.Sin(azi)
	if math.Abs(mc.DTVD-wantTVD) > 1e-9 {
		t.Fatalf("DTVD got %v want %v", mc.DTVD, wantTVD)
	}
	if math.Abs(mc.DNS-wantNS) > 1e-9 {
		t.Fatalf("DNS got %v want %v", mc.DNS, wantNS)
	}
	if math.Abs(mc.DEW-wantEW) > 1e-9 {
		t.Fatalf("DEW got %v want %v", mc.DEW, wantEW)
	}
}

func TestRatioFactorSmallAngleMatchesFull(t *testing.T) {
	for _, beta := range []float64{1e-6, 1e-4, 0.01, 0.02, 0.05, 0.1, 0.5, 1.0} {
		got := ratioFactor(beta)
		full := 2 * math.Tan(beta*0.5) / beta
		if math.Abs(got-full) > 1e-14*math.Max(1, math.Abs(full)) {
			t.Fatalf("beta=%v got RF=%v full=%v", beta, got, full)
		}
	}
}
