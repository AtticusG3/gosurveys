import { describe, expect, it, vi } from "vitest";
import { processRows } from "../compute/pipeline";
import { defaultSettings } from "../settings/defaults";
import type { AppSettings, RawRow } from "../data/types";

vi.mock("../compute/bridgeClient", () => ({
  computeMwdBatch: vi.fn(async () => ({ results: [], errors: [] })),
  recalcChainFromAnchor: vi.fn(async () => [])
}));

function row(rowIndex: number, patch: Partial<RawRow>): RawRow {
  return {
    rowIndex,
    timestamp: `t${rowIndex}`,
    holeDepthM: 1000,
    bitDepthM: 998,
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
    incDeg: null,
    aziDeg: null,
    toolfaceDeg: null,
    nearBitIncDeg: null,
    source: "csv",
    ...patch
  };
}

function telemetryOnlySettings(): AppSettings {
  return {
    ...defaultSettings,
    enableRawSensorSurveys: false,
    enableFallbackSurveys: false,
    bitLeadM: 0
  };
}

describe("rig state classification", () => {
  it("classifies drilling, tripping, circulating and out-of-hole rows", async () => {
    const settings = telemetryOnlySettings();
    const rows: RawRow[] = [
      row(0, { holeDepthM: 1000, bitDepthM: 999.2, rpm: 110, ropMPerHr: 24, pumpRateTotalLpm: 1800, torque: 8 }),
      row(1, { holeDepthM: 1000, bitDepthM: 998.8, rpm: 8, ropMPerHr: 7, pumpRateTotalLpm: 1600, torque: 5 }),
      row(2, { holeDepthM: 1000, bitDepthM: 996.8, rpm: 0, ropMPerHr: 0, pumpRateTotalLpm: 0 }),
      row(3, { holeDepthM: 1000, bitDepthM: 996.8, rpm: 0, ropMPerHr: 0, pumpRateTotalLpm: 1200 }),
      row(4, { holeDepthM: 1000, bitDepthM: 1.5, rpm: 0, ropMPerHr: 0, pumpRateTotalLpm: 0 })
    ];

    const result = await processRows(settings, rows);

    expect(result.rows[0].rigState).toBe("DRILLING");
    expect(result.rows[0].rigSubState).toBe("ROTARY_DRILLING");

    expect(result.rows[1].rigState).toBe("DRILLING");
    expect(result.rows[1].rigSubState).toBe("SLIDE_DRILLING");

    expect(result.rows[2].rigState).toBe("TRIPPING");
    expect(result.rows[2].rigSubState).toBe("TRIP_OUT");

    expect(result.rows[3].rigState).toBe("CIRCULATING");
    expect(result.rows[3].rigSubState).toBe("CIRCULATE_OFF_BOTTOM");

    expect(result.rows[4].rigState).toBe("OUT_OF_HOLE");
    expect(result.rows[4].rigSubState).toBe("OOH_STANDBY");
  });
});
