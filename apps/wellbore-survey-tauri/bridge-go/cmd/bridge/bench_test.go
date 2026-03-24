package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/kevynwatkins/gosurveys/rpcsrv"
)

func BenchmarkHTTP_MWDBatch_Embedded_256(b *testing.B) {
	backend := new(rpcsrv.Service)
	s := &server{backend: backend, embedded: true}
	mux := http.NewServeMux()
	mux.HandleFunc("/api/mwd-batch", s.mwdBatch)
	ts := httptest.NewServer(withCORS(mux))
	defer ts.Close()

	rows := make([]struct {
		Gx float64 `json:"gx"`
		Gy float64 `json:"gy"`
		Gz float64 `json:"gz"`
		Bx float64 `json:"bx"`
		By float64 `json:"by"`
		Bz float64 `json:"bz"`
	}, 256)
	for i := range rows {
		rows[i] = struct {
			Gx float64 `json:"gx"`
			Gy float64 `json:"gy"`
			Gz float64 `json:"gz"`
			Bx float64 `json:"bx"`
			By float64 `json:"by"`
			Bz float64 `json:"bz"`
		}{
			Gx: 0.02, Gy: -0.01, Gz: -0.99,
			Bx: 0.22 + float64(i)*1e-6, By: 0.05, Bz: 0.41,
		}
	}
	body, err := json.Marshal(mwdBatchRequest{
		Rows: rows,
		Btotal: 0.47, DipAngle: 1.047197551, Decl: 0, Gridconv: 0,
		Lat: 0, Lon: 0, ApplyAxial: true,
		Gate: rpcsrv.SucopGateSettings{
			Mode: "advisory", EnableObservability: 0.2, DisableObservability: 0.15,
		},
	})
	if err != nil {
		b.Fatal(err)
	}

	client := ts.Client()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		req, err := http.NewRequest(http.MethodPost, ts.URL+"/api/mwd-batch", bytes.NewReader(body))
		if err != nil {
			b.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		res, err := client.Do(req)
		if err != nil {
			b.Fatal(err)
		}
		_ = res.Body.Close()
		if res.StatusCode != http.StatusOK {
			b.Fatalf("status %d", res.StatusCode)
		}
	}
}

func BenchmarkHTTP_RecalcChain_Embedded_500(b *testing.B) {
	backend := new(rpcsrv.Service)
	s := &server{backend: backend, embedded: true}
	mux := http.NewServeMux()
	mux.HandleFunc("/api/recalc-chain", s.recalcChain)
	ts := httptest.NewServer(withCORS(mux))
	defer ts.Close()

	stations := make([]chainStation, 500)
	md := 0.0
	for i := range stations {
		md += 10
		stations[i] = chainStation{MD: md, Inc: 0.174, Azi: 0.349}
	}
	reqBody := recalcRequest{
		AnchorNil: false,
		Anchor: struct {
			MD   float64 `json:"md"`
			Inc  float64 `json:"inc"`
			Azi  float64 `json:"azi"`
			TVD  float64 `json:"tvd"`
			NS   float64 `json:"ns"`
			EW   float64 `json:"ew"`
			VSec float64 `json:"vSec"`
		}{MD: 0, Inc: 0, Azi: 0, TVD: 0, NS: 0, EW: 0, VSec: 0},
		Stations: stations,
		VSA:      0.733,
	}
	body, err := json.Marshal(reqBody)
	if err != nil {
		b.Fatal(err)
	}

	client := ts.Client()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		req, err := http.NewRequest(http.MethodPost, ts.URL+"/api/recalc-chain", bytes.NewReader(body))
		if err != nil {
			b.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		res, err := client.Do(req)
		if err != nil {
			b.Fatal(err)
		}
		_ = res.Body.Close()
		if res.StatusCode != http.StatusOK {
			b.Fatalf("status %d", res.StatusCode)
		}
	}
}
