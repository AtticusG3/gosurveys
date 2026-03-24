import { describe, expect, it, vi } from "vitest";
import { processRows } from "../compute/pipeline";
import { defaultSettings } from "../settings/defaults";
import type { AppSettings, RawRow } from "../data/types";

vi.mock("../compute/bridgeClient", () => ({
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

function row(rowIndex: number, md: number, incDeg: number, aziDeg: number): RawRow {
  return {
    rowIndex,
    timestamp: `t${rowIndex}`,
    holeDepthM: md + 0.5,
    bitDepthM: md,
    ropMPerHr: 1,
    rpm: 90,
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
    incDeg,
    aziDeg,
    toolfaceDeg: null,
    nearBitIncDeg: null,
    source: "csv"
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

describe("sidetrack probe promotion", () => {
  it("blocks sidetrack start when bit is not within 13m of hole depth", async () => {
    const settings = fallbackOnlySettings();
    const rows: RawRow[] = [
      row(0, 100, 10.00, 20.00),
      row(1, 150, 10.10, 20.10),
      row(2, 200, 10.20, 20.20),
      row(3, 250, 10.30, 20.30),
      row(4, 300, 10.40, 20.40),
      row(5, 280, 10.41, 20.41),
      row(6, 282, 10.42, 20.42),
      row(7, 284, 10.43, 20.43),
      row(8, 286, 10.44, 20.44),
      row(9, 288, 10.45, 20.45)
    ];
    rows[5].holeDepthM = rows[5].bitDepthM! + 40;
    rows[6].holeDepthM = rows[6].bitDepthM! + 40;
    rows[7].holeDepthM = rows[7].bitDepthM! + 40;
    rows[8].holeDepthM = rows[8].bitDepthM! + 40;
    rows[9].holeDepthM = rows[9].bitDepthM! + 40;

    const result = await processRows(settings, rows);
    const acceptedSidetracks = new Set(result.rows.filter((r) => r.surveyAccepted).map((r) => r.sidetrackId));

    expect(acceptedSidetracks).toEqual(new Set([0]));
    expect(result.rows.some((r) => r.surveyAccepted && r.sidetrackId > 0)).toBe(false);
  });

  it("promotes a new sidetrack when start gate is satisfied", async () => {
    const settings = fallbackOnlySettings();
    const rows: RawRow[] = [
      row(0, 100, 10.00, 20.00),
      row(1, 150, 10.10, 20.10),
      row(2, 200, 10.20, 20.20),
      row(3, 250, 10.30, 20.30),
      row(4, 300, 10.40, 20.40),
      row(5, 320, 10.50, 20.50),
      row(6, 260, 14.00, 25.00),
      row(7, 264, 14.20, 25.20),
      row(8, 268, 14.40, 25.40),
      row(9, 272, 14.60, 25.60),
      row(10, 276, 14.80, 25.80),
      row(11, 280, 15.00, 26.00)
    ];

    const result = await processRows(settings, rows);
    const st1Rows = result.rows.filter((r) => r.surveyAccepted && r.sidetrackId === 1);

    expect(st1Rows.length).toBeGreaterThanOrEqual(3);
    expect(st1Rows.some((r) => r.tieOnRowIdx === null)).toBe(false);
    expect(st1Rows.some((r) => r.isSidetrackKickoff)).toBe(true);
  });

  it("promotes deep rewind drilling restart even before strong divergence", async () => {
    const settings = fallbackOnlySettings();
    const rows: RawRow[] = [
      row(0, 700, 8.00, 15.00),
      row(1, 760, 8.10, 15.10),
      row(2, 820, 8.20, 15.20),
      row(3, 880, 8.30, 15.30),
      row(4, 940, 8.40, 15.40),
      row(5, 1000, 8.50, 15.50),
      row(6, 1060, 8.60, 15.60),
      row(7, 1120, 8.70, 15.70),
      row(8, 1180, 8.80, 15.80),
      row(9, 850, 8.81, 15.81),
      row(10, 854, 8.82, 15.82),
      row(11, 858, 8.83, 15.83),
      row(12, 862, 8.84, 15.84)
    ];

    const result = await processRows(settings, rows);
    const acceptedRestartRows = result.rows.filter((r) => r.surveyAccepted && r.rowIndex >= 9);

    expect(acceptedRestartRows.length).toBeGreaterThan(0);
    expect(acceptedRestartRows.some((r) => r.sidetrackId === 1)).toBe(true);
    expect(acceptedRestartRows.some((r) => r.tieOnRowIdx === null)).toBe(false);
  });

  it("blocks sidetrack start while tripping", async () => {
    const settings = fallbackOnlySettings();
    const rows: RawRow[] = [
      row(0, 700, 8.00, 15.00),
      row(1, 760, 8.10, 15.10),
      row(2, 820, 8.20, 15.20),
      row(3, 880, 8.30, 15.30),
      row(4, 940, 8.40, 15.40),
      row(5, 1000, 8.50, 15.50),
      row(6, 1060, 8.60, 15.60),
      row(7, 1120, 8.70, 15.70),
      row(8, 1180, 8.80, 15.80),
      row(9, 850, 8.81, 15.81),
      row(10, 854, 8.82, 15.82),
      row(11, 858, 8.83, 15.83),
      row(12, 862, 8.84, 15.84)
    ];
    rows[9].ropMPerHr = 0;
    rows[10].ropMPerHr = 0;
    rows[11].ropMPerHr = 0;
    rows[12].ropMPerHr = 0;
    rows[9].rpm = 0;
    rows[10].rpm = 0;
    rows[11].rpm = 0;
    rows[12].rpm = 0;
    rows[9].holeDepthM = rows[9].bitDepthM! + 5;
    rows[10].holeDepthM = rows[10].bitDepthM! + 5;
    rows[11].holeDepthM = rows[11].bitDepthM! + 5;
    rows[12].holeDepthM = rows[12].bitDepthM! + 5;

    const result = await processRows(settings, rows);
    expect(result.rows.some((r) => r.surveyAccepted && r.sidetrackId > 0)).toBe(false);
  });

  it("resolves tie-on from ancestor sidetrack when current branch is too shallow", async () => {
    const settings = fallbackOnlySettings();
    const rows: RawRow[] = [
      row(0, 100, 9.0, 20.0),
      row(1, 150, 9.1, 20.1),
      row(2, 200, 9.2, 20.2),
      row(3, 250, 9.3, 20.3),
      row(4, 300, 9.4, 20.4),
      row(5, 260, 9.5, 20.5),
      row(6, 264, 9.6, 20.6),
      row(7, 268, 9.7, 20.7),
      row(8, 320, 10.2, 21.2),
      row(9, 340, 10.3, 21.3),
      row(10, 180, 9.8, 20.8),
      row(11, 184, 9.9, 20.9),
      row(12, 188, 10.0, 21.0)
    ];

    const result = await processRows(settings, rows);
    const st2Rows = result.rows.filter((r) => r.surveyAccepted && r.sidetrackId === 2);

    expect(st2Rows.length).toBeGreaterThan(0);
    expect(st2Rows.some((r) => r.tieOnRowIdx === null)).toBe(false);
  });
});
