/**
 * Adapter: RawRow / WITS → Go NormalizeFrameIn; NormalizedFrameOut → CanonicalTelemetryRow.
 * Cleaning rules live in Go (ingest.Processor); this file is mapping only.
 */
import { parseRowTimeMs } from "../compute/bhaSurvey";
import type {
  NormalizeChannelSample,
  NormalizeFrameIn,
  NormalizedFrameOut
} from "../compute/bridgeClient";
import type { RawRow } from "../data/types";
import type { CanonicalTelemetryRow, IngestSourceType } from "./canonicalTypes";

const KNOWN_FIELDS: Array<[keyof RawRow, string]> = [
  ["bitDepthM", "bitDepthM"],
  ["holeDepthM", "holeDepthM"],
  ["ropMPerHr", "ropMPerHr"],
  ["rpm", "rpm"],
  ["torque", "torque"],
  ["pumpRate1Lpm", "pumpRate1Lpm"],
  ["pumpRate2Lpm", "pumpRate2Lpm"],
  ["pumpRate3Lpm", "pumpRate3Lpm"],
  ["pumpRateTotalLpm", "pumpRateTotalLpm"],
  ["gx", "gx"],
  ["gy", "gy"],
  ["gz", "gz"],
  ["bx", "bx"],
  ["by", "by"],
  ["bz", "bz"],
  ["incDeg", "incDeg"],
  ["aziDeg", "aziDeg"],
  ["toolfaceDeg", "toolfaceDeg"],
  ["nearBitIncDeg", "nearBitIncDeg"]
];

function pushIfNumber(channels: Array<{ id: string; value: number }>, id: string, v: number | null | undefined): void {
  if (v === null || v === undefined) return;
  if (!Number.isFinite(v)) return;
  channels.push({ id, value: v });
}

export function rawRowToNormalizeFrame(
  row: RawRow,
  opts: {
    sourceOrdinal: number;
    sourceType: IngestSourceType;
    receiveTimeMs: number;
    sessionStartedAtMs: number;
  }
): NormalizeFrameIn {
  const tsRaw = row.timestamp.trim();
  const eventTimeMs = parseRowTimeMs(row.timestamp, row.rowIndex);
  const timestampFallback = tsRaw === "" || !Number.isFinite(Date.parse(tsRaw));
  const channels: Array<{ id: string; value: number }> = [];
  for (const [field, id] of KNOWN_FIELDS) {
    pushIfNumber(channels, id, row[field] as number | null);
  }
  return {
    eventTimeMs,
    receiveTimeMs: opts.receiveTimeMs,
    sourceOrdinal: opts.sourceOrdinal,
    sourceType: opts.sourceType,
    sessionStartedAtMs: opts.sessionStartedAtMs,
    timestampDisplay: tsRaw || new Date(eventTimeMs).toISOString(),
    timestampFallback,
    channels
  };
}

function sampleMap(channels: NormalizeChannelSample[]): Map<string, NormalizeChannelSample> {
  const m = new Map<string, NormalizeChannelSample>();
  for (const c of channels) {
    m.set(c.id, c);
  }
  return m;
}

function presentValue(m: Map<string, NormalizeChannelSample>, id: string): number | null {
  const s = m.get(id);
  if (!s || !s.present) return null;
  return s.value;
}

export function normalizedFrameToCanonical(
  frame: NormalizedFrameOut,
  opts: {
    id: string;
    sessionId: string;
    sourceRecordId: string | null;
    ingestTimeMs: number;
    sequenceIndex: number;
    originalTimestampRaw: string | null;
  }
): CanonicalTelemetryRow {
  const m = sampleMap(frame.channels);
  const channelMeta: Record<string, { observedAtMs: number; ageMs: number; quality: string }> = {};
  for (const c of frame.channels) {
    channelMeta[c.id] = { observedAtMs: c.observedAtMs, ageMs: c.ageMs, quality: c.quality };
  }
  const provenance = {
    sourceOrdinal: frame.sourceOrdinal,
    mappingVersion: 1,
    channelMeta
  };
  return {
    id: opts.id,
    sessionId: opts.sessionId,
    sequenceIndex: opts.sequenceIndex,
    sourceType: frame.sourceType === "csv" ? "csv" : "wits_tcp",
    sourceRecordId: opts.sourceRecordId,
    eventTimeMs: frame.eventTimeMs,
    receiveTimeMs: frame.receiveTimeMs,
    ingestTimeMs: opts.ingestTimeMs,
    timestampDisplay: frame.timestampDisplay,
    originalTimestampRaw: opts.originalTimestampRaw,
    bitDepthM: presentValue(m, "bitDepthM"),
    holeDepthM: presentValue(m, "holeDepthM"),
    blockPositionM: null,
    hookloadKn: null,
    ropMPerHr: presentValue(m, "ropMPerHr"),
    rpm: presentValue(m, "rpm"),
    torque: presentValue(m, "torque"),
    pumpRate1Lpm: presentValue(m, "pumpRate1Lpm"),
    pumpRate2Lpm: presentValue(m, "pumpRate2Lpm"),
    pumpRate3Lpm: presentValue(m, "pumpRate3Lpm"),
    pumpRateTotalLpm: presentValue(m, "pumpRateTotalLpm"),
    sppKpa: null,
    wobKn: null,
    gx: presentValue(m, "gx"),
    gy: presentValue(m, "gy"),
    gz: presentValue(m, "gz"),
    bx: presentValue(m, "bx"),
    by: presentValue(m, "by"),
    bz: presentValue(m, "bz"),
    incDeg: presentValue(m, "incDeg"),
    aziDeg: presentValue(m, "aziDeg"),
    toolfaceDeg: presentValue(m, "toolfaceDeg"),
    nearBitIncDeg: presentValue(m, "nearBitIncDeg"),
    qualityFlags: frame.qualityFlags,
    dedupKey: frame.dedupKey,
    provenanceJson: JSON.stringify(provenance)
  };
}
