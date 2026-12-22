/**
 * Canonical ingest model: boundaries between adapters, normalisation, and persistence.
 * Downstream compute should treat rows loaded from the store as the only telemetry input.
 */

export type IngestSourceType = "csv" | "wits_tcp";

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
