package rpcsrv

import "github.com/kevynwatkins/gosurveys/survey"

// ProjectAheadArgs is one frozen projection evaluation.
type ProjectAheadArgs struct {
	Context survey.ProjectionContext `json:"context"`
}

// ProjectAheadReply is primary + alternates + derived.
type ProjectAheadReply struct {
	Output survey.ProjectionEngineOutput `json:"output"`
}

// ProjectAhead runs DeriveRealtimeSignals (if needed) and the multi-method engine.
func (s *Service) ProjectAhead(args *ProjectAheadArgs, reply *ProjectAheadReply) error {
	reply.Output = survey.RunProjectionEngine(args.Context)
	return nil
}

// ProjectAheadBatchArgs evaluates many contexts (causal windows) in one call.
type ProjectAheadBatchArgs struct {
	Items []survey.ProjectionContext `json:"items"`
}

// ProjectAheadBatchReply returns one engine output per item.
type ProjectAheadBatchReply struct {
	Outputs []survey.ProjectionEngineOutput `json:"outputs"`
}

// ProjectAheadBatch runs RunProjectionEngine for each item in order.
func (s *Service) ProjectAheadBatch(args *ProjectAheadBatchArgs, reply *ProjectAheadBatchReply) error {
	reply.Outputs = make([]survey.ProjectionEngineOutput, len(args.Items))
	for i := range args.Items {
		reply.Outputs[i] = survey.RunProjectionEngine(args.Items[i])
	}
	return nil
}
