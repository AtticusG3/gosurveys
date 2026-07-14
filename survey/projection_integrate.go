package survey

import "math"

// IncAziFromTangentNED returns inclination and azimuth (radians) from unit NED tangent.
func IncAziFromTangentNED(tn, te, td float64) (incRad, aziRad float64) {
	incRad = math.Acos(math.Max(-1, math.Min(1, td)))
	h := math.Hypot(tn, te)
	if h < 1e-15 {
		return incRad, 0
	}
	aziRad = math.Atan2(te, tn)
	return incRad, Normalize0To2Pi(aziRad)
}

// CurvatureDegPer30mToRadPerM converts CurvatureObserved (deg/30m) to rad/m.
func CurvatureDegPer30mToRadPerM(curvDegPer30m float64) float64 {
	return DegToRad(curvDegPer30m) / 30.0
}

// IntegratedPose is the result of constant-curvature NED stepping.
type IntegratedPose struct {
	North, East, TVD float64
	IncRad, AziRad   float64
}

// IntegrateConstantCurvatureNED advances position and attitude under constant curvature
// along toolface direction in the local high-side frame (canonical §5.12).
func IntegrateConstantCurvatureNED(
	startNorth, startEast, startTvd float64,
	inc0Rad, azi0Rad float64,
	advanceM, curvatureRadPerM, toolfaceRad float64,
	stepM float64,
) IntegratedPose {
	n, e, d := startNorth, startEast, startTvd
	inc, azi := inc0Rad, azi0Rad
	if advanceM <= 0 {
		return IntegratedPose{North: n, East: e, TVD: d, IncRad: inc, AziRad: azi}
	}
	if stepM <= 0 {
		stepM = 0.5
	}
	nSteps := int(math.Ceil(advanceM / stepM))
	if nSteps < 1 {
		nSteps = 1
	}
	ds := advanceM / float64(nSteps)
	k := curvatureRadPerM

	for s := 0; s < nSteps; s++ {
		frame, ok := BuildProjectionFrame(inc, azi)
		if !ok {
			break
		}
		dn, de, dd := ToolfaceDirectionFromFrame(frame, toolfaceRad)
		tn, te, td := TangentNEDFromIncAzi(inc, azi)
		// Gravity-projection H points toward the low side of the hole; build (TF=0) is −H.
		// Risk-controls / PDP: TF=0 increases inclination for positive CurvatureObserved.
		tx := tn - k*dn*ds
		ty := te - k*de*ds
		tz := td - k*dd*ds
		tn, te, td = normalize3(tx, ty, tz)
		n += tn * ds
		e += te * ds
		d += td * ds
		inc, azi = IncAziFromTangentNED(tn, te, td)
	}
	return IntegratedPose{North: n, East: e, TVD: d, IncRad: inc, AziRad: azi}
}

// LinearSlopeIncOverMd returns least-squares slope of y vs x (e.g. IncDeg vs MD); ok=false if singular.
func LinearSlopeIncOverMd(md, y []float64) (slope float64, ok bool) {
	if len(md) != len(y) || len(md) < 2 {
		return 0, false
	}
	n := float64(len(md))
	var sumX, sumY, sumXX, sumXY float64
	for i := range md {
		x, yi := md[i], y[i]
		if math.IsNaN(x) || math.IsInf(x, 0) || math.IsNaN(yi) || math.IsInf(yi, 0) {
			return 0, false
		}
		sumX += x
		sumY += yi
		sumXX += x * x
		sumXY += x * yi
	}
	denom := n*sumXX - sumX*sumX
	if math.Abs(denom) < 1e-18 {
		return 0, false
	}
	return (n*sumXY - sumX*sumY) / denom, true
}

// TangentPositionNED advances along constant attitude by advanceM (degrees in, metres out).
func TangentPositionNED(baseNorth, baseEast, baseTvd, incDeg, aziDeg, advanceM float64) (north, east, tvd float64) {
	inc := DegToRad(incDeg)
	azi := DegToRad(aziDeg)
	dTvd := advanceM * math.Cos(inc)
	dNs := advanceM * math.Sin(inc) * math.Cos(azi)
	dEw := advanceM * math.Sin(inc) * math.Sin(azi)
	return baseNorth + dNs, baseEast + dEw, baseTvd + dTvd
}

// VSecIncrementM projects horizontal displacement onto vertical-section azimuth (degrees).
func VSecIncrementM(dNs, dEw, vsaDeg float64) float64 {
	return VSecIncrementRad(dNs, dEw, DegToRad(vsaDeg))
}
