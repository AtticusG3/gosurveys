package survey

import "math"

// ProjectionFrame holds orthonormal toolface basis at a borehole attitude (North-East-Down, TVD down).
// T is unit tangent; H is high-side in the normal plane; C = T x H (cross-side).
type ProjectionFrame struct {
	Tn, Te, Td float64
	Hn, He, Hd float64
	Cn, Ce, Cd float64
	// BlendWeight is w in [0,1] from risk-controls: 1 = full gravity high-side, 0 = fallback frame.
	BlendWeight float64
	UsedFallback bool
}

const projectionVertEpsSinI = 0.03489949670250097 // sin(2 deg)

func norm3(x, y, z float64) float64 {
	return math.Hypot(math.Hypot(x, y), z)
}

func normalize3(x, y, z float64) (float64, float64, float64) {
	n := norm3(x, y, z)
	if n < 1e-15 {
		return 0, 0, 0
	}
	return x / n, y / n, z / n
}

// TangentNEDFromIncAzi returns unit tangent (North, East, Down) from inclination and azimuth (radians).
// Matches MinimumCurvature: Down = cos(I), North = sin(I)cos(A), East = sin(I)sin(A).
func TangentNEDFromIncAzi(incRad, aziRad float64) (tn, te, td float64) {
	si := math.Sin(incRad)
	tn = si * math.Cos(aziRad)
	te = si * math.Sin(aziRad)
	td = math.Cos(incRad)
	return tn, te, td
}

// HighSideGravity projects vertical-down onto the normal plane of T; degenerate near vertical.
func highSideGravity(tn, te, td float64) (hn, he, hd float64) {
	// V_down = (0,0,1) in NED.
	gn, ge, gd := -tn*td, -te*td, 1-td*td
	return normalize3(gn, ge, gd)
}

// HighSideFallback uses C = normalize(T x North), H = normalize(C x T) with North = (1,0,0) in NED.
func highSideFallback(tn, te, td float64) (hn, he, hd float64) {
	// T x North with North = (1,0,0) => (0, td, -te)
	cx, cy, cz := 0.0, td, -te
	n1 := norm3(cx, cy, cz)
	if n1 < 1e-15 {
		return 0, 0, 0
	}
	cx, cy, cz = cx/n1, cy/n1, cz/n1
	// H = C x T
	hx := cy*td - cz*te
	hy := cz*tn - cx*td
	hz := cx*te - cy*tn
	return normalize3(hx, hy, hz)
}

// BuildProjectionFrame constructs T, blended H, and C = T x H. Returns ok=false if frame is invalid.
func BuildProjectionFrame(incRad, aziRad float64) (f ProjectionFrame, ok bool) {
	tn, te, td := TangentNEDFromIncAzi(incRad, aziRad)
	si := math.Sin(incRad)
	w := 1.0
	if projectionVertEpsSinI > 0 {
		w = si / projectionVertEpsSinI
		if w < 0 {
			w = 0
		}
		if w > 1 {
			w = 1
		}
	}
	hgN, hgE, hgD := highSideGravity(tn, te, td)
	hgLen := norm3(hgN, hgE, hgD)
	usedFb := false
	var hn, he, hd float64
	if hgLen < 1e-15 {
		usedFb = true
		hn, he, hd = highSideFallback(tn, te, td)
	} else {
		hfN, hfE, hfD := highSideFallback(tn, te, td)
		hfLen := norm3(hfN, hfE, hfD)
		if hfLen < 1e-15 {
			hn, he, hd = hgN, hgE, hgD
		} else {
			bn := w*hgN + (1-w)*hfN
			be := w*hgE + (1-w)*hfE
			bd := w*hgD + (1-w)*hfD
			hn, he, hd = normalize3(bn, be, bd)
			if w < 1 {
				usedFb = true
			}
		}
	}
	// C = T x H (locked order per risk-controls).
	cn := te*hd - td*he
	ce := td*hn - tn*hd
	cd := tn*he - te*hn
	cn, ce, cd = normalize3(cn, ce, cd)
	cLen := norm3(cn, ce, cd)
	if cLen < 1e-15 {
		return ProjectionFrame{}, false
	}
	f = ProjectionFrame{
		Tn: tn, Te: te, Td: td,
		Hn: hn, He: he, Hd: hd,
		Cn: cn, Ce: ce, Cd: cd,
		BlendWeight:  w,
		UsedFallback: usedFb,
	}
	return f, true
}

// ToolfaceDirectionFromFrame returns D = cos(tf) H + sin(tf) C with tf radians (high side = 0).
func ToolfaceDirectionFromFrame(f ProjectionFrame, toolfaceRad float64) (dn, de, dd float64) {
	c := math.Cos(toolfaceRad)
	s := math.Sin(toolfaceRad)
	dn = c*f.Hn + s*f.Cn
	de = c*f.He + s*f.Ce
	dd = c*f.Hd + s*f.Cd
	dn, de, dd = normalize3(dn, de, dd)
	return dn, de, dd
}

// Dot3 is a convenience dot product.
func Dot3(ax, ay, az, bx, by, bz float64) float64 {
	return ax*bx + ay*by + az*bz
}
