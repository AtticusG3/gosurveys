package survey

import "math"

// HOffsetRad is -ns*sin(vsa) + ew*cos(vsa) (legacy survey-helper), radians/length units consistent with ns/ew.
func HOffsetRad(ns, ew, vsa float64) float64 {
	return -ns*math.Sin(vsa) + ew*math.Cos(vsa)
}

// VSecIncrementRad returns incremental vertical-section horizontal distance along section azimuth vsa.
// dns, dew are segment deltas (next-prev). This replaces the legacy |horizontal|*cos(vsa-azi), which
// wrongly assumes the chord aligns with the survey azimuth.
func VSecIncrementRad(dns, dew, vsa float64) float64 {
	return dns*math.Cos(vsa) + dew*math.Sin(vsa)
}

// TotalHorizontalLength adds segment horizontal length to previous THL.
func TotalHorizontalLength(prevTHL, dns, dew float64) float64 {
	return prevTHL + math.Hypot(dns, dew)
}

// ClosureAzimuthRad is atan2(ew, ns) wrapped to [0, 2*pi).
func ClosureAzimuthRad(ns, ew float64) float64 {
	return Normalize0To2Pi(math.Atan2(ew, ns))
}

// BuildTurnRatesDegPerUnit returns build (inc) and turn (azi) rates in degrees per cf length units of MD.
// mdStep is next.md - prev.md. isMetric uses cf=30 else 100 (legacy convention).
func BuildTurnRatesDegPerUnit(prevInc, prevAzi, nextInc, nextAzi, mdStep float64, isMetric bool) (br, tr float64) {
	cf := 100.0
	if isMetric {
		cf = 30.0
	}
	if mdStep <= 1e-15 {
		return 0, 0
	}
	dInc := nextInc - prevInc
	dAzi := ShortestAngleDiff(prevAzi, nextAzi)
	br = RadToDeg(dInc) / mdStep * cf
	tr = RadToDeg(dAzi) / mdStep * cf
	return br, tr
}

// DeltaAziRad (legacy getDeltaAzi): dAzi = decl - gridconv*coefficient; coefficient flips sign when lat*lon >= 0.
func DeltaAziRad(decl, gridconv, lat, lon float64) float64 {
	coeff := 1.0
	if lat != 0 && lon != 0 && lat*lon >= 0 {
		coeff = -1
	}
	return decl - gridconv*coeff
}
