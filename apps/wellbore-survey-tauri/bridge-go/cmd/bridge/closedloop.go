package main

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/kevynwatkins/gosurveys/closedloop/adapter"
	"github.com/kevynwatkins/gosurveys/closedloop/candidates"
	"github.com/kevynwatkins/gosurveys/closedloop/optimizer"
	"github.com/kevynwatkins/gosurveys/closedloop/promotion"
	"github.com/kevynwatkins/gosurveys/closedloop/replay"
	"github.com/kevynwatkins/gosurveys/closedloop/reports"
	"github.com/kevynwatkins/gosurveys/closedloop/residuals"
	"github.com/kevynwatkins/gosurveys/closedloop/scoring"
	"github.com/kevynwatkins/gosurveys/closedloop/truth"
	"github.com/kevynwatkins/gosurveys/closedloop/types"
)

// evalOptions configures optional post-processing for closed-loop evaluation (offline only).
type evalOptions struct {
	residualMode string  // "none" or "linear"
	residualGain float64 // (0,1] for linear mean residual; default 0.5
}

func evalOptsNone() evalOptions {
	return evalOptions{residualMode: "none", residualGain: 0.5}
}

func parseResidualMode(s string) string {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "linear":
		return "linear"
	default:
		return "none"
	}
}

func promotionRequiresGuard(st types.PromotionStatus) bool {
	return st == types.StatusApproved || st == types.StatusActive
}

type closedloopState struct {
	mu            sync.Mutex
	registry      *candidates.Registry
	adapter       *adapter.ProjectionAdapter
	datasets      map[string]types.DatasetManifest
	datasetWells  map[string][]types.WellRecord
	baselineScore *types.ScoreResult
	runs          map[string]types.OptimisationRun
}

func newClosedloopState() *closedloopState {
	return &closedloopState{
		registry:     candidates.NewRegistry(),
		adapter:      &adapter.ProjectionAdapter{},
		datasets:     make(map[string]types.DatasetManifest),
		datasetWells: make(map[string][]types.WellRecord),
		runs:         make(map[string]types.OptimisationRun),
	}
}

func registerClosedLoopHandlers(mux *http.ServeMux, state *closedloopState) {
	mux.HandleFunc("/api/closedloop/status", state.handleStatus)
	mux.HandleFunc("/api/closedloop/datasets", state.handleDatasets)
	mux.HandleFunc("/api/closedloop/datasets/synthetic", state.handleSyntheticDataset)
	mux.HandleFunc("/api/closedloop/replay", state.handleReplay)
	mux.HandleFunc("/api/closedloop/evaluate", state.handleEvaluate)
	mux.HandleFunc("/api/closedloop/optimize", state.handleOptimize)
	mux.HandleFunc("/api/closedloop/candidates", state.handleCandidates)
	mux.HandleFunc("/api/closedloop/candidates/", state.handleCandidateByID)
	mux.HandleFunc("/api/closedloop/compare", state.handleCompare)
}

// GET /api/closedloop/status
func (s *closedloopState) handleStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method_not_allowed"})
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	active, hasActive := s.registry.GetActive()
	var activeCandidate any
	if hasActive {
		activeCandidate = active
	}

	resp := map[string]any{
		"datasetCount":    len(s.datasets),
		"candidateCount":  s.registry.Count(),
		"activeCandidate": activeCandidate,
		"baselineScore":   s.baselineScore,
		"scoringVersion":  scoring.Version,
	}
	writeJSON(w, http.StatusOK, resp)
}

// POST /api/closedloop/datasets — register; GET — list
func (s *closedloopState) handleDatasets(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		s.listDatasets(w)
	case http.MethodPost:
		s.registerDataset(w, r)
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method_not_allowed"})
	}
}

func (s *closedloopState) listDatasets(w http.ResponseWriter) {
	s.mu.Lock()
	defer s.mu.Unlock()

	out := make([]types.DatasetManifest, 0, len(s.datasets))
	for _, m := range s.datasets {
		out = append(out, m)
	}
	writeJSON(w, http.StatusOK, out)
}

type registerDatasetRequest struct {
	Manifest types.DatasetManifest `json:"manifest"`
	Wells    []types.WellRecord    `json:"wells"`
}

func (s *closedloopState) registerDataset(w http.ResponseWriter, r *http.Request) {
	var req registerDatasetRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_json"})
		return
	}

	if req.Manifest.ID == "" {
		req.Manifest.ID = fmt.Sprintf("ds-%d", time.Now().UnixMilli())
	}
	req.Manifest.CreatedAt = time.Now().UTC()
	req.Manifest.WellCount = len(req.Wells)
	totalRows := 0
	for _, well := range req.Wells {
		totalRows += len(well.Rows)
	}
	req.Manifest.RowCount = totalRows

	s.mu.Lock()
	s.datasets[req.Manifest.ID] = req.Manifest
	s.datasetWells[req.Manifest.ID] = req.Wells
	s.mu.Unlock()

	writeJSON(w, http.StatusOK, map[string]any{
		"id":       req.Manifest.ID,
		"accepted": true,
	})
}

// POST /api/closedloop/replay
func (s *closedloopState) handleReplay(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method_not_allowed"})
		return
	}

	var req struct {
		DatasetID       string `json:"datasetId"`
		OverlayConfigID string `json:"overlayConfigId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_json"})
		return
	}

	s.mu.Lock()
	manifest, ok := s.datasets[req.DatasetID]
	if !ok {
		s.mu.Unlock()
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "dataset_not_found"})
		return
	}
	wells := s.datasetWells[req.DatasetID]
	s.mu.Unlock()

	harness := replay.NewHarness(replay.HarnessConfig{})
	result := harness.Run(manifest, wells)

	writeJSON(w, http.StatusOK, result)
}

// POST /api/closedloop/evaluate — replay + truth + scoring
func (s *closedloopState) handleEvaluate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method_not_allowed"})
		return
	}

	var req struct {
		DatasetID     string               `json:"datasetId"`
		OverlayConfig *types.OverlayConfig `json:"overlayConfig"`
		ResidualMode  string               `json:"residualMode"`
		ResidualGain  float64              `json:"residualGain"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_json"})
		return
	}

	s.mu.Lock()
	manifest, ok := s.datasets[req.DatasetID]
	if !ok {
		s.mu.Unlock()
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "dataset_not_found"})
		return
	}
	wells := s.datasetWells[req.DatasetID]
	s.mu.Unlock()

	opts := evalOptions{
		residualMode: parseResidualMode(req.ResidualMode),
		residualGain: req.ResidualGain,
	}
	score := runEvaluation(manifest, wells, req.OverlayConfig, opts)

	if req.OverlayConfig == nil && opts.residualMode == "none" {
		s.mu.Lock()
		s.baselineScore = &score
		s.mu.Unlock()
	}

	writeJSON(w, http.StatusOK, score)
}

func runEvaluation(manifest types.DatasetManifest, wells []types.WellRecord, overlay *types.OverlayConfig, opts evalOptions) types.ScoreResult {
	cfg := replay.HarnessConfig{}
	if overlay != nil {
		cfg.Overlay = overlay
	}
	harness := replay.NewHarness(cfg)
	replayResult := harness.Run(manifest, wells)

	resolverCfg := truth.DefaultResolverConfig()
	resolverCfg.MDToleranceM = 150
	resolver := truth.NewResolver(resolverCfg)
	var allMatches []types.TruthMatch
	for i, wr := range replayResult.WellResults {
		if i < len(wells) {
			matches := resolver.Resolve(wr.Snapshots, wells[i])
			allMatches = append(allMatches, matches...)
		}
	}

	configID := ""
	if overlay != nil {
		configID = overlay.ID
	}
	runID := fmt.Sprintf("eval-%d", time.Now().UnixNano())

	matches := allMatches
	if opts.residualMode == "linear" && len(allMatches) > 0 {
		gain := opts.residualGain
		if gain <= 0 || gain > 1 {
			gain = 0.5
		}
		m := residuals.NewLinearResidualModel("linear-"+runID, gain)
		if err := m.Train(allMatches); err == nil && m.Enabled() {
			if cm, err := residuals.CorrectedMatches(allMatches, m); err == nil {
				matches = cm
				if configID != "" {
					configID = configID + "|residual=linear"
				} else {
					configID = "residual=linear"
				}
			}
		}
	}

	return scoring.Score(matches, manifest.ID, configID, runID, scoring.DefaultConfig())
}

// POST /api/closedloop/optimize
func (s *closedloopState) handleOptimize(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method_not_allowed"})
		return
	}

	var req struct {
		DatasetID     string `json:"datasetId"`
		Strategy      string `json:"strategy"`
		MaxIterations int    `json:"maxIterations"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_json"})
		return
	}
	if req.MaxIterations <= 0 {
		req.MaxIterations = 50
	}

	s.mu.Lock()
	manifest, ok := s.datasets[req.DatasetID]
	if !ok {
		s.mu.Unlock()
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "dataset_not_found"})
		return
	}
	wells := s.datasetWells[req.DatasetID]
	s.mu.Unlock()

	s.mu.Lock()
	basePtr := s.baselineScore
	s.mu.Unlock()
	if basePtr == nil {
		baseScore := runEvaluation(manifest, wells, nil, evalOptsNone())
		basePtr = &baseScore
		s.mu.Lock()
		s.baselineScore = basePtr
		s.mu.Unlock()
	}

	evalFn := func(overlay types.OverlayConfig) (types.ScoreResult, error) {
		return runEvaluation(manifest, wells, &overlay, evalOptsNone()), nil
	}

	var strat optimizer.Strategy
	switch req.Strategy {
	case "random":
		strat = &optimizer.RandomSearch{Seed: time.Now().UnixNano()}
	default:
		strat = &optimizer.GridSearch{Seed: time.Now().UnixNano()}
	}

	bounds := types.DefaultParameterBounds()
	results, err := strat.Run(bounds, evalFn, req.MaxIterations)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	runID := fmt.Sprintf("run-%d", time.Now().UnixNano())
	now := time.Now().UTC()

	run := types.OptimisationRun{
		ID:          runID,
		DatasetID:   req.DatasetID,
		Strategy:    req.Strategy,
		Status:      "completed",
		Iterations:  len(results),
		StartedAt:   now,
		CompletedAt: &now,
	}

	var bestCandidate *types.CandidateRecord
	if len(results) > 0 {
		best := results[0]
		for _, r := range results[1:] {
			if r.Score.OverallScore > best.Score.OverallScore {
				best = r
			}
		}

		cr := types.CandidateRecord{
			ID:             fmt.Sprintf("cand-%d", time.Now().UnixNano()),
			DatasetID:      req.DatasetID,
			ScoringVersion: scoring.Version,
			OverlayConfig:  best.Config,
			Score:          best.Score,
			BaselineScore:  basePtr,
			RuntimeMs:      time.Since(now).Milliseconds(),
			Status:         types.StatusEvaluated,
			CreatedAt:      time.Now().UTC(),
		}
		_ = s.registry.Register(cr)
		bestCandidate = &cr

		run.BestScore = best.Score.OverallScore
		run.Candidates = []string{cr.ID}
	}

	s.mu.Lock()
	s.runs[runID] = run
	s.mu.Unlock()

	writeJSON(w, http.StatusOK, map[string]any{
		"runId":         runID,
		"status":        "completed",
		"bestCandidate": bestCandidate,
	})
}

// GET /api/closedloop/candidates — list all
func (s *closedloopState) handleCandidates(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method_not_allowed"})
		return
	}
	writeJSON(w, http.StatusOK, s.registry.List())
}

// GET /api/closedloop/candidates/{id}
// POST /api/closedloop/candidates/{id}/promote
func (s *closedloopState) handleCandidateByID(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/api/closedloop/candidates/")

	if strings.HasSuffix(path, "/promote") {
		id := strings.TrimSuffix(path, "/promote")
		s.handlePromote(w, r, id)
		return
	}

	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method_not_allowed"})
		return
	}
	id := path
	c, ok := s.registry.Get(id)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "candidate_not_found"})
		return
	}
	writeJSON(w, http.StatusOK, c)
}

func (s *closedloopState) handlePromote(w http.ResponseWriter, r *http.Request, id string) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method_not_allowed"})
		return
	}
	var req struct {
		Status            string `json:"status"`
		EnforceGuardrails *bool  `json:"enforceGuardrails"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_json"})
		return
	}

	c, ok := s.registry.Get(id)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "candidate_not_found"})
		return
	}

	newStatus := types.PromotionStatus(req.Status)
	decision := promotion.EvaluateForPromotion(c)
	enforceGuardrails := true
	if req.EnforceGuardrails != nil {
		enforceGuardrails = *req.EnforceGuardrails
	}

	if enforceGuardrails && promotionRequiresGuard(newStatus) && !decision.Allowed {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]any{
			"ok":       false,
			"decision": decision,
			"error":    "promotion_guard_failed",
		})
		return
	}

	if err := s.registry.UpdateStatus(id, newStatus); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":       true,
		"decision": decision,
	})
}

// POST /api/closedloop/compare
func (s *closedloopState) handleCompare(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method_not_allowed"})
		return
	}
	var req struct {
		CandidateID string `json:"candidateId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_json"})
		return
	}

	c, ok := s.registry.Get(req.CandidateID)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "candidate_not_found"})
		return
	}

	s.mu.Lock()
	baseline := s.baselineScore
	s.mu.Unlock()

	if baseline == nil {
		manifest, ok2 := s.datasets[c.DatasetID]
		if !ok2 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "no_baseline_available"})
			return
		}
		wells := s.datasetWells[c.DatasetID]
		baseScore := runEvaluation(manifest, wells, nil, evalOptsNone())
		baseline = &baseScore
		s.mu.Lock()
		s.baselineScore = baseline
		s.mu.Unlock()
	}

	report := reports.GenerateComparison(*baseline, c.Score, req.CandidateID)
	writeJSON(w, http.StatusOK, report)
}

// POST /api/closedloop/datasets/synthetic
func (s *closedloopState) handleSyntheticDataset(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method_not_allowed"})
		return
	}

	now := time.Now().UTC()
	dsID := fmt.Sprintf("synthetic-%d", now.UnixMilli())

	rows := make([]types.WellRow, 0, 30)
	baseTime := now.Add(-24 * time.Hour).UnixMilli()

	// Interleave survey stations and drilling-ahead rows so the truth
	// resolver can match projections to later surveys. Pattern: for each
	// depth interval, emit a drilling row then a survey at the next station.
	stepIdx := 0
	for depth := 100.0; depth <= 2000.0; depth += 100 {
		incDeg := (depth / 100.0) * 1.5
		if incDeg > 30 {
			incDeg = 30
		}
		aziDeg := 45.0

		incRad := incDeg * math.Pi / 180.0
		aziRad := aziDeg * math.Pi / 180.0
		tvd := depth * math.Cos(incRad)
		ns := depth * math.Sin(incRad) * math.Cos(aziRad)
		ew := depth * math.Sin(incRad) * math.Sin(aziRad)

		// Even indices are survey stations, odd indices are drilling rows
		isSurvey := stepIdx%2 == 0 || depth <= 200

		row := types.WellRow{
			TimestampMs: baseTime + int64(stepIdx*3600000),
			MD:          depth,
			Inc:         incDeg,
			Azi:         aziDeg,
			TVD:         tvd,
			NS:          ns,
			EW:          ew,
			BitDepthM:   depth + 50,
			HoleDepthM:  depth + 50,
			RPM:         120,
			ROPMPerHr:   15,
			DLSDeg30m:   2.0,
			ToolfaceDeg: 30,
			IsSurvey:    isSurvey,
			QualityFlag: "ok",
		}
		rows = append(rows, row)
		stepIdx++
	}

	well := types.WellRecord{
		WellID: "synthetic-well-1",
		Rows:   rows,
	}

	totalRows := len(rows)
	surveyCount := 0
	for _, r := range rows {
		if r.IsSurvey {
			surveyCount++
		}
	}
	manifest := types.DatasetManifest{
		ID:          dsID,
		Name:        "Synthetic Test Dataset",
		Description: "Auto-generated synthetic well with known geometry for testing",
		WellCount:   1,
		RowCount:    totalRows,
		CreatedAt:   now,
		Version:     "1.0",
		QualityStats: types.DataQualityStats{
			TotalRows: totalRows,
			ValidRows: totalRows,
		},
	}

	wells := []types.WellRecord{well}

	s.mu.Lock()
	s.datasets[dsID] = manifest
	s.datasetWells[dsID] = wells
	s.mu.Unlock()

	writeJSON(w, http.StatusOK, manifest)
}
