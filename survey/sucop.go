package survey

import "math"

const sucopNIter = 5
const sucopNBz = 21

// DipAngleBetweenVectorsRad is asin((g·b)/(|g||b|)) used in legacy QC (not inclination).
func DipAngleBetweenVectorsRad(gx, gy, gz, bx, by, bz float64) float64 {
	gt := math.Hypot(gx, math.Hypot(gy, gz))
	bt := math.Hypot(bx, math.Hypot(by, bz))
	if gt < 1e-15 || bt < 1e-15 {
		return math.NaN()
	}
	d := (gx*bx + gy*by + gz*bz) / (gt * bt)
	d = math.Max(-1, math.Min(1, d))
	return math.Asin(d)
}

// ObjectiveE is the legacy norm for axial Bz search (scaled b units).
func ObjectiveE(gx, gy, gz, bx, by, bz, btotal, dipangle float64) float64 {
	gt := math.Hypot(gx, math.Hypot(gy, gz))
	bt := math.Hypot(bx, math.Hypot(by, bz))
	if gt < 1e-15 || bt < 1e-15 {
		return math.MaxFloat64
	}
	dip := DipAngleBetweenVectorsRad(gx, gy, gz, bx, by, bz)
	return bt*bt + btotal*btotal - 2*bt*btotal*math.Cos(dip-dipangle)
}

// AxialBzCorrection returns bzcorr from measured bx,by,bz and gravity, matching legacy axial() disambiguation.
func AxialBzCorrection(gx, gy, gz, bx, by, bz, btotal, dipangle float64) float64 {
	bint := 100.0
	bzstart := bz
	var bzlmin, bzrmin float64

	for iter := 0; iter < sucopNIter; iter++ {
		bzmin := bzstart - bint
		bzmax := bzstart + bint
		step := (bzmax - bzmin) / float64(sucopNBz-1)

		// left sweep from bzmin upward
		minE := math.MaxFloat64
		bzlmin = bz
		for i := 0; i < sucopNBz; i++ {
			cbz := bzmin + float64(i)*step
			e := ObjectiveE(gx, gy, gz, bx, by, cbz, btotal, dipangle)
			if e < minE {
				minE = e
				bzlmin = cbz
			}
			if i > 0 && e > minE {
				break
			}
		}

		// right sweep from bzmax downward
		minE = math.MaxFloat64
		bzrmin = bz
		for i := 0; i < sucopNBz; i++ {
			cbz := bzmax - float64(i)*step
			e := ObjectiveE(gx, gy, gz, bx, by, cbz, btotal, dipangle)
			if e < minE {
				minE = e
				bzrmin = cbz
			}
			if i > 0 && e > minE {
				break
			}
		}

		bint *= 0.5
	}

	tlf := GravityToolfaceRad(gx, gy)
	inc := InclinationFromGravityRad(gx, gy, gz, tlf)
	aziraw := MagneticAzimuthRawRad(bx, by, bz, tlf, inc)
	azil := MagneticAzimuthRawRad(bx, by, bzlmin, tlf, inc)
	azir := MagneticAzimuthRawRad(bx, by, bzrmin, tlf, inc)

	// Legacy logic uses linear abs difference, not circular (documented behavior).
	if math.Abs(aziraw-azil) <= math.Abs(aziraw-azir) {
		return bzlmin
	}
	return bzrmin
}

// ReportedAzimuthRad applies declination/grid offset to raw magnetic azimuth.
func ReportedAzimuthRad(rawMagAzi, dAzi float64) float64 {
	return Normalize0To2Pi(rawMagAzi + dAzi)
}
