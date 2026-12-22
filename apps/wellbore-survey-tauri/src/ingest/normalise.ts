/**
 * Store ↔ pipeline mapping helpers.
 * Causal cleaning / LKG / dedupe live in Go (`ingest` package via /api/normalize-batch).
 * Prefer goNormalizeAdapter.ts for RawRow → NormalizeFrameIn.
 */
import type { CanonicalTelemetryRow } from "./canonicalTypes";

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
