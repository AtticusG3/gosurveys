package survey

import "math"

// PlanMissFromDeltas computes horizontal/vertical miss in a vertical section of azimuth vsa (radians).
// dns := surveyNS - planNS, dew := surveyEW - planEW at common MD.
//
// LegacySuslikVD replicates the decompiled sign: VD = planTVD - surveyTVD.
// When false, VD follows the common directional convention: VD = surveyTVD - planTVD
// (positive when the actual hole is deeper than the plan at that MD).
type PlanMiss struct {
	HD        float64 // crossline miss in VS plane (same combination as HOffset delta)
	VD        float64 // vertical separation (sign per options below)
	Distance  float64 // sqrt(HD^2 + VD^2)
	Direction float64 // atan2(HD, VD), radians
}

// PlanMissVerticalSection computes HD/VD miss given pre-formed deltas and TVD values.
func PlanMissVerticalSection(dns, dew, surveyTVD, planTVD, vsa float64, legacySuslikVD bool) PlanMiss {
	var pm PlanMiss
	pm.HD = math.Cos(vsa)*dew - math.Sin(vsa)*dns
	if legacySuslikVD {
		pm.VD = planTVD - surveyTVD
	} else {
		pm.VD = surveyTVD - planTVD
	}
	pm.Distance = math.Hypot(pm.HD, pm.VD)
	pm.Direction = math.Atan2(pm.HD, pm.VD)
	return pm
}
