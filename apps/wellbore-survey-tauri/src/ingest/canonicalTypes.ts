/**
 * Canonical ingest model: boundaries between adapters, normalisation, and persistence.
 * Downstream compute should treat rows loaded from the store as the only telemetry input.
 */

export type IngestSourceType = "csv" | "wits_tcp";

/** One logical import or live connection scope. */
export interface IngestSession {
  id: string;
  sourceType: IngestSourceType;
  /** CSV path, or WITS host:port, or opaque label */
  sourceLabel: string;
  startedAtMs: number;
  endedAtMs: number | null;
  /** Schema / rules version for replay and reprocessing */
  ingestRulesVersion: number;
  /** Optional content hash for CSV dedupe across re-imports */
  contentFingerprint: string | null;
}

/** Raw payload before field mapping (one CSV line or one WITS frame batch). */
export interface SourceRecord {
  id: string;
  sessionId: string;
  /** CSV data line index (1-based) or WITS merge group ordinal */
  sourceOrdinal: number;
  sourceType: IngestSourceType;
  rawPayload: string;
  parsedAtMs: number;
}

/** Bitmask for quality / provenance (extensible). */
export const QualityFlag = {
  PUMP_DERIVED_DEPTH_USED: 1 << 0,
  TIMESTAMP_FALLBACK_INDEX: 1 << 1,
  PARTIAL_WITS_FRAME: 1 << 2,
  NEAR_DUPLICATE_COLLAPSED: 1 << 3,
  RESAMPLED_OR_THINNED: 1 << 4
} as const;

export type QualityFlagName = keyof typeof QualityFlag;

/** One normalised time-domain sample (trajectory / rig-state input). */
export interface CanonicalTelemetryRow {
  id: string;
  sessionId: string;
  /** Monotonic per session after sort (0..n-1) */
  sequenceIndex: number;
  sourceType: IngestSourceType;
  sourceRecordId: string | null;
  /** Best-effort event time (downhole / row time); may be receive time for WITS */
  eventTimeMs: number;
  receiveTimeMs: number;
  ingestTimeMs: number;
  timestampDisplay: string;
  /** Original source time string when present (CSV) */
  originalTimestampRaw: string | null;
  bitDepthM: number | null;
  holeDepthM: number | null;
  blockPositionM: number | null;
  hookloadKn: number | null;
  ropMPerHr: number | null;
  rpm: number | null;
  torque: number | null;
  pumpRate1Lpm: number | null;
  pumpRate2Lpm: number | null;
  pumpRate3Lpm: number | null;
  pumpRateTotalLpm: number | null;
  sppKpa: number | null;
  wobKn: number | null;
  gx: number | null;
  gy: number | null;
  gz: number | null;
  bx: number | null;
  by: number | null;
  bz: number | null;
  incDeg: number | null;
  aziDeg: number | null;
  toolfaceDeg: number | null;
  nearBitIncDeg: number | null;
  qualityFlags: number;
  /** Stable key used for idempotent upsert within a session */
  dedupKey: string;
  provenanceJson: string;
}

/**
 * Survey-oriented view on one or more canonical rows.
 * Depth variants are stored separately; do not collapse operationally.
 */
export interface SurveyStation {
  id: string;
  sessionId: string;
  stationIndex: number;
  /** Primary canonical row for this station (e.g. row holding inc/azi or G/B) */
  anchorCanonicalRowId: string;
  eventTimeMs: number;
  /** Transmitted / decoded survey MD if known (often bit depth at survey minus tool lead is applied downstream) */
  nominalSurveyDepthM: number | null;
  /** Depth sampled at last pump-off before survey when derivable */
  prePumpsOnDepthM: number | null;
  /** Depth at first survey component in a multi-packet station */
  firstComponentDepthM: number | null;
  incDeg: number | null;
  aziDeg: number | null;
  toolfaceDeg: number | null;
  gx: number | null;
  gy: number | null;
  gz: number | null;
  bx: number | null;
  by: number | null;
  bz: number | null;
  qualityFlags: number;
  provenanceJson: string;
}

export interface SurveyComponent {
  id: string;
  surveyStationId: string;
  componentIndex: number;
  canonicalRowId: string;
  role: string | null;
}

export interface DepthEvent {
  id: string;
  sessionId: string;
  canonicalRowId: string | null;
  kind: "bit_depth" | "hole_depth" | "block" | "other";
  depthM: number;
  eventTimeMs: number;
  note: string | null;
}

export type RejectionStage =
  | "parse"
  | "sanitise"
  | "validate"
  | "dedupe"
  | "filter_irrelevant"
  | "ordering";

export interface RejectedRecord {
  id: string;
  sessionId: string;
  sourceRecordId: string | null;
  stage: RejectionStage;
  reasonCode: string;
  detail: string | null;
  rawSnippet: string | null;
  createdAtMs: number;
}

export interface ValidationIssue {
  id: string;
  sessionId: string;
  canonicalRowId: string | null;
  severity: "info" | "warn" | "error";
  code: string;
  message: string;
  createdAtMs: number;
}

/** Payload passed from persistence to the compute pipeline (compat with existing RawRow). */
export interface PipelineInputRow {
  canonicalRowId: string;
  sessionId: string;
  rowIndex: number;
  timestamp: string;
  holeDepthM: number | null;
  bitDepthM: number | null;
  ropMPerHr: number | null;
  rpm: number | null;
  torque: number | null;
  pumpRate1Lpm: number | null;
  pumpRate2Lpm: number | null;
  pumpRate3Lpm: number | null;
  pumpRateTotalLpm: number | null;
  gx: number | null;
  gy: number | null;
  gz: number | null;
  bx: number | null;
  by: number | null;
  bz: number | null;
  incDeg: number | null;
  aziDeg: number | null;
  toolfaceDeg: number | null;
  nearBitIncDeg: number | null;
  source: "csv" | "wits";
}

export interface IngestPipelineResult {
  session: IngestSession;
  insertedCanonicalRows: number;
  rejectedCount: number;
  surveyStationsInserted: number;
}

export interface IngestEngineConfig {
  /** Bump when filtering or normalisation rules change (reprocessing). */
  ingestRulesVersion: number;
}
