import type { RawRow } from "../data/types";
import { parseRowTimeMs } from "../compute/bhaSurvey";
import type { CanonicalTelemetryRow, IngestSourceType } from "./canonicalTypes";
import { QualityFlag } from "./canonicalTypes";
import {
  FILTER_EMPTY_TELEMETRY,
  FILTER_WITS_WARMUP_JUNK,
  NEAR_DUP_EPSILON_M,
  NEAR_DUP_TIME_WINDOW_MS,
  SANITISE_NON_FINITE,
  VALIDATE_AZI_RANGE,
  VALIDATE_DEPTH_IMPLAUSIBLE,
  VALIDATE_INC_RANGE,
  WITS_WARMUP_MS,
  aziPlausible,
  depthPlausible,
  hasAnyTelemetrySignal,
  incPlausible
} from "./filterSpec";

export interface NormaliseContext {
  sessionId: string;
  sourceRecordId: string | null;
  sourceType: IngestSourceType;
  receiveTimeMs: number;
  ingestTimeMs: number;
  /** WITS: session start for warmup filter */
  sessionStartedAtMs: number;
  /** For near-dup collapse */
  lastEmitted: { eventTimeMs: number; sig: Array<number | null> } | null;
  rulesVersion: number;
  sourceOrdinal: number;
}

export function normaliseContextForSession(
  sessionId: string,
  sourceType: IngestSourceType,
  sourceRecordId: string | null,
  receiveTimeMs: number,
  ingestTimeMs: number,
  sessionStartedAtMs: number,
  rulesVersion: number,
  sourceOrdinal: number
): NormaliseContext {
  return {
    sessionId,
    sourceRecordId,
    sourceType,
    receiveTimeMs,
    ingestTimeMs,
    sessionStartedAtMs,
    lastEmitted: null,
    rulesVersion,
    sourceOrdinal
  };
}

export interface NormaliseOutcome {
  row: CanonicalTelemetryRow | null;
  rejection: { stage: "sanitise" | "validate" | "filter_irrelevant" | "dedupe"; reasonCode: string; detail?: string } | null;
}

function finiteOrNull(n: number | null): number | null {
  if (n === null) return null;
  if (!Number.isFinite(n)) return null;
  return n;
}

function telemetryNumericSignature(r: CanonicalTelemetryRow): Array<number | null> {
  return [
    r.bitDepthM,
    r.holeDepthM,
    r.rpm,
    r.ropMPerHr,
    r.torque,
    r.pumpRateTotalLpm,
    r.pumpRate1Lpm,
    r.pumpRate2Lpm,
    r.pumpRate3Lpm,
    r.gx,
    r.gy,
    r.gz,
    r.bx,
    r.by,
    r.bz,
    r.incDeg,
    r.aziDeg,
    r.toolfaceDeg
  ];
}

function signaturesNear(a: Array<number | null>, b: Array<number | null>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    if (x === null && y === null) continue;
    if (x === null || y === null) return false;
    if (Math.abs(x - y) > NEAR_DUP_EPSILON_M) return false;
  }
  return true;
}

function buildDedupKey(ctx: NormaliseContext, row: RawRow): string {
  const kind = ctx.sourceType === "csv" ? "csv" : "wits";
  return `${kind}|ord:${ctx.sourceOrdinal}|v${ctx.rulesVersion}`;
}

export function rawRowToCanonical(ctx: NormaliseContext, row: RawRow, rowId: string): NormaliseOutcome {
  const tsRaw = row.timestamp.trim();
  const eventTimeMs = parseRowTimeMs(row.timestamp, row.rowIndex);
  let qualityFlags = 0;
  if (tsRaw === "" || !Number.isFinite(Date.parse(tsRaw))) {
    qualityFlags |= QualityFlag.TIMESTAMP_FALLBACK_INDEX;
  }

  const bitDepthM = finiteOrNull(row.bitDepthM);
  const holeDepthM = finiteOrNull(row.holeDepthM);
  const ropMPerHr = finiteOrNull(row.ropMPerHr);
  const rpm = finiteOrNull(row.rpm);
  const torque = finiteOrNull(row.torque);
  const pumpRate1Lpm = finiteOrNull(row.pumpRate1Lpm);
  const pumpRate2Lpm = finiteOrNull(row.pumpRate2Lpm);
  const pumpRate3Lpm = finiteOrNull(row.pumpRate3Lpm);
  const pumpRateTotalLpm = finiteOrNull(row.pumpRateTotalLpm);
  const gx = finiteOrNull(row.gx);
  const gy = finiteOrNull(row.gy);
  const gz = finiteOrNull(row.gz);
  const bx = finiteOrNull(row.bx);
  const by = finiteOrNull(row.by);
  const bz = finiteOrNull(row.bz);
  const incDeg = finiteOrNull(row.incDeg);
  const aziDeg = finiteOrNull(row.aziDeg);
  const toolfaceDeg = finiteOrNull(row.toolfaceDeg);

  const sanitised: RawRow = {
    ...row,
    bitDepthM,
    holeDepthM,
    ropMPerHr,
    rpm,
    torque,
    pumpRate1Lpm,
    pumpRate2Lpm,
    pumpRate3Lpm,
    pumpRateTotalLpm,
    gx,
    gy,
    gz,
    bx,
    by,
    bz,
    incDeg,
    aziDeg,
    toolfaceDeg
  };

  const nums = [
    bitDepthM,
    holeDepthM,
    ropMPerHr,
    rpm,
    torque,
    pumpRate1Lpm,
    pumpRate2Lpm,
    pumpRate3Lpm,
    pumpRateTotalLpm,
    gx,
    gy,
    gz,
    bx,
    by,
    bz,
    incDeg,
    aziDeg,
    toolfaceDeg
  ];
  for (const n of nums) {
    if (n !== null && !Number.isFinite(n)) {
      return {
        row: null,
        rejection: { stage: "sanitise", reasonCode: SANITISE_NON_FINITE, detail: "numeric_field" }
      };
    }
  }

  if (!depthPlausible(bitDepthM) || !depthPlausible(holeDepthM)) {
    return {
      row: null,
      rejection: { stage: "validate", reasonCode: VALIDATE_DEPTH_IMPLAUSIBLE }
    };
  }
  if (!incPlausible(incDeg)) {
    return { row: null, rejection: { stage: "validate", reasonCode: VALIDATE_INC_RANGE } };
  }
  if (!aziPlausible(aziDeg)) {
    return { row: null, rejection: { stage: "validate", reasonCode: VALIDATE_AZI_RANGE } };
  }

  if (!hasAnyTelemetrySignal(sanitised)) {
    return { row: null, rejection: { stage: "filter_irrelevant", reasonCode: FILTER_EMPTY_TELEMETRY } };
  }

  if (ctx.sourceType === "wits_tcp") {
    const inWarmup = ctx.receiveTimeMs - ctx.sessionStartedAtMs < WITS_WARMUP_MS;
    const pumps =
      pumpRateTotalLpm !== null || pumpRate1Lpm !== null || pumpRate2Lpm !== null || pumpRate3Lpm !== null;
    if (inWarmup && !pumps && rpm === null && ropMPerHr === null && bitDepthM === null && holeDepthM === null) {
      return { row: null, rejection: { stage: "filter_irrelevant", reasonCode: FILTER_WITS_WARMUP_JUNK } };
    }
  }

  const sig: Array<number | null> = [
    bitDepthM,
    holeDepthM,
    rpm,
    ropMPerHr,
    torque,
    pumpRateTotalLpm,
    pumpRate1Lpm,
    pumpRate2Lpm,
    pumpRate3Lpm,
    gx,
    gy,
    gz,
    bx,
    by,
    bz,
    incDeg,
    aziDeg,
    toolfaceDeg
  ];
  if (ctx.lastEmitted) {
    const dt = Math.abs(eventTimeMs - ctx.lastEmitted.eventTimeMs);
    if (dt <= NEAR_DUP_TIME_WINDOW_MS && signaturesNear(sig, ctx.lastEmitted.sig)) {
      qualityFlags |= QualityFlag.NEAR_DUPLICATE_COLLAPSED;
      return { row: null, rejection: { stage: "dedupe", reasonCode: "dedup_near_identical" } };
    }
  }

  const dedupKey = buildDedupKey(ctx, sanitised);
  const provenance = {
    sourceOrdinal: ctx.sourceOrdinal,
    mappingVersion: ctx.rulesVersion
  };

  const canonical: CanonicalTelemetryRow = {
    id: rowId,
    sessionId: ctx.sessionId,
    sequenceIndex: -1,
    sourceType: ctx.sourceType,
    sourceRecordId: ctx.sourceRecordId,
    eventTimeMs,
    receiveTimeMs: ctx.receiveTimeMs,
    ingestTimeMs: ctx.ingestTimeMs,
    timestampDisplay: tsRaw || new Date(eventTimeMs).toISOString(),
    originalTimestampRaw: ctx.sourceType === "csv" ? tsRaw || null : null,
    bitDepthM,
    holeDepthM,
    blockPositionM: null,
    hookloadKn: null,
    ropMPerHr,
    rpm,
    torque,
    pumpRate1Lpm,
    pumpRate2Lpm,
    pumpRate3Lpm,
    pumpRateTotalLpm,
    sppKpa: null,
    wobKn: null,
    gx,
    gy,
    gz,
    bx,
    by,
    bz,
    incDeg,
    aziDeg,
    toolfaceDeg,
    nearBitIncDeg: null,
    qualityFlags,
    dedupKey,
    provenanceJson: JSON.stringify(provenance)
  };

  return { row: canonical, rejection: null };
}

/** Apply near-dup state update when a row is accepted */
export function updateLastEmitted(ctx: NormaliseContext, row: CanonicalTelemetryRow): void {
  ctx.lastEmitted = {
    eventTimeMs: row.eventTimeMs,
    sig: telemetryNumericSignature(row)
  };
}

export function sortCanonicalRows(rows: CanonicalTelemetryRow[]): CanonicalTelemetryRow[] {
  return [...rows].sort((a, b) => {
    if (a.eventTimeMs !== b.eventTimeMs) return a.eventTimeMs - b.eventTimeMs;
    const oa = JSON.parse(a.provenanceJson) as { sourceOrdinal?: number };
    const ob = JSON.parse(b.provenanceJson) as { sourceOrdinal?: number };
    const sa = oa.sourceOrdinal ?? 0;
    const sb = ob.sourceOrdinal ?? 0;
    if (sa !== sb) return sa - sb;
    return a.id.localeCompare(b.id);
  });
}

export function canonicalToPipelineInput(row: CanonicalTelemetryRow, rowIndex: number): import("./canonicalTypes").PipelineInputRow {
  return {
    canonicalRowId: row.id,
    sessionId: row.sessionId,
    rowIndex,
    timestamp: row.timestampDisplay,
    holeDepthM: row.holeDepthM,
    bitDepthM: row.bitDepthM,
    ropMPerHr: row.ropMPerHr,
    rpm: row.rpm,
    torque: row.torque,
    pumpRate1Lpm: row.pumpRate1Lpm,
    pumpRate2Lpm: row.pumpRate2Lpm,
    pumpRate3Lpm: row.pumpRate3Lpm,
    pumpRateTotalLpm: row.pumpRateTotalLpm,
    gx: row.gx,
    gy: row.gy,
    gz: row.gz,
    bx: row.bx,
    by: row.by,
    bz: row.bz,
    incDeg: row.incDeg,
    aziDeg: row.aziDeg,
    toolfaceDeg: row.toolfaceDeg,
    nearBitIncDeg: row.nearBitIncDeg,
    source: row.sourceType === "csv" ? "csv" : "wits"
  };
}

export function pipelineInputToRawRow(p: import("./canonicalTypes").PipelineInputRow): RawRow {
  return {
    rowIndex: p.rowIndex,
    timestamp: p.timestamp,
    holeDepthM: p.holeDepthM,
    bitDepthM: p.bitDepthM,
    ropMPerHr: p.ropMPerHr,
    rpm: p.rpm,
    torque: p.torque,
    pumpRate1Lpm: p.pumpRate1Lpm,
    pumpRate2Lpm: p.pumpRate2Lpm,
    pumpRate3Lpm: p.pumpRate3Lpm,
    pumpRateTotalLpm: p.pumpRateTotalLpm,
    gx: p.gx,
    gy: p.gy,
    gz: p.gz,
    bx: p.bx,
    by: p.by,
    bz: p.bz,
    incDeg: p.incDeg,
    aziDeg: p.aziDeg,
    toolfaceDeg: p.toolfaceDeg,
    nearBitIncDeg: p.nearBitIncDeg,
    source: p.source
  };
}
