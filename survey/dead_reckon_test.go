package survey

import (
	"math"
	"testing"
)

func TestSlidingIncAziZeroDoglegIdentity(t *testing.T) {
	i, a := SlidingIncAziAfterDogleg(DegToRad(40), DegToRad(100), 0, 0)
	if math.Abs(i-DegToRad(40)) > 1e-9 || math.Abs(a-DegToRad(100)) > 1e-9 {
		t.Fatalf("got inc=%v azi=%v", i, a)
	}
}

func TestRotatingRatesBuildOnly(t *testing.T) {
	i1 := DegToRad(30)
	a1 := DegToRad(0)
	i2, a2 := RotatingIncAziFromRates(i1, a1, 30, 3, 0, true) // 3 deg per 30 m over 30 m
	want := DegToRad(33)
	if math.Abs(i2-want) > 1e-6 {
		t.Fatalf("inc got %v want %v", RadToDeg(i2), RadToDeg(want))
	}
	if math.Abs(a2-a1) > 1e-9 {
		t.Fatalf("azi changed %v", RadToDeg(a2))
	}
}

func TestDeltaMDFromROP(t *testing.T) {
	d := DeltaMDFromROP(120, 1800) // 120 m/h for 30 min
	if math.Abs(d-60) > 1e-9 {
		t.Fatalf("got %v", d)
	}
}

func TestDoglegAngleFromSeverity(t *testing.T) {
	b := DoglegAngleFromSeverity(30, 9, true) // 9 deg/30m over 30 m -> 9 deg
	if math.Abs(RadToDeg(b)-9) > 1e-6 {
		t.Fatalf("got %v deg", RadToDeg(b))
	}
}

func TestProjectDeadReckoningAdvancesMD(t *testing.T) {
	start := DeadReckonState{MD: 1000, Inc: DegToRad(30), Azi: DegToRad(45)}
	in := DeadReckonInput{
		DeltaTSec:            3600,
		NearBitIncRad:        DegToRad(30),
		NearBitToolfaceHSRad: 0,
		ROPMPerHr:            60,
		UseMetricMD:          true,
		DLSDegPerCL:          2,
		Mode:                 ModeSlide,
	}
	out := ProjectDeadReckoning(start, in)
	if math.Abs(out.MD-1060) > 1e-6 {
		t.Fatalf("MD got %v", out.MD)
	}
	if out.TVD <= start.TVD {
		t.Fatalf("TVD should increase for inc>0")
	}
}

func TestCheckToolfaceRadSuslik(t *testing.T) {
	tf := CheckToolfaceRadSuslik(0)
	if tf <= 0 || tf > 1e-8 {
		t.Fatalf("nudged tf %v", tf)
	}
}

func TestAggregateSlideTrend(t *testing.T) {
	md := []float64{10, 20}
	dls := []float64{4, 8}
	tf := []float64{0, math.Pi / 2}
	tr := AggregateSlideTrend(md, dls, tf)
	if math.Abs(tr.AvgDLSDegPerCL-20.0/3.0) > 1e-6 {
		t.Fatalf("avg dls got %v", tr.AvgDLSDegPerCL)
	}
	if tr.TotalMD != 30 {
		t.Fatalf("total md %v", tr.TotalMD)
	}
}
