package survey

import (
	"encoding/csv"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"
)

// The backtest replays real Pason logs: from each survey it projects ahead with the data that was
// available at the time, then scores the result against the next survey.
//
// Logs are not stored in this repo. Set GOSURVEYS_BACKTEST_LOGS to one or more CSV paths (separated
// by the OS path-list separator); otherwise the sibling projections-learning samples are used.
const backtestLogsEnv = "GOSURVEYS_BACKTEST_LOGS"

const (
	backtestWindowRows   = 400 // only slide_3d needs this; the app sends just the latest row, which gives the same pick
	backtestMinCourseM   = 5.0
	backtestMaxCourseM   = 40.0
	backtestMaxGapToNext = 4.0
	backtestMinCases     = 30
	enginePick           = "ENGINE PICK"
)

type logRow struct {
	timeMs                 int64
	hole, bit, rop, rpm    *float64
	tf, nearBitInc, pumpLp *float64
	sensors                *[6]float64 // gx gy gz bx by bz
}

type backtestStation struct {
	row          int
	md, inc, azi float64 // radians
}

type backtestCase struct {
	base    SurveyStationPose
	next    backtestStation
	advance float64
	sliding bool
	ctx     ProjectionContext
}

func backtestLogPaths(t *testing.T) []string {
	t.Helper()
	if v := os.Getenv(backtestLogsEnv); v != "" {
		return filepath.SplitList(v)
	}
	paths, _ := filepath.Glob(filepath.Join("..", "..", "projections-learning", "sample_data", "*.csv"))
	return paths
}

func readPasonLog(path string) ([]logRow, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	r := csv.NewReader(f)
	r.FieldsPerRecord = -1
	r.ReuseRecord = true
	header, err := r.Read()
	if err != nil {
		return nil, err
	}
	col := map[string]int{}
	for i, h := range header {
		h = strings.TrimSpace(strings.TrimPrefix(h, "\ufeff"))
		if _, dup := col[h]; !dup {
			col[h] = i
		}
	}
	for _, need := range []string{"YYYY/MM/DD", "HH:MM:SS", "Hole Depth (meters)", "Bit Depth (meters)",
		"Gx (N/A)", "Gy (N/A)", "Gz (N/A)", "Bx (N/A)", "By (N/A)", "Bz (N/A)"} {
		if _, ok := col[need]; !ok {
			return nil, fmt.Errorf("%s: missing column %q", path, need)
		}
	}
	var rows []logRow
	for {
		rec, err := r.Read()
		if err == io.EOF {
			return rows, nil
		}
		if err != nil {
			return nil, err
		}
		text := func(name string) string {
			i, ok := col[name]
			if !ok || i >= len(rec) {
				return ""
			}
			return strings.TrimSpace(rec[i])
		}
		num := func(name string) *float64 {
			v, err := strconv.ParseFloat(text(name), 64)
			if err != nil || v == -999.25 {
				return nil
			}
			return &v
		}
		ts, err := parsePasonTime(text("YYYY/MM/DD"), text("HH:MM:SS"))
		if err != nil {
			return nil, fmt.Errorf("%s row %d: %w", path, len(rows)+2, err)
		}
		row := logRow{
			timeMs: ts.UnixMilli(), hole: num("Hole Depth (meters)"), bit: num("Bit Depth (meters)"),
			rop: num("Rate Of Penetration (m_per_hr)"), rpm: num("Rotary RPM (RPM)"),
			tf: num("Tool Face (degrees)"), nearBitInc: num("NEAR BIT INC (Degrees)"),
		}
		if gpm := num("Total Pump Output (gal_per_min)"); gpm != nil {
			row.pumpLp = floatPtr(*gpm * 3.785411784)
		}
		s, complete := [6]float64{}, true
		for i, n := range []string{"Gx (N/A)", "Gy (N/A)", "Gz (N/A)", "Bx (N/A)", "By (N/A)", "Bz (N/A)"} {
			v := num(n)
			if v == nil {
				complete = false
				break
			}
			s[i] = *v
		}
		if complete {
			row.sensors = &s
		}
		rows = append(rows, row)
	}
}

func parsePasonTime(date, clock string) (time.Time, error) {
	for _, layout := range []string{"2006/1/2 15:04:05", "2/1/2006 15:04:05"} {
		if ts, err := time.Parse(layout, date+" "+clock); err == nil {
			return ts, nil
		}
	}
	return time.Time{}, fmt.Errorf("unrecognised timestamp %q %q", date, clock)
}

// stationsFromLog solves one survey per distinct sensor vector, going deeper only.
func stationsFromLog(rows []logRow) []backtestStation {
	var out []backtestStation
	var prev *[6]float64
	for i, r := range rows {
		if r.sensors == nil || r.bit == nil || (prev != nil && *prev == *r.sensors) {
			continue
		}
		prev = r.sensors
		if len(out) > 0 && *r.bit <= out[len(out)-1].md+3 {
			continue
		}
		s := *r.sensors
		gx, gy, gz := -s[0], -s[1], s[2] // the app's default sensor orientation
		tf := GravityToolfaceRad(gx, gy)
		inc := InclinationFromGravityRad(gx, gy, gz, tf)
		out = append(out, backtestStation{row: i, md: *r.bit, inc: inc, azi: MagneticAzimuthRawRad(s[3], s[4], s[5], tf, inc)})
	}
	return out
}

func onBottomDrilling(r logRow) bool {
	return r.rop != nil && *r.rop > 0.25 && r.hole != nil && r.bit != nil && *r.hole-*r.bit <= 1.5
}

func toSample(r logRow) RealtimeSample {
	s := RealtimeSample{
		SampleTimeMs: r.timeMs, DepthBitM: r.bit, DepthHoleM: r.hole, IncNearBitRawDeg: r.nearBitInc,
		ToolfaceRawDeg: r.tf, RPM: r.rpm, ROPMPerHr: r.rop, PumpTotalLpm: r.pumpLp,
	}
	if onBottomDrilling(r) {
		s.RigStateHint, s.RigSubStateHint = "DRILLING", "SLIDE_DRILLING"
		if r.rpm != nil && *r.rpm >= 45 {
			s.RigSubStateHint = "ROTARY_DRILLING"
		}
	}
	return s
}

// buildBacktestCases takes the last drilling row before each next survey as the projection point.
func buildBacktestCases(rows []logRow) []backtestCase {
	stations := stationsFromLog(rows)
	pose := func(s backtestStation) SurveyStationPose {
		return SurveyStationPose{MD: s.md, IncDeg: RadToDeg(s.inc), AziDeg: RadToDeg(s.azi)}
	}
	var cases []backtestCase
	for k := 0; k+1 < len(stations); k++ {
		a, b := stations[k], stations[k+1]
		if course := b.md - a.md; course < backtestMinCourseM || course > backtestMaxCourseM {
			continue
		}
		at := -1
		for i := a.row + 1; i < b.row; i++ {
			if onBottomDrilling(rows[i]) && *rows[i].bit > a.md && *rows[i].bit <= b.md {
				at = i
			}
		}
		if at < 0 || b.md-*rows[at].bit > backtestMaxGapToNext || *rows[at].bit-a.md < backtestMinCourseM {
			continue
		}
		var recent []SurveyStationPose
		for _, s := range stations[max(0, k-11):k] {
			recent = append(recent, pose(s))
		}
		var window []RealtimeSample
		for _, r := range rows[max(0, at-backtestWindowRows+1) : at+1] {
			window = append(window, toSample(r))
		}
		cases = append(cases, backtestCase{
			base: pose(a), next: b, advance: *rows[at].bit - a.md,
			sliding: rows[at].rpm != nil && *rows[at].rpm <= 20,
			ctx: ProjectionContext{
				Base: pose(a), RecentSurveys: recent,
				Realtime: RealtimeWindow{Latest: toSample(rows[at]), Recent: window},
				Policy:   DefaultProjectionPolicy(), Derivation: DefaultDerivationPolicy(),
				EvaluationTimeMs: rows[at].timeMs,
			},
		})
	}
	return cases
}

// errorPer30m is the 3D miss against the minimum-curvature path to the next survey, per 30 m drilled.
func (c backtestCase) errorPer30m(s *ProjectionState) float64 {
	f := c.advance / (c.next.md - c.base.MD)
	inc0, azi0 := DegToRad(c.base.IncDeg), DegToRad(c.base.AziDeg)
	truth := MinimumCurvature(0, inc0, azi0, c.advance,
		inc0+f*(c.next.inc-inc0), azi0+f*ShortestAngleDiff(azi0, c.next.azi))
	return norm3(s.NorthProjM-truth.DNS, s.EastProjM-truth.DEW, s.TvdProjM-truth.DTVD) / c.advance * 30
}

func meanOf(v []float64) float64 {
	var sum float64
	for _, x := range v {
		sum += x
	}
	return sum / float64(len(v))
}

func quantile(v []float64, p float64) float64 {
	s := append([]float64(nil), v...)
	sort.Float64s(s)
	return s[min(len(s)-1, int(p*float64(len(s))))]
}

// TestBacktestEngineBeatsHoldingStraight is the gate for every projection method: the engine's pick
// must be at least as accurate as holding the last survey's direction.
func TestBacktestEngineBeatsHoldingStraight(t *testing.T) {
	paths := backtestLogPaths(t)
	if len(paths) == 0 {
		t.Skipf("NO REAL LOGS: projection accuracy was not checked. Set %s.", backtestLogsEnv)
	}
	for _, path := range paths {
		t.Run(filepath.Base(path), func(t *testing.T) {
			rows, err := readPasonLog(path)
			if err != nil {
				t.Fatal(err)
			}
			cases := buildBacktestCases(rows)
			if len(cases) < backtestMinCases {
				t.Fatalf("only %d usable survey pairs; need %d", len(cases), backtestMinCases)
			}
			type score struct{ method, tangent []float64 }
			all, slide := map[string]*score{}, map[string]*score{}
			picks := map[string]int{}
			for _, c := range cases {
				out := RunProjectionEngine(c.ctx)
				results := map[string]*ProjectionState{enginePick: out.Primary.State}
				for _, r := range out.AllResults {
					if r.Eligible.OK && r.State != nil {
						results[r.MethodID] = r.State
					}
				}
				picks[out.Primary.MethodID]++
				tangent := c.errorPer30m(results[MethodTangent])
				for id, state := range results {
					if state == nil {
						t.Fatalf("%s returned no projection at MD %.1f", id, c.base.MD)
					}
					groups := []map[string]*score{all}
					if c.sliding {
						groups = append(groups, slide)
					}
					for _, g := range groups {
						if g[id] == nil {
							g[id] = &score{}
						}
						g[id].method = append(g[id].method, c.errorPer30m(state))
						g[id].tangent = append(g[id].tangent, tangent)
					}
				}
			}
			report := func(title string, g map[string]*score) {
				t.Logf("%s: 3D error in m per 30 m drilled", title)
				t.Logf("  %-22s %4s %7s %7s %7s | %s", "method", "n", "mean", "median", "p90", "straight hold, same points")
				ids := make([]string, 0, len(g))
				for id := range g {
					ids = append(ids, id)
				}
				sort.Slice(ids, func(i, j int) bool { return meanOf(g[ids[i]].method) < meanOf(g[ids[j]].method) })
				for _, id := range ids {
					s := g[id]
					t.Logf("  %-22s %4d %7.3f %7.3f %7.3f | %.3f", id, len(s.method), meanOf(s.method),
						quantile(s.method, 0.5), quantile(s.method, 0.9), meanOf(s.tangent))
				}
			}
			report(fmt.Sprintf("all %d survey pairs", len(cases)), all)
			if len(slide) > 0 {
				report("projected while sliding", slide)
			}
			t.Logf("engine picks: %v", picks)
			pick := all[enginePick]
			if got, want := meanOf(pick.method), meanOf(pick.tangent); got > want+1e-9 {
				t.Errorf("engine pick averages %.3f m per 30 m; holding straight averages %.3f", got, want)
			}
		})
	}
}
