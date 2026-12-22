package rpcsrv

import (
	"math"

	"github.com/kevynwatkins/gosurveys/ingest"
	"github.com/kevynwatkins/gosurveys/survey"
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
	DNS, DEW     float64
	SurveyTVD    float64
	PlanTVD      float64
	VSA          float64
	LegacyPlanVD bool
}

// PlanMissReply carries miss scalars.
type PlanMissReply struct {
	HD, VD, Distance, Direction float64
}

// PlanMiss computes HD/VD miss in a vertical section.
func (s *Service) PlanMiss(args *PlanMissArgs, reply *PlanMissReply) error {
	pm := survey.PlanMissVerticalSection(args.DNS, args.DEW, args.SurveyTVD, args.PlanTVD, args.VSA, args.LegacyPlanVD)
	reply.HD = pm.HD
	reply.VD = pm.VD
	reply.Distance = pm.Distance
	reply.Direction = pm.Direction
	return nil
}

// DoglegToolfaceArgs has prev/next attitudes in radians.
type DoglegToolfaceArgs struct {
	PrevInc, PrevAzi  float64
	NextInc, NextAzi  float64
	UseLegacyToolface bool
}

// DoglegToolfaceReply returns toolface radians [0,2pi).
type DoglegToolfaceReply struct {
	ToolfaceRad float64
}

// DoglegToolface returns dogleg toolface (industry upper-station form unless UseLegacyToolface).
func (s *Service) DoglegToolface(args *DoglegToolfaceArgs, reply *DoglegToolfaceReply) error {
	if args.UseLegacyToolface {
		reply.ToolfaceRad = survey.DoglegToolfaceLegacy(args.PrevInc, args.PrevAzi, args.NextInc, args.NextAzi)
	} else {
		reply.ToolfaceRad = survey.DoglegToolfaceRad(args.PrevInc, args.PrevAzi, args.NextInc, args.NextAzi)
	}
	return nil
}

// MWDArgs carries vector components (same units as the legacy pipeline after scaling).
type MWDArgs struct {
	Gx, Gy, Gz float64
	Bx, By, Bz float64
	// Optional axial correction reference
	Btotal, DipAngle float64
	Decl, Gridconv   float64
	Lat, Lon         float64
	ApplyAxial       bool
	Gate             SucopGateSettings
}

// MWDReply has solved angles in radians.
type MWDReply struct {
	Toolface, Inc, AziRaw, AziCorrected float64
	BzCorr                              float64
	BzCorrApplied                       bool
	Gate                                SucopGateDiagnostics
}

type SucopGateSettings struct {
	Mode string `json:"mode"`

	EnableObservability  float64 `json:"enableObservability"`
	DisableObservability float64 `json:"disableObservability"`

	UseMinPredictedAxialField bool    `json:"useMinPredictedAxialField"`
	MinPredictedAxialField    float64 `json:"minPredictedAxialField"`

	UseMaxTotalFieldError bool    `json:"useMaxTotalFieldError"`
	MaxTotalFieldError    float64 `json:"maxTotalFieldError"`

	UseMaxAxialFieldError bool    `json:"useMaxAxialFieldError"`
	MaxAxialFieldError    float64 `json:"maxAxialFieldError"`

	HasPreviousState bool   `json:"hasPreviousState"`
	PreviousState    string `json:"previousState"`
}

type SucopGateVector struct {
	North float64 `json:"north"`
	East  float64 `json:"east"`
	Down  float64 `json:"down"`
}

type SucopGateDiagnostics struct {
	Mode           string  `json:"mode"`
	AllowSucop     bool    `json:"allowSucop"`
	NextState      string  `json:"nextState"`
	Observability  float64 `json:"observability"`
	PredictedAxial float64 `json:"predictedAxial"`

	HasTotalFieldError bool    `json:"hasTotalFieldError"`
	TotalFieldError    float64 `json:"totalFieldError"`

	HasAxialFieldError bool    `json:"hasAxialFieldError"`
	AxialFieldError    float64 `json:"axialFieldError"`

	Reasons []string `json:"reasons"`

	DotProduct float64         `json:"dotProduct"`
	ToolAxis   SucopGateVector `json:"toolAxis"`
	FieldUnit  SucopGateVector `json:"fieldUnit"`

	DisagreesLegacy bool `json:"disagreesLegacy"`
}

func parseGateMode(v string) survey.SucopGateMode {
	switch survey.SucopGateMode(v) {
	case survey.SucopGateModeLegacyOnly, survey.SucopGateModeAdvisory, survey.SucopGateModeAuthority:
		return survey.SucopGateMode(v)
	default:
		return survey.SucopGateModeLegacyOnly
	}
}

func parseGateState(v string) survey.SucopGateState {
	switch survey.SucopGateState(v) {
	case survey.SucopGateStateEnabled:
		return survey.SucopGateStateEnabled
	default:
		return survey.SucopGateStateDisabled
	}
}

func makeGateThresholds(in SucopGateSettings) survey.SucopGateThresholds {
	return survey.SucopGateThresholds{
		EnableObservability:       in.EnableObservability,
		DisableObservability:      in.DisableObservability,
		UseMinPredictedAxialField: in.UseMinPredictedAxialField,
		MinPredictedAxialField:    in.MinPredictedAxialField,
		UseMaxTotalFieldError:     in.UseMaxTotalFieldError,
		MaxTotalFieldError:        in.MaxTotalFieldError,
		UseMaxAxialFieldError:     in.UseMaxAxialFieldError,
		MaxAxialFieldError:        in.MaxAxialFieldError,
	}
}

func asGateDiagnostics(result survey.SucopGateResult, mode survey.SucopGateMode) SucopGateDiagnostics {
	out := SucopGateDiagnostics{
		Mode:               string(mode),
		AllowSucop:         result.AllowSucop,
		NextState:          string(result.NextState),
		Observability:      result.Observability,
		PredictedAxial:     result.PredictedAxialField,
		Reasons:            make([]string, 0, len(result.Reasons)),
		DotProduct:         result.Debug.DotProduct,
		DisagreesLegacy:    false,
		ToolAxis:           SucopGateVector{North: result.Debug.ToolAxis.North, East: result.Debug.ToolAxis.East, Down: result.Debug.ToolAxis.Down},
		FieldUnit:          SucopGateVector{North: result.Debug.MagneticFieldUnit.North, East: result.Debug.MagneticFieldUnit.East, Down: result.Debug.MagneticFieldUnit.Down},
		HasTotalFieldError: result.TotalFieldError != nil,
		HasAxialFieldError: result.AxialFieldError != nil,
	}
	if result.TotalFieldError != nil {
		out.TotalFieldError = *result.TotalFieldError
	}
	if result.AxialFieldError != nil {
		out.AxialFieldError = *result.AxialFieldError
	}
	for _, reason := range result.Reasons {
		out.Reasons = append(out.Reasons, string(reason))
	}
	return out
}

// MWDStation computes gravity toolface, inclination, raw/corrected azimuth with optional axial Bz.
func (s *Service) MWDStation(args *MWDArgs, reply *MWDReply) error {
	tlf := survey.GravityToolfaceRad(args.Gx, args.Gy)
	inc := survey.InclinationFromGravityRad(args.Gx, args.Gy, args.Gz, tlf)
	dAzi := survey.DeltaAziRad(args.Decl, args.Gridconv, args.Lat, args.Lon)
	aziRawMag := survey.MagneticAzimuthRawRad(args.Bx, args.By, args.Bz, tlf, inc)
	aziRawReported := survey.ReportedAzimuthRad(aziRawMag, dAzi)

	totalFieldMeasured := math.Hypot(args.Bx, math.Hypot(args.By, args.Bz))
	axialFieldMeasured := args.Bz
	previousState := survey.SucopGateStateDisabled
	if args.Gate.HasPreviousState {
		previousState = parseGateState(args.Gate.PreviousState)
	}
	gateResult := survey.EvaluateSucopGate(
		survey.SucopGateInput{
			InclinationRad:     inc,
			AzimuthRad:         aziRawReported,
			DipAngleRad:        args.DipAngle,
			DeclinationRad:     dAzi,
			TotalFieldExpected: args.Btotal,
			TotalFieldMeasured: &totalFieldMeasured,
			AxialFieldMeasured: &axialFieldMeasured,
		},
		previousState,
		makeGateThresholds(args.Gate),
	)
	mode := parseGateMode(args.Gate.Mode)
	legacyAllow := args.ApplyAxial
	formulaAllow := args.ApplyAxial && gateResult.AllowSucop

	bz := args.Bz
	applyAxial := false
	switch mode {
	case survey.SucopGateModeLegacyOnly, survey.SucopGateModeAdvisory:
		applyAxial = legacyAllow
	case survey.SucopGateModeAuthority:
		applyAxial = formulaAllow
	default:
		applyAxial = formulaAllow
	}
	if applyAxial {
		bz = survey.AxialBzCorrection(args.Gx, args.Gy, args.Gz, args.Bx, args.By, args.Bz, args.Btotal, args.DipAngle)
		reply.BzCorr = bz
		reply.BzCorrApplied = true
	}
	aziCor := survey.MagneticAzimuthRawRad(args.Bx, args.By, bz, tlf, inc)
	reply.Toolface = tlf
	reply.Inc = inc
	reply.AziRaw = aziRawReported
	reply.AziCorrected = survey.ReportedAzimuthRad(aziCor, dAzi)

	reply.Gate = asGateDiagnostics(gateResult, mode)
	if mode == survey.SucopGateModeAdvisory && legacyAllow != formulaAllow {
		reply.Gate.DisagreesLegacy = true
		reply.Gate.Reasons = append(reply.Gate.Reasons, string(survey.SucopGateReasonLegacyFormulaDisagreement))
	}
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

// NormalizeBatchArgs is the causal cleaning batch (ingest package).
type NormalizeBatchArgs struct {
	Frames     []ingest.Frame     `json:"frames"`
	Config     ingest.Config      `json:"config"`
	Checkpoint *ingest.Checkpoint `json:"checkpoint,omitempty"`
}

// NormalizeBatchReply returns cleaned frames, rejects, and next checkpoint.
type NormalizeBatchReply struct {
	Frames     []ingest.NormalizedFrame `json:"frames"`
	Rejects    []ingest.Rejection       `json:"rejects"`
	Checkpoint ingest.Checkpoint        `json:"checkpoint"`
}

// NormalizeBatch runs hybrid-LKG causal cleaning.
func (s *Service) NormalizeBatch(args *NormalizeBatchArgs, reply *NormalizeBatchReply) error {
	res := ingest.NormalizeBatch(args.Frames, args.Config, args.Checkpoint)
	reply.Frames = res.Frames
	reply.Rejects = res.Rejects
	reply.Checkpoint = res.Checkpoint
	return nil
}
