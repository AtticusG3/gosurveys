package ingest

import (
	"fmt"
	"math"
	"sort"
)

type lkgState struct {
	value      float64
	observedAt int64
}

// Processor is a causal cleaning cursor. It never looks ahead of the current frame.
type Processor struct {
	cfg        Config
	lkg        map[string]lkgState
	lastEvent  int64
	lastSig    []float64
	lastValid  []bool
	hasLast    bool
}

// NewProcessor creates a causal processor. Optional checkpoint restores LKG state.
func NewProcessor(cfg Config, cp *Checkpoint) *Processor {
	cfg = cfg.withDefaults()
	p := &Processor{
		cfg: cfg,
		lkg: make(map[string]lkgState),
	}
	if cp != nil {
		for _, e := range cp.Lkg {
			p.lkg[e.ID] = lkgState{value: e.Value, observedAt: e.ObservedAt}
		}
		if cp.HasLastEmitted {
			p.hasLast = true
			p.lastEvent = cp.LastEventMs
			n := len(SignatureChannels)
			p.lastSig = make([]float64, n)
			p.lastValid = make([]bool, n)
			for i := 0; i < n && i < len(cp.LastSig); i++ {
				p.lastSig[i] = cp.LastSig[i]
				if i < len(cp.LastSigValid) {
					p.lastValid[i] = cp.LastSigValid[i]
				}
			}
		}
	}
	return p
}

// Checkpoint exports state for chunked causal batches.
func (p *Processor) Checkpoint() Checkpoint {
	cp := Checkpoint{
		Lkg:            make([]LkgEntry, 0, len(p.lkg)),
		HasLastEmitted: p.hasLast,
		LastEventMs:    p.lastEvent,
	}
	for id, st := range p.lkg {
		cp.Lkg = append(cp.Lkg, LkgEntry{ID: id, Value: st.value, ObservedAt: st.observedAt})
	}
	sort.Slice(cp.Lkg, func(i, j int) bool { return cp.Lkg[i].ID < cp.Lkg[j].ID })
	if p.hasLast {
		cp.LastSig = append([]float64(nil), p.lastSig...)
		cp.LastSigValid = append([]bool(nil), p.lastValid...)
	}
	return cp
}

// ProcessFrame cleans one frame at its event horizon. Rejected frames return nil out.
func (p *Processor) ProcessFrame(in Frame) (out *NormalizedFrame, rej *Rejection) {
	horizon := in.EventTimeMs
	raw := make(map[string]float64, len(in.Channels))
	present := make(map[string]bool, len(in.Channels))

	for _, ch := range in.Channels {
		if ch.ID == "" {
			continue
		}
		if !isFinite(ch.Value) {
			return nil, &Rejection{
				Stage: "sanitise", ReasonCode: SanitiseNonFinite, Detail: ch.ID,
				Ordinal: in.SourceOrdinal, EventTimeMs: horizon,
			}
		}
		if isSentinel(ch.Value, p.cfg.Sentinels) {
			continue
		}
		raw[ch.ID] = ch.Value
		present[ch.ID] = true
	}

	// Validate depth / inc / azi when present (on raw, pre-LKG).
	if v, ok := raw[ChBitDepthM]; ok && !depthPlausible(v, p.cfg.MaxDepthM) {
		return nil, &Rejection{Stage: "validate", ReasonCode: ValidateDepthBad, Ordinal: in.SourceOrdinal, EventTimeMs: horizon}
	}
	if v, ok := raw[ChHoleDepthM]; ok && !depthPlausible(v, p.cfg.MaxDepthM) {
		return nil, &Rejection{Stage: "validate", ReasonCode: ValidateDepthBad, Ordinal: in.SourceOrdinal, EventTimeMs: horizon}
	}
	if v, ok := raw[ChIncDeg]; ok && !incPlausible(v) {
		return nil, &Rejection{Stage: "validate", ReasonCode: ValidateIncRange, Ordinal: in.SourceOrdinal, EventTimeMs: horizon}
	}
	if v, ok := raw[ChAziDeg]; ok && !aziPlausible(v) {
		return nil, &Rejection{Stage: "validate", ReasonCode: ValidateAziRange, Ordinal: in.SourceOrdinal, EventTimeMs: horizon}
	}

	if !hasAnySignal(raw) {
		return nil, &Rejection{Stage: "filter_irrelevant", ReasonCode: FilterEmptyTelemetry, Ordinal: in.SourceOrdinal, EventTimeMs: horizon}
	}

	if in.SourceType == "wits_tcp" && in.SessionStartedAtMs > 0 {
		if in.ReceiveTimeMs-in.SessionStartedAtMs < p.cfg.WitsWarmupMs && isWarmupJunk(raw) {
			return nil, &Rejection{Stage: "filter_irrelevant", ReasonCode: FilterWitsWarmupJunk, Ordinal: in.SourceOrdinal, EventTimeMs: horizon}
		}
	}

	// Update LKG from fresh raw ops samples, then apply fill.
	qualityFlags := 0
	if in.TimestampFallback {
		qualityFlags |= QualityTimestampFallback
	}

	samples := p.applyLKG(raw, present, horizon, &qualityFlags)

	sig := signatureFromSamples(samples)
	if p.hasLast {
		dt := abs64(horizon - p.lastEvent)
		if dt <= p.cfg.NearDupWinMs && signaturesNear(sig, p.lastSig, p.lastValid, p.cfg.NearDupEps) {
			qualityFlags |= QualityNearDupCollapsed
			return nil, &Rejection{Stage: "dedupe", ReasonCode: DEDUPNearCollapse, Ordinal: in.SourceOrdinal, EventTimeMs: horizon}
		}
	}

	srcKind := in.SourceType
	if srcKind != "csv" {
		srcKind = "wits"
	}
	dedupKey := fmt.Sprintf("%s|ord:%d|v%d", srcKind, in.SourceOrdinal, p.cfg.RulesVersion)

	display := in.TimestampDisplay
	if display == "" {
		display = fmt.Sprintf("%d", horizon)
	}

	out = &NormalizedFrame{
		EventTimeMs:      horizon,
		ReceiveTimeMs:    in.ReceiveTimeMs,
		SourceOrdinal:    in.SourceOrdinal,
		SourceType:       in.SourceType,
		TimestampDisplay: display,
		DedupKey:         dedupKey,
		QualityFlags:     qualityFlags,
		Channels:         samples,
	}

	p.lastEvent = horizon
	p.lastSig = make([]float64, len(SignatureChannels))
	p.lastValid = make([]bool, len(SignatureChannels))
	copy(p.lastSig, sig.vals)
	copy(p.lastValid, sig.valid)
	p.hasLast = true
	return out, nil
}

type sigVec struct {
	vals  []float64
	valid []bool
}

func (p *Processor) applyLKG(raw map[string]float64, present map[string]bool, horizon int64, flags *int) []ChannelSample {
	// Union of known IDs from raw + existing LKG (ops only needed from LKG).
	ids := make(map[string]struct{})
	for id := range raw {
		ids[id] = struct{}{}
	}
	for id := range p.lkg {
		if ClassOf(id) == OpsLKG {
			ids[id] = struct{}{}
		}
	}

	ordered := make([]string, 0, len(ids))
	for id := range ids {
		ordered = append(ordered, id)
	}
	sort.Strings(ordered)

	out := make([]ChannelSample, 0, len(ordered))
	for _, id := range ordered {
		cls := ClassOf(id)
		if present[id] {
			v := raw[id]
			if cls == OpsLKG {
				p.lkg[id] = lkgState{value: v, observedAt: horizon}
			}
			out = append(out, ChannelSample{
				ID: id, Value: v, Present: true, ObservedAt: horizon, AgeMs: 0, Quality: SampleFresh,
			})
			continue
		}

		// Absent in raw.
		if cls != OpsLKG {
			continue // never invent; omit from sparse output
		}
		st, ok := p.lkg[id]
		if !ok {
			continue
		}
		age := horizon - st.observedAt
		if age < 0 {
			age = 0
		}
		if age > p.cfg.OpsLkgTtlMs {
			*flags |= QualityStaleOps
			delete(p.lkg, id)
			out = append(out, ChannelSample{
				ID: id, Present: false, ObservedAt: st.observedAt, AgeMs: age, Quality: SampleStale,
			})
			continue
		}
		*flags |= QualityLkgFilled
		out = append(out, ChannelSample{
			ID: id, Value: st.value, Present: true, ObservedAt: st.observedAt, AgeMs: age, Quality: SampleLKG,
		})
	}
	return out
}

// NormalizeBatch sorts frames chronologically and processes causally.
// Optional start checkpoint continues a previous chunk.
func NormalizeBatch(frames []Frame, cfg Config, start *Checkpoint) BatchResult {
	cfg = cfg.withDefaults()
	sorted := make([]Frame, len(frames))
	copy(sorted, frames)
	sort.SliceStable(sorted, func(i, j int) bool {
		if sorted[i].EventTimeMs != sorted[j].EventTimeMs {
			return sorted[i].EventTimeMs < sorted[j].EventTimeMs
		}
		return sorted[i].SourceOrdinal < sorted[j].SourceOrdinal
	})

	p := NewProcessor(cfg, start)
	res := BatchResult{
		Frames:  make([]NormalizedFrame, 0, len(sorted)),
		Rejects: make([]Rejection, 0),
	}
	for _, f := range sorted {
		out, rej := p.ProcessFrame(f)
		if rej != nil {
			res.Rejects = append(res.Rejects, *rej)
			continue
		}
		if out != nil {
			res.Frames = append(res.Frames, *out)
		}
	}
	res.Checkpoint = p.Checkpoint()
	return res
}

func isFinite(v float64) bool {
	return !math.IsNaN(v) && !math.IsInf(v, 0)
}

func isSentinel(v float64, sentinels []float64) bool {
	for _, s := range sentinels {
		if v == s {
			return true
		}
	}
	return false
}

func depthPlausible(d, max float64) bool {
	return d >= 0 && d <= max
}

func incPlausible(d float64) bool {
	return d >= 0 && d <= 180
}

func aziPlausible(d float64) bool {
	return d >= 0 && d < 360
}

func hasAnySignal(raw map[string]float64) bool {
	for _, id := range SignalChannels {
		if _, ok := raw[id]; ok {
			return true
		}
	}
	return false
}

func isWarmupJunk(raw map[string]float64) bool {
	_, pumps := raw[ChPumpRateTotalLpm]
	if !pumps {
		_, pumps = raw[ChPumpRate1Lpm]
	}
	if !pumps {
		_, pumps = raw[ChPumpRate2Lpm]
	}
	if !pumps {
		_, pumps = raw[ChPumpRate3Lpm]
	}
	_, rpm := raw[ChRPM]
	_, rop := raw[ChRopMPerHr]
	_, bit := raw[ChBitDepthM]
	_, hole := raw[ChHoleDepthM]
	return !pumps && !rpm && !rop && !bit && !hole
}

func signatureFromSamples(samples []ChannelSample) sigVec {
	byID := make(map[string]ChannelSample, len(samples))
	for _, s := range samples {
		byID[s.ID] = s
	}
	v := sigVec{vals: make([]float64, len(SignatureChannels)), valid: make([]bool, len(SignatureChannels))}
	for i, id := range SignatureChannels {
		s, ok := byID[id]
		if ok && s.Present {
			v.vals[i] = s.Value
			v.valid[i] = true
		}
	}
	return v
}

func signaturesNear(a sigVec, bVals []float64, bValid []bool, eps float64) bool {
	if len(a.vals) != len(bVals) || len(a.valid) != len(bValid) {
		return false
	}
	for i := range a.vals {
		av, bv := a.valid[i], bValid[i]
		if !av && !bv {
			continue
		}
		if !av || !bv {
			return false
		}
		if math.Abs(a.vals[i]-bVals[i]) > eps {
			return false
		}
	}
	return true
}

func abs64(x int64) int64 {
	if x < 0 {
		return -x
	}
	return x
}

// ChannelValue helper for tests / callers.
func ChannelValue(frame NormalizedFrame, id string) (float64, bool) {
	for _, c := range frame.Channels {
		if c.ID == id && c.Present {
			return c.Value, true
		}
	}
	return 0, false
}
