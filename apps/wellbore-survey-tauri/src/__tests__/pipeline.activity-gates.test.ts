import { describe, expect, it, vi } from "vitest";
import { processRows } from "../compute/pipeline";
import { defaultSettings } from "../settings/defaults";
import type { AppSettings, RawRow } from "../data/types";

vi.mock("../compute/bridgeClient", () => ({
  projectAheadBatch: vi.fn(async (_settings: unknown, items: unknown[]) =>
    items.map(() => ({ primary: { methodId: "tangent", state: null, confidence: {} }, alternates: [] }))),
  computeMwdBatch: vi.fn(async () => ({ results: [], errors: [] })),
  recalcChainFromAnchor: vi.fn(async (_settings: unknown, stations: Array<{ md: number; inc: number; azi: number }>, anchor: {
    md: number;
    tvd: number;
    ns: number;
    ew: number;
    vSec: number;
  }) => stations.map((s) => {
    const dMd = s.md - anchor.md;
    return {
      md: s.md,
      inc: s.inc,
      azi: s.azi,
      tvd: anchor.tvd + dMd * 0.9,
      ns: anchor.ns + dMd * 0.1,
      ew: anchor.ew + dMd * 0.1,
      vSec: anchor.vSec + dMd * 0.1
    };
  }))
}));

function row(rowIndex: number, patch: Partial<RawRow>): RawRow {
  return {
    rowIndex,
    timestamp: `t${rowIndex}`,
    holeDepthM: 1000,
    bitDepthM: 999,
    ropMPerHr: 0,
    rpm: 0,
    torque: 0,
    pumpRate1Lpm: 0,
    pumpRate2Lpm: 0,
    pumpRate3Lpm: 0,
    pumpRateTotalLpm: 0,
    gx: null,
    gy: null,
    gz: null,
    bx: null,
    by: null,
    bz: null,
    incDeg: 10,
    aziDeg: 20,
    toolfaceDeg: null,
    nearBitIncDeg: null,
    source: "csv",
    ...patch
  };
}

function fallbackOnlySettings(): AppSettings {
  return {
    ...defaultSettings,
    enableRawSensorSurveys: false,
    enableFallbackSurveys: true,
    bitLeadM: 0
  };
}

describe("activity gates", () => {
  it("projects only while drilling and blocks surveys in tripping/out-of-hole", async () => {
    const settings = fallbackOnlySettings();
    const rows: RawRow[] = [
      row(0, { bitDepthM: 100, holeDepthM: 100.5, ropMPerHr: 20, rpm: 110, incDeg: 10.0, aziDeg: 20.0 }),
      row(1, { bitDepthM: 101, holeDepthM: 101.5, ropMPerHr: 18, rpm: 100, incDeg: 10.0, aziDeg: 20.0 }),
      row(2, { bitDepthM: 102, holeDepthM: 110, ropMPerHr: 0, rpm: 0, incDeg: 11.0, aziDeg: 21.0 })
    ];

    const result = await processRows(settings, rows);

    expect(result.rows[0].rigState).toBe("DRILLING");
    expect(result.rows[0].surveyAccepted).toBe(true);

    expect(result.rows[1].rigState).toBe("DRILLING");
    expect(result.rows[1].isProjection).toBe(true);

    expect(result.rows[2].rigState).toBe("TRIPPING");
    expect(result.rows[2].surveyAccepted).toBe(false);
    expect(result.rows[2].skipReason).toBe("rig_state_gated");
    expect(result.rows[2].isProjection).toBe(false);
  });
});
