/**
 * Store ↔ pipeline mapping helpers.
 * Causal cleaning / LKG / dedupe live in Go (`ingest` package via /api/normalize-batch).
 * Prefer goNormalizeAdapter.ts for RawRow → NormalizeFrameIn.
 */
import type { RawRow } from "../data/types";
import type { CanonicalTelemetryRow } from "./canonicalTypes";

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

export function canonicalToPipelineInput(
  row: CanonicalTelemetryRow,
  rowIndex: number
): import("./canonicalTypes").PipelineInputRow {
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
