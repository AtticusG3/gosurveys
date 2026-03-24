package survey

import "math"

// SlideRotateMode distinguishes slide (oriented toolface) vs rotate drilling for dead reckoning.
type SlideRotateMode int

const (
	ModeSlide SlideRotateMode = iota
	ModeRotate
	ModeAuto // pick slide vs rotate from RPM thresholds
)

// CourseLengthM is the metric course length used in legacy PDP workflows (degrees per 30 m).
const CourseLengthM = 30.0

// CourseLengthFt is the imperial course length (degrees per 100 ft).
const CourseLengthFt = 100.0

// SegmentTrend summarizes a completed slide or rotate interval for use as a prior in projection.
type SegmentTrend struct {
	Mode SlideRotateMode

	// AvgDLSDegPerCL is mean dogleg severity in degrees per course length (30 m or 100 ft per isMetric).
	AvgDLSDegPerCL float64
	// AvgToolfaceRad is circular-mean gravity toolface over slide intervals (radians); omit if unknown.
	AvgToolfaceRad float64

	// AvgBuildDegPerCL and AvgTurnDegPerCL are mean build / turn rates (deg per CL) observed while rotating.
	AvgBuildDegPerCL float64
	AvgTurnDegPerCL  float64

	TotalMD float64
	// SampleCount is optional number of micro-segments aggregated.
	SampleCount int
}

// DoglegAngleFromSeverity returns the dogleg angle (radians) for a straight MD step and industry DLS.
// dlsDegPerCL is degrees per 30 m (metric) or per 100 ft (imperial). deltaMD uses the same length unit as CL.
func DoglegAngleFromSeverity(deltaMD, dlsDegPerCL float64, isMetric bool) float64 {
	cl := CourseLengthFt
	if isMetric {
		cl = CourseLengthM
	}
	if cl <= 0 || deltaMD <= 0 {
		return 0
	}
	return DegToRad(dlsDegPerCL) * (deltaMD / cl)
}

// SlidingIncAziAfterDogleg updates inclination and azimuth after a slide-style dogleg (high-side toolface),
// matching the standard spherical dogleg closure used in PDP-style sliding calc (beta and TF in radians).
// Returns inc2, azi2 with azi2 wrapped to [0, 2*pi).
func SlidingIncAziAfterDogleg(inc1, azi1, beta, toolfaceHS float64) (inc2, azi2 float64) {
	if beta <= 0 {
		return inc1, Normalize0To2Pi(azi1)
	}
	cosI2 := math.Cos(inc1)*math.Cos(beta) - math.Sin(inc1)*math.Sin(beta)*math.Cos(toolfaceHS)
	cosI2 = math.Max(-1, math.Min(1, cosI2))
	inc2 = math.Acos(cosI2)

	sinI2 := math.Sin(inc2)
	var dA float64
	if sinI2 > 1e-12 {
		sArg := math.Sin(beta) * math.Sin(toolfaceHS)
		cArg := math.Sin(inc1)*math.Cos(beta) + math.Cos(inc1)*math.Sin(beta)*math.Cos(toolfaceHS)
		dA = math.Atan2(sArg, cArg)
	} else {
		dA = 0
	}
	azi2 = Normalize0To2Pi(azi1 + dA)
	return inc2, azi2
}

// RotatingIncAziFromRates applies constant build and turn rates (deg per course length) over deltaMD.
// inc1, azi1 in radians; rates match legacy br/tr scaling.
func RotatingIncAziFromRates(inc1, azi1, deltaMD float64, buildDegPerCL, turnDegPerCL float64, isMetric bool) (inc2, azi2 float64) {
	cl := CourseLengthFt
	if isMetric {
		cl = CourseLengthM
	}
	if deltaMD <= 0 || cl <= 0 {
		return inc1, Normalize0To2Pi(azi1)
	}
	dInc := DegToRad(buildDegPerCL) * (deltaMD / cl)
	dAzi := DegToRad(turnDegPerCL) * (deltaMD / cl)
	inc2 = inc1 + dInc
	inc2 = math.Max(0, math.Min(math.Pi, inc2))
	azi2 = Normalize0To2Pi(azi1 + dAzi)
	return inc2, azi2
}

// EquivalentDLSFromBuildTurn estimates a scalar DLS (deg/CL) from build and turn rates at inclination incRad.
func EquivalentDLSFromBuildTurn(incRad, buildDegPerCL, turnDegPerCL float64) float64 {
	t := turnDegPerCL * math.Sin(incRad)
	return math.Hypot(buildDegPerCL, t)
}

// DeltaMDFromROP returns along-hole length advanced in deltaTSeconds when ROP is in meters per hour.
func DeltaMDFromROP(ropMPerHour, deltaTSeconds float64) float64 {
	if ropMPerHour <= 0 || deltaTSeconds <= 0 {
		return 0
	}
	return ropMPerHour * (deltaTSeconds / 3600.0)
}

// DeltaMDFromROPFtPerHr returns MD increment when ROP is in feet per hour.
func DeltaMDFromROPFtPerHr(ropFtPerHour, deltaTSeconds float64) float64 {
	if ropFtPerHour <= 0 || deltaTSeconds <= 0 {
		return 0
	}
	return ropFtPerHour * (deltaTSeconds / 3600.0)
}

// RPMBlendWeight maps RPM to [0,1] weight toward **rotate** behavior (1 = fully rotate-like).
// Below rotateBelowRPM weight is 0; above rotateAboveRPM weight is 1; linear between.
func RPMBlendWeight(rpm, rotateBelowRPM, rotateAboveRPM float64) float64 {
	if rotateAboveRPM <= rotateBelowRPM {
		if rpm >= rotateAboveRPM {
			return 1
		}
		return 0
	}
	if rpm <= rotateBelowRPM {
		return 0
	}
	if rpm >= rotateAboveRPM {
		return 1
	}
	return (rpm - rotateBelowRPM) / (rotateAboveRPM - rotateBelowRPM)
}

// CircularMeanAngleRad returns the mean direction of angles in radians; 0 if empty.
func CircularMeanAngleRad(angles []float64) float64 {
	if len(angles) == 0 {
		return 0
	}
	var sx, sy float64
	n := 0
	for _, a := range angles {
		if math.IsNaN(a) || math.IsInf(a, 0) {
			continue
		}
		sx += math.Cos(a)
		sy += math.Sin(a)
		n++
	}
	if n == 0 {
		return 0
	}
	return Normalize0To2Pi(math.Atan2(sy/float64(n), sx/float64(n)))
}

// DeadReckonState is a positioned attitude snapshot for projection.
type DeadReckonState struct {
	MD, TVD, NS, EW float64
	Inc, Azi        float64 // radians
}

// DeadReckonInput is one integration slice (continuous near-bit feed + drilling context).
type DeadReckonInput struct {
	DeltaTSec float64

	// NearBitIncRad, NearBitToolfaceHSRad: real-time continuous estimates (gravity TF, radians).
	NearBitIncRad        float64
	NearBitToolfaceHSRad float64

	RPM float64
	// ROPMPerHr or ROPFtPerHr; use one positive value for distance stepping.
	ROPMPerHr   float64
	ROPFtPerHr  float64
	UseMetricMD bool

	// DLSDegPerCL is live dogleg severity prior in degrees per course length (30 m or 100 ft).
	DLSDegPerCL float64

	SlideTrend, RotateTrend *SegmentTrend

	// RotateRPMBelow / RotateRPMAbove: when ModeAuto, RPM >= midpoint of band favors rotate-style integration.
	RotateRPMBelow float64
	RotateRPMAbove float64

	Mode SlideRotateMode
}

// ProjectDeadReckoning advances state by one time slice using ROP, near-bit inc/toolface, and segment trends.
// ModeAuto uses RPM thresholds: below band -> slide dogleg; at/above midpoint -> rotate build/turn rates when available.
func ProjectDeadReckoning(prev DeadReckonState, in DeadReckonInput) DeadReckonState {
	var deltaMD float64
	if in.UseMetricMD {
		deltaMD = DeltaMDFromROP(in.ROPMPerHr, in.DeltaTSec)
	} else {
		deltaMD = DeltaMDFromROPFtPerHr(in.ROPFtPerHr, in.DeltaTSec)
	}
	if deltaMD <= 0 || in.DeltaTSec <= 0 {
		return prev
	}

	incStart := prev.Inc
	if !math.IsNaN(in.NearBitIncRad) {
		incStart = in.NearBitIncRad
	}

	mode := in.Mode
	if mode == ModeAuto {
		w := RPMBlendWeight(in.RPM, in.RotateRPMBelow, in.RotateRPMAbove)
		if w >= 0.5 {
			mode = ModeRotate
		} else {
			mode = ModeSlide
		}
	}

	tf := in.NearBitToolfaceHSRad
	if math.IsNaN(tf) {
		tf = 0
	}
	tf = CheckToolfaceRadLegacy(tf)
	if in.SlideTrend != nil && in.SlideTrend.TotalMD > 0 && !math.IsNaN(in.SlideTrend.AvgToolfaceRad) {
		tf = CircularMeanAngleRad([]float64{tf, in.SlideTrend.AvgToolfaceRad})
		tf = CheckToolfaceRadLegacy(tf)
	}

	dlsSlide := in.DLSDegPerCL
	if in.SlideTrend != nil && in.SlideTrend.TotalMD > 0 && in.SlideTrend.AvgDLSDegPerCL > 0 {
		if dlsSlide > 0 {
			dlsSlide = 0.5 * (dlsSlide + in.SlideTrend.AvgDLSDegPerCL)
		} else {
			dlsSlide = in.SlideTrend.AvgDLSDegPerCL
		}
	}

	var inc2, azi2 float64
	switch mode {
	case ModeRotate:
		br, tr := 0.0, 0.0
		if in.RotateTrend != nil {
			br = in.RotateTrend.AvgBuildDegPerCL
			tr = in.RotateTrend.AvgTurnDegPerCL
		}
		if br != 0 || tr != 0 {
			inc2, azi2 = RotatingIncAziFromRates(incStart, prev.Azi, deltaMD, br, tr, in.UseMetricMD)
		} else {
			dlsR := in.DLSDegPerCL
			if in.RotateTrend != nil && in.RotateTrend.TotalMD > 0 {
				if in.RotateTrend.AvgDLSDegPerCL > 0 {
					dlsR = in.RotateTrend.AvgDLSDegPerCL
				} else {
					dlsR = EquivalentDLSFromBuildTurn(incStart, in.RotateTrend.AvgBuildDegPerCL, in.RotateTrend.AvgTurnDegPerCL)
				}
			}
			if dlsR <= 0 {
				dlsR = dlsSlide
			}
			beta := DoglegAngleFromSeverity(deltaMD, dlsR, in.UseMetricMD)
			inc2, azi2 = SlidingIncAziAfterDogleg(incStart, prev.Azi, beta, tf)
		}
	default: // ModeSlide
		dls := dlsSlide
		if dls <= 0 {
			dls = in.DLSDegPerCL
		}
		beta := DoglegAngleFromSeverity(deltaMD, dls, in.UseMetricMD)
		inc2, azi2 = SlidingIncAziAfterDogleg(incStart, prev.Azi, beta, tf)
	}

	md2 := prev.MD + deltaMD
	mc := MinimumCurvature(prev.MD, prev.Inc, prev.Azi, md2, inc2, azi2)
	return DeadReckonState{
		MD:  md2,
		TVD: prev.TVD + mc.DTVD,
		NS:  prev.NS + mc.DNS,
		EW:  prev.EW + mc.DEW,
		Inc: inc2,
		Azi: azi2,
	}
}

// CheckToolfaceRadLegacy nudges toolface away from 0, pi, and 2*pi like PdpCalc.checkToolface.
func CheckToolfaceRadLegacy(tf float64) float64 {
	const eps = 1e-10
	if math.IsNaN(tf) || math.IsInf(tf, 0) {
		return eps
	}
	tf = Normalize0To2Pi(tf)
	if tf < eps || tf > 2*math.Pi-eps {
		return eps
	}
	if math.Abs(tf-math.Pi) < eps {
		if tf <= math.Pi {
			return math.Pi - eps
		}
		return math.Pi + eps
	}
	return tf
}

// ProjectDeadReckoningSeries applies a sequence of inputs in order.
func ProjectDeadReckoningSeries(start DeadReckonState, inputs []DeadReckonInput) []DeadReckonState {
	out := make([]DeadReckonState, len(inputs))
	s := start
	for i := range inputs {
		s = ProjectDeadReckoning(s, inputs[i])
		out[i] = s
	}
	return out
}

// AggregateSlideTrend computes mean DLS and circular-mean toolface from recent slide micro-segments
// (e.g. from bit projection between surveys). mdSteps and dlsDeg must have equal length; tfRad may be shorter (ignored entries).
func AggregateSlideTrend(mdSteps []float64, dlsDeg []float64, tfRad []float64) SegmentTrend {
	tr := SegmentTrend{Mode: ModeSlide}
	n := len(mdSteps)
	if n == 0 || len(dlsDeg) != n {
		return tr
	}
	var sumW, sumD float64
	var tfList []float64
	for i := 0; i < n; i++ {
		w := mdSteps[i]
		if w <= 0 || math.IsNaN(w) {
			continue
		}
		d := dlsDeg[i]
		if math.IsNaN(d) {
			continue
		}
		sumW += w
		sumD += d * w
		if i < len(tfRad) && !math.IsNaN(tfRad[i]) {
			tfList = append(tfList, tfRad[i])
		}
	}
	if sumW > 0 {
		tr.AvgDLSDegPerCL = sumD / sumW
		tr.TotalMD = sumW
		tr.SampleCount = n
	}
	if len(tfList) > 0 {
		tr.AvgToolfaceRad = CircularMeanAngleRad(tfList)
	}
	return tr
}

// AggregateRotateTrend computes mean build/turn rates weighted by MD step (deg per CL over each step).
func AggregateRotateTrend(mdSteps []float64, buildDegPerCL []float64, turnDegPerCL []float64) SegmentTrend {
	tr := SegmentTrend{Mode: ModeRotate}
	n := len(mdSteps)
	if n == 0 || len(buildDegPerCL) != n || len(turnDegPerCL) != n {
		return tr
	}
	var sumW, sumB, sumT float64
	for i := 0; i < n; i++ {
		w := mdSteps[i]
		if w <= 0 || math.IsNaN(w) {
			continue
		}
		b, t := buildDegPerCL[i], turnDegPerCL[i]
		if math.IsNaN(b) || math.IsNaN(t) {
			continue
		}
		sumW += w
		sumB += b * w
		sumT += t * w
	}
	if sumW > 0 {
		tr.AvgBuildDegPerCL = sumB / sumW
		tr.AvgTurnDegPerCL = sumT / sumW
		tr.TotalMD = sumW
		tr.SampleCount = n
	}
	return tr
}
