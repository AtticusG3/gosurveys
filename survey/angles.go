package survey

import "math"

// Normalize0To2Pi wraps angle in radians to [0, 2*pi).
func Normalize0To2Pi(a float64) float64 {
	const twoPi = 2 * math.Pi
	for a < 0 {
		a += twoPi
	}
	for a >= twoPi {
		a -= twoPi
	}
	return a
}

// ShortestAngleDiff returns b-a wrapped to (-pi, pi] (signed shortest rotation from a to b).
func ShortestAngleDiff(a, b float64) float64 {
	d := b - a
	const twoPi = 2 * math.Pi
	for d > math.Pi {
		d -= twoPi
	}
	for d <= -math.Pi {
		d += twoPi
	}
	return d
}

// RadToDeg converts radians to degrees.
func RadToDeg(r float64) float64 {
	return r * 180 / math.Pi
}

// DegToRad converts degrees to radians.
func DegToRad(d float64) float64 {
	return d * math.Pi / 180
}
