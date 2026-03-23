package rpcsrv

import (
	"github.com/cyberloop/suslik/gorpc/survey"
)

// Service exposes survey calculations over net/rpc (register with rpc.RegisterName).
type Service struct{}

// MinimumCurvatureArgs holds endpoints in radians.
type MinimumCurvatureArgs struct {
	MD1, Inc1, Azi1 float64
	MD2, Inc2, Azi2 float64
}

// MinimumCurvatureReply returns segment scalars.
type MinimumCurvatureReply struct {
	survey.McSegment
}

// MinimumCurvature implements standard minimum curvature between two stations.
func (s *Service) MinimumCurvature(args *MinimumCurvatureArgs, reply *MinimumCurvatureReply) error {
	reply.McSegment = survey.MinimumCurvature(args.MD1, args.Inc1, args.Azi1, args.MD2, args.Inc2, args.Azi2)
	return nil
}

// PlanMissArgs uses NS/EW/TVD deltas at common MD.
type PlanMissArgs struct {
	DNS, DEW       float64
	SurveyTVD      float64
	PlanTVD        float64
	VSA            float64
	LegacySuslikVD bool
}

// PlanMissReply carries miss scalars.
type PlanMissReply struct {
	HD, VD, Distance, Direction float64
}

// PlanMiss computes HD/VD miss in a vertical section.
func (s *Service) PlanMiss(args *PlanMissArgs, reply *PlanMissReply) error {
	pm := survey.PlanMissVerticalSection(args.DNS, args.DEW, args.SurveyTVD, args.PlanTVD, args.VSA, args.LegacySuslikVD)
	reply.HD = pm.HD
	reply.VD = pm.VD
	reply.Distance = pm.Distance
	reply.Direction = pm.Direction
	return nil
}

// DoglegToolfaceArgs has prev/next attitudes in radians.
type DoglegToolfaceArgs struct {
	PrevInc, PrevAzi float64
	NextInc, NextAzi float64
	UseLegacySuslik  bool
}

// DoglegToolfaceReply returns toolface radians [0,2pi).
type DoglegToolfaceReply struct {
	ToolfaceRad float64
}

// DoglegToolface returns dogleg toolface (industry upper-station form unless UseLegacySuslik).
func (s *Service) DoglegToolface(args *DoglegToolfaceArgs, reply *DoglegToolfaceReply) error {
	if args.UseLegacySuslik {
		reply.ToolfaceRad = survey.DoglegToolfaceLegacySuslik(args.PrevInc, args.PrevAzi, args.NextInc, args.NextAzi)
	} else {
		reply.ToolfaceRad = survey.DoglegToolfaceRad(args.PrevInc, args.PrevAzi, args.NextInc, args.NextAzi)
	}
	return nil
}

// MWDArgs carries vector components (same units as Suslik after scaling).
type MWDArgs struct {
	Gx, Gy, Gz float64
	Bx, By, Bz float64
	// Optional axial correction reference
	Btotal, DipAngle float64
	Decl, Gridconv   float64
	Lat, Lon         float64
	ApplyAxial       bool
}

// MWDReply has solved angles in radians.
type MWDReply struct {
	Toolface, Inc, AziRaw, AziCorrected float64
	BzCorr                              float64
}

// MWDStation computes gravity toolface, inclination, raw/corrected azimuth with optional axial Bz.
func (s *Service) MWDStation(args *MWDArgs, reply *MWDReply) error {
	tlf := survey.GravityToolfaceRad(args.Gx, args.Gy)
	inc := survey.InclinationFromGravityRad(args.Gx, args.Gy, args.Gz, tlf)
	bz := args.Bz
	if args.ApplyAxial {
		bz = survey.AxialBzCorrection(args.Gx, args.Gy, args.Gz, args.Bx, args.By, args.Bz, args.Btotal, args.DipAngle)
		reply.BzCorr = bz
	}
	dAzi := survey.DeltaAziRad(args.Decl, args.Gridconv, args.Lat, args.Lon)
	aziRaw := survey.MagneticAzimuthRawRad(args.Bx, args.By, args.Bz, tlf, inc)
	aziCor := survey.MagneticAzimuthRawRad(args.Bx, args.By, bz, tlf, inc)
	reply.Toolface = tlf
	reply.Inc = inc
	reply.AziRaw = survey.ReportedAzimuthRad(aziRaw, dAzi)
	reply.AziCorrected = survey.ReportedAzimuthRad(aziCor, dAzi)
	return nil
}

// RecalcChainArgs is a batch chain update.
type RecalcChainArgs struct {
	Anchor          survey.Station
	AnchorNil       bool
	Stations        []survey.Station
	VSA             float64
	PlanNS          []float64
	PlanEW          []float64
	PlanTVD         []float64
	UseLegacyPlanVD bool
}

// RecalcChainReply returns updated stations (same slice length).
type RecalcChainReply struct {
	Stations []survey.Station
}

// RecalcChain runs minimum-curvature chaining.
func (s *Service) RecalcChain(args *RecalcChainArgs, reply *RecalcChainReply) error {
	stations := make([]survey.Station, len(args.Stations))
	copy(stations, args.Stations)
	ptrs := make([]*survey.Station, len(stations))
	for i := range stations {
		ptrs[i] = &stations[i]
	}
	var anchor *survey.Station
	if !args.AnchorNil {
		anchor = &args.Anchor
	}
	survey.RecalcChain(anchor, ptrs, args.VSA, args.PlanNS, args.PlanEW, args.PlanTVD, args.UseLegacyPlanVD)
	reply.Stations = stations
	return nil
}

// DeadReckonStepArgs is one dead-reckoning slice.
type DeadReckonStepArgs struct {
	Prev  survey.DeadReckonState
	Input survey.DeadReckonInput
}

// DeadReckonStepReply is the updated state.
type DeadReckonStepReply struct {
	State survey.DeadReckonState
}

// DeadReckonStep runs ProjectDeadReckoning for a single interval.
func (s *Service) DeadReckonStep(args *DeadReckonStepArgs, reply *DeadReckonStepReply) error {
	reply.State = survey.ProjectDeadReckoning(args.Prev, args.Input)
	return nil
}

// DeadReckonSeriesArgs chains multiple slices.
type DeadReckonSeriesArgs struct {
	Start  survey.DeadReckonState
	Inputs []survey.DeadReckonInput
}

// DeadReckonSeriesReply returns each post-step state.
type DeadReckonSeriesReply struct {
	States []survey.DeadReckonState
}

// DeadReckonSeries runs ProjectDeadReckoningSeries.
func (s *Service) DeadReckonSeries(args *DeadReckonSeriesArgs, reply *DeadReckonSeriesReply) error {
	reply.States = survey.ProjectDeadReckoningSeries(args.Start, args.Inputs)
	return nil
}

// AggregateSlideTrendArgs holds parallel arrays from recent slide intervals.
type AggregateSlideTrendArgs struct {
	MDSteps []float64
	DLSDeg  []float64
	TFRad   []float64
}

// AggregateSlideTrendReply is a SegmentTrend snapshot.
type AggregateSlideTrendReply struct {
	Trend survey.SegmentTrend
}

// AggregateSlideTrend builds a slide prior for dead reckoning.
func (s *Service) AggregateSlideTrend(args *AggregateSlideTrendArgs, reply *AggregateSlideTrendReply) error {
	reply.Trend = survey.AggregateSlideTrend(args.MDSteps, args.DLSDeg, args.TFRad)
	return nil
}

// AggregateRotateTrendArgs holds parallel arrays from recent rotate intervals.
type AggregateRotateTrendArgs struct {
	MDSteps       []float64
	BuildDegPerCL []float64
	TurnDegPerCL  []float64
}

// AggregateRotateTrendReply is a SegmentTrend snapshot.
type AggregateRotateTrendReply struct {
	Trend survey.SegmentTrend
}

// AggregateRotateTrend builds a rotate prior (BR/TR) for dead reckoning.
func (s *Service) AggregateRotateTrend(args *AggregateRotateTrendArgs, reply *AggregateRotateTrendReply) error {
	reply.Trend = survey.AggregateRotateTrend(args.MDSteps, args.BuildDegPerCL, args.TurnDegPerCL)
	return nil
}
