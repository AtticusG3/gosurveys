package survey

import "math"

// Station holds one survey row for chain recomputation (angles radians unless noted).
type Station struct {
	MD float64

	Inc, Azi       float64
	IncCor, AziCor *float64

	TVD, NS, EW float64
	DLS         float64
	Toolface    float64
	AziClosure  float64
	VSec        float64
	THL         float64
	HOffset     float64

	MsVD, MsHD float64
	Distance   float64
	Direction  float64
}

func effectiveInc(s *Station) float64 {
	if s.IncCor != nil && !math.IsNaN(*s.IncCor) {
		return *s.IncCor
	}
	return s.Inc
}

func effectiveAzi(s *Station) float64 {
	if s.AziCor != nil && !math.IsNaN(*s.AziCor) {
		return *s.AziCor
	}
	return s.Azi
}

// RecalcChain applies minimum curvature from anchor through stations in order.
// vsa is vertical section azimuth (rad). planNS/planEW/planTVD are from plan at each station MD when known; nil slices skip plan miss.
// useLegacyPlanVD matches decompiled VD = planTVD - surveyTVD when true.
func RecalcChain(anchor *Station, stations []*Station, vsa float64, planNS, planEW, planTVD []float64, useLegacyPlanVD bool) {
	last := anchor
	if last == nil {
		z := Station{}
		last = &z
	}
	for i, next := range stations {
		pInc := effectiveInc(last)
		pAzi := effectiveAzi(last)
		cInc := effectiveInc(next)
		cAzi := effectiveAzi(next)

		mc := MinimumCurvature(last.MD, pInc, pAzi, next.MD, cInc, cAzi)
		next.TVD = last.TVD + mc.DTVD
		next.NS = last.NS + mc.DNS
		next.EW = last.EW + mc.DEW
		next.DLS = mc.DLSDegPer30m

		next.Toolface = DoglegToolfaceRad(pInc, pAzi, cInc, cAzi)
		next.AziClosure = ClosureAzimuthRad(next.NS, next.EW)

		dns := next.NS - last.NS
		dew := next.EW - last.EW

		if vsa != 0 {
			next.VSec = last.VSec + VSecIncrementRad(dns, dew, vsa)
			next.HOffset = HOffsetRad(next.NS, next.EW, vsa)
		} else {
			next.VSec = last.VSec
			next.HOffset = 0
		}

		next.THL = TotalHorizontalLength(last.THL, dns, dew)

		if planNS != nil && planEW != nil && planTVD != nil && i < len(planNS) && i < len(planEW) && i < len(planTVD) {
			pm := PlanMissVerticalSection(next.NS-planNS[i], next.EW-planEW[i], next.TVD, planTVD[i], vsa, useLegacyPlanVD)
			next.MsHD = pm.HD
			next.MsVD = pm.VD
			next.Distance = pm.Distance
			next.Direction = pm.Direction
		}

		last = next
	}
}
