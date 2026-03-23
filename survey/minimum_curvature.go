package survey

import "math"

// McSegment holds minimum-curvature increments between two drill points (radians for angles).
type McSegment struct {
	DeltaMD   float64
	DoglegRad float64
	RF        float64
	DTVD      float64
	DNS       float64
	DEW       float64
	// DLSRadPerM is spatial dogleg angle (rad) divided by DeltaMD (when DeltaMD > 0).
	DLSRadPerM float64
	// DLSDegPer30m is industry-style dogleg severity in degrees per 30 m (metric).
	DLSDegPer30m float64
}

const mcSmallDogleg = 0.02 // rad; match documented Suslik threshold

// ratioFactor returns RF = (2/beta)*tan(beta/2) with stable small-angle expansion.
func ratioFactor(beta float64) float64 {
	if beta < mcSmallDogleg {
		// Taylor: 2/x*tan(x/2) = 1 + x^2/12 + x^4/120 + O(x^6), x = beta
		b2 := beta * beta
		return 1 + b2/12 + b2*b2/120
	}
	h := beta * 0.5
	return 2 * math.Tan(h) / beta
}

// DoglegAngleRad is the minimum-curvature dogleg between directions (I1,A1) and (I2,A2), radians.
func DoglegAngleRad(inc1, azi1, inc2, azi2 float64) float64 {
	dI := (inc2 - inc1) * 0.5
	dA := (azi2 - azi1) * 0.5
	s := math.Sin(dI)*math.Sin(dI) + math.Sin(inc1)*math.Sin(inc2)*math.Sin(dA)*math.Sin(dA)
	if s < 0 {
		s = 0
	}
	if s > 1 {
		s = 1
	}
	return 2 * math.Asin(math.Sqrt(s))
}

// MinimumCurvature computes TVD/NS/EW increments and DLS between two stations (angles in radians).
func MinimumCurvature(md1, inc1, azi1, md2, inc2, azi2 float64) McSegment {
	dmd := md2 - md1
	out := McSegment{DeltaMD: dmd}
	if dmd <= 0 {
		dmd = 1e-5
		out.DeltaMD = dmd
	}
	beta := DoglegAngleRad(inc1, azi1, inc2, azi2)
	out.DoglegRad = beta
	rf := ratioFactor(beta)
	out.RF = rf

	out.DTVD = (dmd * 0.5) * rf * (math.Cos(inc1) + math.Cos(inc2))
	out.DNS = (dmd * 0.5) * rf * (math.Sin(inc1)*math.Cos(azi1) + math.Sin(inc2)*math.Cos(azi2))
	out.DEW = (dmd * 0.5) * rf * (math.Sin(inc1)*math.Sin(azi1) + math.Sin(inc2)*math.Sin(azi2))

	// Dogleg angle via spherical dot product (stable for DLS when inc/azi equal).
	cosBeta := math.Cos(inc1)*math.Cos(inc2) + math.Sin(inc1)*math.Sin(inc2)*math.Cos(azi2-azi1)
	cosBeta = math.Max(-1, math.Min(1, cosBeta))
	betaAlt := math.Acos(cosBeta)
	if betaAlt > 1e-15 && dmd > 1e-15 {
		out.DLSRadPerM = betaAlt / dmd
		out.DLSDegPer30m = RadToDeg(betaAlt) * (30.0 / dmd)
	}
	return out
}
