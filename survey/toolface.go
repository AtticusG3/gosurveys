package survey

import "math"

// GravityToolfaceRad (SUCTLF) is gravity-based toolface in the high-side plane, radians [0,2pi).
// gx, gy are gravity components in the tool frame (same convention as Suslik SUCTLF).
func GravityToolfaceRad(gx, gy float64) float64 {
	if gx == 0 && gy == 0 {
		return 0
	}
	t := math.Atan2(gy, -gx)
	if t < 0 {
		t += 2 * math.Pi
	}
	return t
}

// InclinationFromGravityRad (SUCINC) returns inclination from gravity vector and toolface, radians.
func InclinationFromGravityRad(gx, gy, gz, tlf float64) float64 {
	ghs := gx*math.Cos(tlf) - gy*math.Sin(tlf)
	if math.Abs(ghs) <= 1e-15 && math.Abs(gz) <= 1e-15 {
		return math.NaN()
	}
	return math.Atan2(-ghs, gz)
}

// MagneticAzimuthRawRad (SUCAZI before declination/grid offset), radians [0,2pi).
func MagneticAzimuthRawRad(bx, by, bz, tlf, inc float64) float64 {
	bhs := bx*math.Cos(tlf) - by*math.Sin(tlf)
	bhsr := bx*math.Sin(tlf) + by*math.Cos(tlf)
	bdum := bhs*math.Cos(inc) + bz*math.Sin(inc)
	if math.Abs(bdum) < 1e-7 {
		bdum = 0
	}
	if bhsr == 0 && bdum == 0 {
		return math.NaN()
	}
	azi := math.Atan2(-bhsr, bdum)
	if azi < 0 {
		azi += 2 * math.Pi
	}
	return azi
}

// DoglegToolfaceRad is the minimum-curvature dogleg toolface measured from the high side of the
// upper (shallower) station, radians [0, 2*pi). prev = upper, next = lower along hole.
//
// Suslik's documented getToolface used sin(I2) in the atan2 numerator; the usual industry form
// (e.g. upper-station high-side frame) uses sin(I1). See Formulas and Calculations for Drilling.
func DoglegToolfaceRad(prevInc, prevAzi, nextInc, nextAzi float64) float64 {
	dA := nextAzi - prevAzi
	y := math.Sin(prevInc) * math.Sin(dA)
	x := math.Cos(prevInc)*math.Sin(nextInc) - math.Sin(prevInc)*math.Cos(nextInc)*math.Cos(dA)
	tf := math.Atan2(y, x)
	if tf < 0 {
		tf += 2 * math.Pi
	}
	return tf
}

// DoglegToolfaceLegacySuslik matches the decompiled helper formula (may disagree with upper-station convention).
func DoglegToolfaceLegacySuslik(prevInc, prevAzi, nextInc, nextAzi float64) float64 {
	dA := nextAzi - prevAzi
	y := math.Sin(nextInc) * math.Sin(dA)
	x := math.Sin(nextInc)*math.Cos(prevInc)*math.Cos(dA) - math.Sin(prevInc)*math.Cos(nextInc)
	tf := math.Atan2(y, x)
	if tf < 0 {
		tf += 2 * math.Pi
	}
	return tf
}
