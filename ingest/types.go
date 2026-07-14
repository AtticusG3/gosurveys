package ingest

// Reason codes (parity with apps/.../ingest/filterSpec.ts).
const (
	DEDUPExact           = "dedup_exact_same_key"
	DEDUPNearCollapse    = "dedup_near_identical"
	SanitiseNonFinite    = "sanitise_non_finite"
	ValidateDepthBad     = "validate_depth_implausible"
	ValidateIncRange     = "validate_inc_out_of_range"
	ValidateAziRange     = "validate_azi_out_of_range"
	FilterEmptyTelemetry = "filter_no_signals"
	FilterWitsWarmupJunk = "filter_wits_warmup_incomplete"
)

const (
	NearDupEpsilonM      = 0.001
	NearDupTimeWindowMs  = 1000
	MaxPlausibleDepthM   = 20_000
	DefaultWitsWarmupMs  = 3000
	DefaultOpsLkgTtlMs   = 300_000
	DefaultRulesVersion  = 1
	QualityTimestampFallback = 1 << 0
	QualityNearDupCollapsed  = 1 << 1
	QualityLkgFilled         = 1 << 2
	QualityStaleOps          = 1 << 3
)

// Quality flags for ChannelSample.
const (
	SampleFresh  = "FRESH"
	SampleLKG    = "LKG"
	SampleStale  = "STALE"
	SampleAbsent = "ABSENT"
)

// Config for NormalizeBatch / Processor.
type Config struct {
	Sentinels    []float64 `json:"sentinels"`
	OpsLkgTtlMs  int64     `json:"opsLkgTtlMs"`
	WitsWarmupMs int64     `json:"witsWarmupMs"`
	RulesVersion int       `json:"rulesVersion"`
	NearDupEps   float64   `json:"nearDupEps,omitempty"`
	NearDupWinMs int64     `json:"nearDupWinMs,omitempty"`
	MaxDepthM    float64   `json:"maxDepthM,omitempty"`
}

// DefaultConfig returns production defaults.
func DefaultConfig() Config {
	return Config{
		Sentinels:    []float64{-999.25},
		OpsLkgTtlMs:  DefaultOpsLkgTtlMs,
		WitsWarmupMs: DefaultWitsWarmupMs,
		RulesVersion: DefaultRulesVersion,
		NearDupEps:   NearDupEpsilonM,
		NearDupWinMs: NearDupTimeWindowMs,
		MaxDepthM:    MaxPlausibleDepthM,
	}
}

func (c Config) withDefaults() Config {
	d := DefaultConfig()
	if c.Sentinels == nil {
		c.Sentinels = d.Sentinels
	}
	if c.OpsLkgTtlMs <= 0 {
		c.OpsLkgTtlMs = d.OpsLkgTtlMs
	}
	if c.WitsWarmupMs <= 0 {
		c.WitsWarmupMs = d.WitsWarmupMs
	}
	if c.RulesVersion <= 0 {
		c.RulesVersion = d.RulesVersion
	}
	if c.NearDupEps <= 0 {
		c.NearDupEps = d.NearDupEps
	}
	if c.NearDupWinMs <= 0 {
		c.NearDupWinMs = d.NearDupWinMs
	}
	if c.MaxDepthM <= 0 {
		c.MaxDepthM = d.MaxDepthM
	}
	return c
}

// ChannelIn is a sparse input value.
type ChannelIn struct {
	ID    string  `json:"id"`
	Value float64 `json:"value"`
}

// Frame is one causal observation (CSV line or merged WITS frame).
type Frame struct {
	EventTimeMs        int64       `json:"eventTimeMs"`
	ReceiveTimeMs      int64       `json:"receiveTimeMs"`
	SourceOrdinal      int64       `json:"sourceOrdinal"`
	SourceType         string      `json:"sourceType"` // "csv" | "wits_tcp"
	SessionStartedAtMs int64       `json:"sessionStartedAtMs"`
	TimestampDisplay   string      `json:"timestampDisplay"`
	TimestampFallback  bool        `json:"timestampFallback"`
	Channels           []ChannelIn `json:"channels"`
}

// ChannelSample is one cleaned channel at the current horizon.
type ChannelSample struct {
	ID         string  `json:"id"`
	Value      float64 `json:"value"`
	Present    bool    `json:"present"`
	ObservedAt int64   `json:"observedAtMs"`
	AgeMs      int64   `json:"ageMs"`
	Quality    string  `json:"quality"` // FRESH | LKG | STALE | ABSENT
}

// NormalizedFrame is the durable cleaned output for one horizon.
type NormalizedFrame struct {
	EventTimeMs      int64           `json:"eventTimeMs"`
	ReceiveTimeMs    int64           `json:"receiveTimeMs"`
	SourceOrdinal    int64           `json:"sourceOrdinal"`
	SourceType       string          `json:"sourceType"`
	TimestampDisplay string          `json:"timestampDisplay"`
	DedupKey         string          `json:"dedupKey"`
	QualityFlags     int             `json:"qualityFlags"`
	Channels         []ChannelSample `json:"channels"`
}

// Rejection records a dropped frame.
type Rejection struct {
	Stage      string `json:"stage"` // sanitise | validate | filter_irrelevant | dedupe
	ReasonCode string `json:"reasonCode"`
	Detail     string `json:"detail,omitempty"`
	Ordinal    int64  `json:"sourceOrdinal"`
	EventTimeMs int64 `json:"eventTimeMs"`
}

// LkgEntry is one channel's last-known-good for checkpointing.
type LkgEntry struct {
	ID         string  `json:"id"`
	Value      float64 `json:"value"`
	ObservedAt int64   `json:"observedAtMs"`
}

// Checkpoint carries Processor LKG + near-dup state across HTTP chunks.
type Checkpoint struct {
	Lkg           []LkgEntry `json:"lkg"`
	LastEventMs   int64      `json:"lastEventMs"`
	LastSig       []float64  `json:"lastSig"`
	LastSigValid  []bool     `json:"lastSigValid"`
	HasLastEmitted bool      `json:"hasLastEmitted"`
}

// BatchResult is NormalizeBatch output.
type BatchResult struct {
	Frames     []NormalizedFrame `json:"frames"`
	Rejects    []Rejection       `json:"rejects"`
	Checkpoint Checkpoint        `json:"checkpoint"`
}
