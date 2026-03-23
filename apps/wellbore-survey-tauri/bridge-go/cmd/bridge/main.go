package main

import (
	"encoding/json"
	"log"
	"net/http"
	"net/rpc"
	"os"
	"time"

	"github.com/cyberloop/suslik/gorpc/rpcsrv"
	"github.com/cyberloop/suslik/gorpc/survey"
)

type server struct {
	rpcTarget string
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

func (s *server) withRPC(fn func(c *rpc.Client) error) error {
	c, err := rpc.Dial("tcp", s.rpcTarget)
	if err != nil {
		return err
	}
	defer c.Close()
	return fn(c)
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func (s *server) health(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":        true,
		"rpcTarget": s.rpcTarget,
		"time":      time.Now().UTC().Format(time.RFC3339),
	})
}

type mwdRequest struct {
	Gx         float64 `json:"gx"`
	Gy         float64 `json:"gy"`
	Gz         float64 `json:"gz"`
	Bx         float64 `json:"bx"`
	By         float64 `json:"by"`
	Bz         float64 `json:"bz"`
	Btotal     float64 `json:"btotal"`
	DipAngle   float64 `json:"dipAngle"`
	Decl       float64 `json:"decl"`
	Gridconv   float64 `json:"gridconv"`
	Lat        float64 `json:"lat"`
	Lon        float64 `json:"lon"`
	ApplyAxial bool    `json:"applyAxial"`
}

type mwdReply struct {
	Toolface     float64 `json:"toolface"`
	Inc          float64 `json:"inc"`
	AziRaw       float64 `json:"aziRaw"`
	AziCorrected float64 `json:"aziCorrected"`
	BzCorr       float64 `json:"bzCorr"`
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
	Btotal     float64 `json:"btotal"`
	DipAngle   float64 `json:"dipAngle"`
	Decl       float64 `json:"decl"`
	Gridconv   float64 `json:"gridconv"`
	Lat        float64 `json:"lat"`
	Lon        float64 `json:"lon"`
	ApplyAxial bool    `json:"applyAxial"`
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
	err := s.withRPC(func(c *rpc.Client) error {
		return c.Call("WellboreSurvey.MWDStation", &rpcsrv.MWDArgs{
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
		}, &reply)
	})
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, mwdReply{
		Toolface:     reply.Toolface,
		Inc:          reply.Inc,
		AziRaw:       reply.AziRaw,
		AziCorrected: reply.AziCorrected,
		BzCorr:       reply.BzCorr,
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

	client, err := rpc.Dial("tcp", s.rpcTarget)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	defer client.Close()

	out := mwdBatchReply{
		Results: make([]mwdReply, len(req.Rows)),
		Errors:  make([]string, len(req.Rows)),
	}
	for i, row := range req.Rows {
		var reply rpcsrv.MWDReply
		callErr := client.Call("WellboreSurvey.MWDStation", &rpcsrv.MWDArgs{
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
		}, &reply)
		if callErr != nil {
			out.Errors[i] = callErr.Error()
			continue
		}
		out.Results[i] = mwdReply{
			Toolface:     reply.Toolface,
			Inc:          reply.Inc,
			AziRaw:       reply.AziRaw,
			AziCorrected: reply.AziCorrected,
			BzCorr:       reply.BzCorr,
		}
	}
	writeJSON(w, http.StatusOK, out)
}

type chainStation struct {
	MD  float64 `json:"md"`
	Inc float64 `json:"inc"`
	Azi float64 `json:"azi"`
	TVD float64 `json:"tvd,omitempty"`
	NS  float64 `json:"ns,omitempty"`
	EW  float64 `json:"ew,omitempty"`
	VSec float64 `json:"vSec,omitempty"`
}

type recalcRequest struct {
	Anchor struct {
		MD  float64 `json:"md"`
		Inc float64 `json:"inc"`
		Azi float64 `json:"azi"`
		TVD float64 `json:"tvd"`
		NS  float64 `json:"ns"`
		EW  float64 `json:"ew"`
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
			MD:  req.Anchor.MD,
			Inc: req.Anchor.Inc,
			Azi: req.Anchor.Azi,
			TVD: req.Anchor.TVD,
			NS:  req.Anchor.NS,
			EW:  req.Anchor.EW,
		},
		Stations: inStations,
		VSA:      req.VSA,
	}

	var reply rpcsrv.RecalcChainReply
	err := s.withRPC(func(c *rpc.Client) error {
		return c.Call("WellboreSurvey.RecalcChain", &args, &reply)
	})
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

func main() {
	rpcTarget := os.Getenv("WBS_RPC_TARGET")
	if rpcTarget == "" {
		rpcTarget = "127.0.0.1:9280"
	}
	listenAddr := os.Getenv("WBS_BRIDGE_LISTEN")
	if listenAddr == "" {
		listenAddr = "127.0.0.1:9380"
	}

	s := &server{rpcTarget: rpcTarget}
	mux := http.NewServeMux()
	mux.HandleFunc("/health", s.health)
	mux.HandleFunc("/api/mwd-station", s.mwdStation)
	mux.HandleFunc("/api/mwd-batch", s.mwdBatch)
	mux.HandleFunc("/api/recalc-chain", s.recalcChain)

	log.Printf("wellbore-survey-bridge listening on %s, rpc target %s", listenAddr, rpcTarget)
	log.Fatal(http.ListenAndServe(listenAddr, withCORS(mux)))
}
