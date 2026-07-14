import { describe, expect, it } from "vitest";
import { normalizedFrameToCanonical, rawRowToNormalizeFrame } from "../ingest/goNormalizeAdapter";
import type { NormalizedFrameOut } from "../compute/bridgeClient";
import type { RawRow } from "../data/types";

function baseRow(partial: Partial<RawRow> = {}): RawRow {
  return {
    rowIndex: 0,
    timestamp: "2025-03-15T01:00:00.000Z",
    holeDepthM: 100,
    bitDepthM: 99,
    ropMPerHr: null,
    rpm: 60,
    torque: null,
    pumpRate1Lpm: null,
    pumpRate2Lpm: null,
    pumpRate3Lpm: null,
    pumpRateTotalLpm: null,
    gx: null,
    gy: null,
    gz: null,
    bx: null,
    by: null,
    bz: null,
    incDeg: null,
    aziDeg: null,
    toolfaceDeg: 12,
    nearBitIncDeg: 45,
    source: "csv",
    ...partial
  };
}

describe("goNormalizeAdapter", () => {
  it("includes near-bit and toolface in normalize frames", () => {
    const frame = rawRowToNormalizeFrame(baseRow(), {
      sourceOrdinal: 1,
      sourceType: "csv",
      receiveTimeMs: 1,
      sessionStartedAtMs: 1
    });
    const ids = frame.channels.map((c) => c.id);
    expect(ids).toContain("nearBitIncDeg");
    expect(ids).toContain("toolfaceDeg");
    expect(ids).toContain("bitDepthM");
  });

  it("preserves near-bit from Go normalized frames into canonical rows", () => {
    const out: NormalizedFrameOut = {
      eventTimeMs: 1000,
      receiveTimeMs: 1000,
      sourceOrdinal: 1,
      sourceType: "csv",
      timestampDisplay: "t",
      dedupKey: "csv|ord:1|v1",
      qualityFlags: 0,
      channels: [
        { id: "bitDepthM", value: 10, present: true, observedAtMs: 1000, ageMs: 0, quality: "FRESH" },
        { id: "nearBitIncDeg", value: 33, present: true, observedAtMs: 1000, ageMs: 0, quality: "FRESH" }
      ]
    };
    const row = normalizedFrameToCanonical(out, {
      id: "ct1",
      sessionId: "s1",
      sourceRecordId: null,
      ingestTimeMs: 1000,
      sequenceIndex: 0,
      originalTimestampRaw: null
    });
    expect(row.nearBitIncDeg).toBe(33);
    expect(row.bitDepthM).toBe(10);
    const prov = JSON.parse(row.provenanceJson) as { channelMeta: Record<string, { quality: string }> };
    expect(prov.channelMeta.nearBitIncDeg.quality).toBe("FRESH");
  });
});
