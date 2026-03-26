package survey

import (
	"math"
	"testing"
)

func approxEq(a, b, eps float64) bool {
	return math.Abs(a-b) <= eps
}

func TestProjectionFrameOrthonormal(t *testing.T) {
	inc := DegToRad(30.0)
	azi := DegToRad(45.0)
	f, ok := BuildProjectionFrame(inc, azi)
	if !ok {
		t.Fatal("expected valid frame")
	}
	eps := 1e-9
	dotTH := Dot3(f.Tn, f.Te, f.Td, f.Hn, f.He, f.Hd)
	dotTC := Dot3(f.Tn, f.Te, f.Td, f.Cn, f.Ce, f.Cd)
	dotHC := Dot3(f.Hn, f.He, f.Hd, f.Cn, f.Ce, f.Cd)
	if !approxEq(dotTH, 0, eps) || !approxEq(dotTC, 0, eps) || !approxEq(dotHC, 0, eps) {
		t.Fatalf("not orthogonal T.H=%g T.C=%g H.C=%g", dotTH, dotTC, dotHC)
	}
	tn, te, td := TangentNEDFromIncAzi(inc, azi)
	lenT := norm3(f.Tn, f.Te, f.Td)
	lenH := norm3(f.Hn, f.He, f.Hd)
	lenC := norm3(f.Cn, f.Ce, f.Cd)
	if !approxEq(lenT, 1, 1e-9) || !approxEq(lenH, 1, 1e-9) || !approxEq(lenC, 1, 1e-9) {
		t.Fatalf("non-unit lengths T=%g H=%g C=%g", lenT, lenH, lenC)
	}
	if !approxEq(f.Tn, tn, eps) || !approxEq(f.Te, te, eps) || !approxEq(f.Td, td, eps) {
		t.Fatalf("tangent mismatch")
	}
}

func TestProjectionFrameStraightHoleUsesFallback(t *testing.T) {
	f, ok := BuildProjectionFrame(0, DegToRad(90))
	if !ok {
		t.Fatal("expected valid frame at vertical")
	}
	if !f.UsedFallback {
		t.Fatal("expected fallback blending at near-vertical")
	}
}

func TestToolfaceDirectionPureBuildAlongHighSide(t *testing.T) {
	inc := DegToRad(40.0)
	azi := DegToRad(0.0)
	f, ok := BuildProjectionFrame(inc, azi)
	if !ok {
		t.Fatal("expected valid frame")
	}
	dn, de, dd := ToolfaceDirectionFromFrame(f, 0)
	// D should align with high-side H
	if !approxEq(dn, f.Hn, 1e-9) || !approxEq(de, f.He, 1e-9) || !approxEq(dd, f.Hd, 1e-9) {
		t.Fatalf("TF=0 should equal H, got D=(%g,%g,%g) H=(%g,%g,%g)", dn, de, dd, f.Hn, f.He, f.Hd)
	}
}
