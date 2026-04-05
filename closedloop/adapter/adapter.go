// Package adapter provides a thin wrapper around the gosurveys survey engine
// so that the closed-loop replay and scoring subsystem can call projection
// functions without modifying the core math.
package adapter

import (
	"math"

	"github.com/kevynwatkins/gosurveys/closedloop/types"
	"github.com/kevynwatkins/gosurveys/survey"
)

// ProjectionAdapter wraps the gosurveys survey engine for use in closed-loop replay.
// It calls the existing math without modification.
type ProjectionAdapter struct{}

// ProjectTangent projects a position along the tangent direction from a survey station.
func (a *ProjectionAdapter) ProjectTangent(baseMD, baseIncDeg, baseAziDeg, baseTVD, baseNS, baseEW, advanceM float64) types.ProjectionSnapshot {
	incRad := survey.DegToRad(baseIncDeg)
	aziRad := survey.DegToRad(baseAziDeg)

	dTvd := advanceM * math.Cos(incRad)
	dNs := advanceM * math.Sin(incRad) * math.Cos(aziRad)
	dEw := advanceM * math.Sin(incRad) * math.Sin(aziRad)

	return types.ProjectionSnapshot{
		FromMD:          baseMD,
		ProjectedMD:     baseMD + advanceM,
		ProjectedTVD:    baseTVD + dTvd,
		ProjectedNS:     baseNS + dNs,
		ProjectedEW:     baseEW + dEw,
		ProjectedIncDeg: baseIncDeg,
		ProjectedAziDeg: baseAziDeg,
		MethodUsed:      "tangent",
	}
}

// ProjectDeadReckoning runs the existing dead reckoning engine for a single step.
func (a *ProjectionAdapter) ProjectDeadReckoning(prev survey.DeadReckonState, input survey.DeadReckonInput) (survey.DeadReckonState, types.ProjectionSnapshot) {
	next := survey.ProjectDeadReckoning(prev, input)
	snap := types.ProjectionSnapshot{
		FromMD:          prev.MD,
		ProjectedMD:     next.MD,
		ProjectedTVD:    next.TVD,
		ProjectedNS:     next.NS,
		ProjectedEW:     next.EW,
		ProjectedIncDeg: survey.RadToDeg(next.Inc),
		ProjectedAziDeg: survey.RadToDeg(next.Azi),
		MethodUsed:      "dead_reckoning",
	}
	return next, snap
}

// RecalcChain wraps survey.RecalcChain for computing ground truth positions.
func (a *ProjectionAdapter) RecalcChain(anchor *survey.Station, stations []*survey.Station, vsa float64) {
	survey.RecalcChain(anchor, stations, vsa, nil, nil, nil, false)
}

// MinCurv wraps survey.MinimumCurvature.
func (a *ProjectionAdapter) MinCurv(md1, inc1, azi1, md2, inc2, azi2 float64) survey.McSegment {
	return survey.MinimumCurvature(md1, inc1, azi1, md2, inc2, azi2)
}

// ApplyOverlay modifies a projection snapshot with additive correction from an overlay config.
// This is the extension point for optimization — it sits outside the core engine.
func (a *ProjectionAdapter) ApplyOverlay(snap types.ProjectionSnapshot, overlay types.OverlayConfig) types.ProjectionSnapshot {
	if overlay.Parameters == nil {
		return snap
	}

	if g, ok := overlay.Parameters["tvd_correction_gain"]; ok {
		snap.ProjectedTVD += g * snap.ProjectedTVD
	}
	if g, ok := overlay.Parameters["ns_correction_gain"]; ok {
		snap.ProjectedNS += g * snap.ProjectedNS
	}
	if g, ok := overlay.Parameters["ew_correction_gain"]; ok {
		snap.ProjectedEW += g * snap.ProjectedEW
	}
	if g, ok := overlay.Parameters["inc_correction_gain"]; ok {
		snap.ProjectedIncDeg += g * snap.ProjectedIncDeg
	}
	if g, ok := overlay.Parameters["azi_correction_gain"]; ok {
		snap.ProjectedAziDeg += g * snap.ProjectedAziDeg
	}

	return snap
}
