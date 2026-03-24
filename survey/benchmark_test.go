package survey

import (
	"math"
	"testing"
)

func benchStations(n int) []*Station {
	out := make([]*Station, n)
	md := 0.0
	for i := 0; i < n; i++ {
		md += 10.0
		inc := DegToRad(10 + float64(i%5)*0.5)
		azi := DegToRad(20 + float64(i%7)*2)
		out[i] = &Station{MD: md, Inc: inc, Azi: azi}
	}
	return out
}

func BenchmarkMinimumCurvature(b *testing.B) {
	md1, i1, a1 := 100.0, DegToRad(12), DegToRad(25)
	md2, i2, a2 := 110.0, DegToRad(14), DegToRad(28)
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		_ = MinimumCurvature(md1, i1, a1, md2, i2, a2)
	}
}

func BenchmarkPlanMissVerticalSection(b *testing.B) {
	vsa := DegToRad(45.0)
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		_ = PlanMissVerticalSection(1.2, -0.8, 100.5, 102.0, vsa, false)
	}
}

func BenchmarkDoglegToolfaceRad(b *testing.B) {
	pi, pa := DegToRad(11), DegToRad(30)
	ni, na := DegToRad(13), DegToRad(35)
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		_ = DoglegToolfaceRad(pi, pa, ni, na)
	}
}

func BenchmarkRecalcChain_500Stations(b *testing.B) {
	n := 500
	ptrs := benchStations(n)
	anchor := &Station{MD: 0, Inc: DegToRad(0), Azi: DegToRad(0), TVD: 0, NS: 0, EW: 0, VSec: 0}
	vsa := DegToRad(42)
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		stations := make([]*Station, len(ptrs))
		for j := range ptrs {
			cp := *ptrs[j]
			stations[j] = &cp
		}
		RecalcChain(anchor, stations, vsa, nil, nil, nil, false)
	}
}

func BenchmarkRecalcChain_5000Stations(b *testing.B) {
	n := 5000
	ptrs := benchStations(n)
	anchor := &Station{MD: 0, Inc: DegToRad(0), Azi: DegToRad(0), TVD: 0, NS: 0, EW: 0, VSec: 0}
	vsa := DegToRad(42)
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		stations := make([]*Station, len(ptrs))
		for j := range ptrs {
			cp := *ptrs[j]
			stations[j] = &cp
		}
		RecalcChain(anchor, stations, vsa, nil, nil, nil, false)
	}
}

func BenchmarkProjectDeadReckoningSeries_1000(b *testing.B) {
	start := DeadReckonState{MD: 1000, Inc: DegToRad(30), Azi: DegToRad(45)}
	inputs := make([]DeadReckonInput, 1000)
	for i := range inputs {
		inputs[i] = DeadReckonInput{
			DeltaTSec:            1.0,
			NearBitIncRad:        DegToRad(30 + math.Sin(float64(i)*0.01)),
			NearBitToolfaceHSRad: DegToRad(90),
			RPM:                  60,
			ROPMPerHr:            60,
			UseMetricMD:          true,
			DLSDegPerCL:          2,
			Mode:                 ModeSlide,
		}
	}
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		_ = ProjectDeadReckoningSeries(start, inputs)
	}
}
