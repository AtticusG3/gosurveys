package main

import (
	"encoding/json"
	"log"
	"net/http"
	"net/rpc"
	"os"
	"strings"
	"time"

	"github.com/kevynwatkins/gosurveys/rpcsrv"
	"github.com/kevynwatkins/gosurveys/survey"
)

type server struct {
	backend   surveyBackend
	rpcTarget string
	embedded  bool
}

type surveyBackend interface {
	MWDStation(args *rpcsrv.MWDArgs, reply *rpcsrv.MWDReply) error
	RecalcChain(args *rpcsrv.RecalcChainArgs, reply *rpcsrv.RecalcChainReply) error
	NormalizeBatch(args *rpcsrv.NormalizeBatchArgs, reply *rpcsrv.NormalizeBatchReply) error
	ProjectAhead(args *rpcsrv.ProjectAheadArgs, reply *rpcsrv.ProjectAheadReply) error
	ProjectAheadBatch(args *rpcsrv.ProjectAheadBatchArgs, reply *rpcsrv.ProjectAheadBatchReply) error
}

type rpcBackend struct {
	target string
}

func (b *rpcBackend) MWDStation(args *rpcsrv.MWDArgs, reply *rpcsrv.MWDReply) error {
	c, err := rpc.Dial("tcp", b.target)
	if err != nil {
		return err
	}
	defer c.Close()
	return c.Call("WellboreSurvey.MWDStation", args, reply)
}

func (b *rpcBackend) RecalcChain(args *rpcsrv.RecalcChainArgs, reply *rpcsrv.RecalcChainReply) error {
	c, err := rpc.Dial("tcp", b.target)
	if err != nil {
		return err
	}
	defer c.Close()
	return c.Call("WellboreSurvey.RecalcChain", args, reply)
}

func (b *rpcBackend) NormalizeBatch(args *rpcsrv.NormalizeBatchArgs, reply *rpcsrv.NormalizeBatchReply) error {
	c, err := rpc.Dial("tcp", b.target)
	if err != nil {
		return err
	}
	defer c.Close()
	return c.Call("WellboreSurvey.NormalizeBatch", args, reply)
}

func (b *rpcBackend) ProjectAhead(args *rpcsrv.ProjectAheadArgs, reply *rpcsrv.ProjectAheadReply) error {
	c, err := rpc.Dial("tcp", b.target)
	if err != nil {
		return err
	}
	defer c.Close()
	return c.Call("WellboreSurvey.ProjectAhead", args, reply)
}

func (b *rpcBackend) ProjectAheadBatch(args *rpcsrv.ProjectAheadBatchArgs, reply *rpcsrv.ProjectAheadBatchReply) error {
	c, err := rpc.Dial("tcp", b.target)
	if err != nil {
		return err
	}
	defer c.Close()
	return c.Call("WellboreSurvey.ProjectAheadBatch", args, reply)
}

func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func (s *server) health(w http.ResponseWriter, _ *http.Request) {
	info := map[string]any{"ok": true, "time": time.Now().UTC().Format(time.RFC3339)}
	if !s.embedded {
		info["rpcTarget"] = s.rpcTarget
	} else {
		info["mode"] = "embedded"
	}
	writeJSON(w, http.StatusOK, info)
}

type mwdRequest struct {
	Gx         float64                  `json:"gx"`
	Gy         float64                  `json:"gy"`
	Gz         float64                  `json:"gz"`
	Bx         float64                  `json:"bx"`
	By         float64                  `json:"by"`
	Bz         float64                  `json:"bz"`
	Btotal     float64                  `json:"btotal"`
	DipAngle   float64                  `json:"dipAngle"`
	Decl       float64                  `json:"decl"`
	Gridconv   float64                  `json:"gridconv"`
	Lat        float64                  `json:"lat"`
	Lon        float64                  `json:"lon"`
	ApplyAxial bool                     `json:"applyAxial"`
	Gate       rpcsrv.SucopGateSettings `json:"gate"`
}

type mwdReply struct {
	Toolface      float64                     `json:"toolface"`
	Inc           float64                     `json:"inc"`
	AziRaw        float64                     `json:"aziRaw"`
	AziCorrected  float64                     `json:"aziCorrected"`
	BzCorr        float64                     `json:"bzCorr"`
	BzCorrApplied bool                        `json:"bzCorrApplied"`
	Gate          rpcsrv.SucopGateDiagnostics `json:"gate"`
}

type mwdBatchRequest struct {
	Rows []struct {
		Gx float64 `json:"gx"`
		Gy float64 `json:"gy"`
		Gz float64 `json:"gz"`
		Bx float64 `json:"bx"`
		By float64 `json:"by"`
		Bz float64 `json:"bz"`
	} `json:"rows"`
	Btotal     float64                  `json:"btotal"`
	DipAngle   float64                  `json:"dipAngle"`
	Decl       float64                  `json:"decl"`
	Gridconv   float64                  `json:"gridconv"`
	Lat        float64                  `json:"lat"`
	Lon        float64                  `json:"lon"`
	ApplyAxial bool                     `json:"applyAxial"`
	Gate       rpcsrv.SucopGateSettings `json:"gate"`
}

type mwdBatchReply struct {
	Results []mwdReply `json:"results"`
	Errors  []string   `json:"errors"`
}

func (s *server) mwdStation(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method_not_allowed"})
		return
	}
	var req mwdRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_json"})
		return
	}
	var reply rpcsrv.MWDReply
	err := s.backend.MWDStation(&rpcsrv.MWDArgs{
		Gx:         req.Gx,
		Gy:         req.Gy,
		Gz:         req.Gz,
		Bx:         req.Bx,
		By:         req.By,
		Bz:         req.Bz,
		Btotal:     req.Btotal,
		DipAngle:   req.DipAngle,
		Decl:       req.Decl,
		Gridconv:   req.Gridconv,
		Lat:        req.Lat,
		Lon:        req.Lon,
		ApplyAxial: req.ApplyAxial,
		Gate:       req.Gate,
	}, &reply)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, mwdReply{
		Toolface:      reply.Toolface,
		Inc:           reply.Inc,
		AziRaw:        reply.AziRaw,
		AziCorrected:  reply.AziCorrected,
		BzCorr:        reply.BzCorr,
		BzCorrApplied: reply.BzCorrApplied,
		Gate:          reply.Gate,
	})
}

func (s *server) mwdBatch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method_not_allowed"})
		return
	}
	var req mwdBatchRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_json"})
		return
	}
	if len(req.Rows) == 0 {
		writeJSON(w, http.StatusOK, mwdBatchReply{Results: []mwdReply{}, Errors: []string{}})
		return
	}

	out := mwdBatchReply{
		Results: make([]mwdReply, len(req.Rows)),
		Errors:  make([]string, len(req.Rows)),
	}
	prevGateState := req.Gate.PreviousState
	hasPrevGateState := req.Gate.HasPreviousState
	for i, row := range req.Rows {
		var reply rpcsrv.MWDReply
		gate := req.Gate
		gate.PreviousState = prevGateState
		gate.HasPreviousState = hasPrevGateState
		callErr := s.backend.MWDStation(&rpcsrv.MWDArgs{
			Gx:         row.Gx,
			Gy:         row.Gy,
			Gz:         row.Gz,
			Bx:         row.Bx,
			By:         row.By,
			Bz:         row.Bz,
			Btotal:     req.Btotal,
			DipAngle:   req.DipAngle,
			Decl:       req.Decl,
			Gridconv:   req.Gridconv,
			Lat:        req.Lat,
			Lon:        req.Lon,
			ApplyAxial: req.ApplyAxial,
			Gate:       gate,
		}, &reply)
		if callErr != nil {
			out.Errors[i] = callErr.Error()
			continue
		}
		if reply.Gate.NextState != "" {
			prevGateState = reply.Gate.NextState
			hasPrevGateState = true
		}
		out.Results[i] = mwdReply{
			Toolface:      reply.Toolface,
			Inc:           reply.Inc,
			AziRaw:        reply.AziRaw,
			AziCorrected:  reply.AziCorrected,
			BzCorr:        reply.BzCorr,
			BzCorrApplied: reply.BzCorrApplied,
			Gate:          reply.Gate,
		}
	}
	writeJSON(w, http.StatusOK, out)
}

type chainStation struct {
	MD   float64 `json:"md"`
	Inc  float64 `json:"inc"`
	Azi  float64 `json:"azi"`
	TVD  float64 `json:"tvd,omitempty"`
	NS   float64 `json:"ns,omitempty"`
	EW   float64 `json:"ew,omitempty"`
	VSec float64 `json:"vSec,omitempty"`
}

type recalcRequest struct {
	Anchor struct {
		MD   float64 `json:"md"`
		Inc  float64 `json:"inc"`
		Azi  float64 `json:"azi"`
		TVD  float64 `json:"tvd"`
		NS   float64 `json:"ns"`
		EW   float64 `json:"ew"`
		VSec float64 `json:"vSec"`
	} `json:"anchor"`
	AnchorNil bool           `json:"anchorNil"`
	Stations  []chainStation `json:"stations"`
	VSA       float64        `json:"vsa"`
}

type recalcReply struct {
	Stations []chainStation `json:"stations"`
}

func (s *server) recalcChain(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method_not_allowed"})
		return
	}
	var req recalcRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_json"})
		return
	}

	inStations := make([]survey.Station, 0, len(req.Stations))
	for _, st := range req.Stations {
		inStations = append(inStations, survey.Station{
			MD:  st.MD,
			Inc: st.Inc,
			Azi: st.Azi,
		})
	}
	args := rpcsrv.RecalcChainArgs{
		AnchorNil: req.AnchorNil,
		Anchor: survey.Station{
			MD:   req.Anchor.MD,
			Inc:  req.Anchor.Inc,
			Azi:  req.Anchor.Azi,
			TVD:  req.Anchor.TVD,
			NS:   req.Anchor.NS,
			EW:   req.Anchor.EW,
			VSec: req.Anchor.VSec,
		},
		Stations: inStations,
		VSA:      req.VSA,
	}

	var reply rpcsrv.RecalcChainReply
	err := s.backend.RecalcChain(&args, &reply)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	out := recalcReply{Stations: make([]chainStation, 0, len(reply.Stations))}
	for _, st := range reply.Stations {
		out.Stations = append(out.Stations, chainStation{
			MD:   st.MD,
			Inc:  st.Inc,
			Azi:  st.Azi,
			TVD:  st.TVD,
			NS:   st.NS,
			EW:   st.EW,
			VSec: st.VSec,
		})
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) normalizeBatch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method_not_allowed"})
		return
	}
	var args rpcsrv.NormalizeBatchArgs
	if err := json.NewDecoder(r.Body).Decode(&args); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_json"})
		return
	}
	var reply rpcsrv.NormalizeBatchReply
	if err := s.backend.NormalizeBatch(&args, &reply); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, reply)
}

func (s *server) projectAhead(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method_not_allowed"})
		return
	}
	var args rpcsrv.ProjectAheadArgs
	if err := json.NewDecoder(r.Body).Decode(&args); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_json"})
		return
	}
	var reply rpcsrv.ProjectAheadReply
	if err := s.backend.ProjectAhead(&args, &reply); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, reply)
}

func (s *server) projectAheadBatch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method_not_allowed"})
		return
	}
	var args rpcsrv.ProjectAheadBatchArgs
	if err := json.NewDecoder(r.Body).Decode(&args); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_json"})
		return
	}
	var reply rpcsrv.ProjectAheadBatchReply
	if err := s.backend.ProjectAheadBatch(&args, &reply); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, reply)
}

func main() {
	// The maths runs in this process. Set WBS_RPC_TARGET to use a separate wellbore-survey-rpc server instead;
	// the packaged app sets WBS_EMBEDDED so that a stray target on the machine cannot redirect it.
	rpcTarget := os.Getenv("WBS_RPC_TARGET")
	embedded := rpcTarget == ""
	switch strings.ToLower(strings.TrimSpace(os.Getenv("WBS_EMBEDDED"))) {
	case "1", "true", "yes", "on":
		embedded = true
	}

	listenAddr := os.Getenv("WBS_BRIDGE_LISTEN")
	if listenAddr == "" {
		listenAddr = "127.0.0.1:9380"
	}

	var backend surveyBackend
	if embedded {
		backend = new(rpcsrv.Service)
	} else {
		backend = &rpcBackend{target: rpcTarget}
	}

	s := &server{backend: backend, rpcTarget: rpcTarget, embedded: embedded}
	mux := http.NewServeMux()
	mux.HandleFunc("/health", s.health)
	mux.HandleFunc("/api/mwd-station", s.mwdStation)
	mux.HandleFunc("/api/mwd-batch", s.mwdBatch)
	mux.HandleFunc("/api/recalc-chain", s.recalcChain)
	mux.HandleFunc("/api/normalize-batch", s.normalizeBatch)
	mux.HandleFunc("/api/project-ahead", s.projectAhead)
	mux.HandleFunc("/api/project-ahead-batch", s.projectAheadBatch)

	if embedded {
		log.Printf("wellbore-survey-bridge listening on %s (embedded mode)", listenAddr)
	} else {
		log.Printf("wellbore-survey-bridge listening on %s, rpc target %s", listenAddr, rpcTarget)
	}
	log.Fatal(http.ListenAndServe(listenAddr, withCORS(mux)))
}
