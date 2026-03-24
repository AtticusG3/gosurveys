import { describe, expect, it, vi } from "vitest";
import type { ComputedRow } from "../data/types";
import { processRows } from "../compute/pipeline";
import { buildRecalcLevels, serializeSidetrackTopology, type SidetrackMetaMap } from "../compute/recalcLevels";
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

function stubOut(sidetrackByRowIndex: number[]): ComputedRow[] {
  return sidetrackByRowIndex.map((sidetrackId) => ({ sidetrackId } as ComputedRow));
}

describe("buildRecalcLevels", () => {
  it("returns linear levels for a chain ST0 -> ST1 -> ST2", () => {
    const out = stubOut([0, 1, 2]);
    const meta: SidetrackMetaMap = new Map([
      [0, { tieOnRowIdx: null, parentSidetrackId: null, kickoffMd: null }],
      [1, { tieOnRowIdx: 0, parentSidetrackId: 0, kickoffMd: null }],
      [2, { tieOnRowIdx: 1, parentSidetrackId: 1, kickoffMd: null }]
    ]);
    const surveys = new Map([
      [0, [{ rowIdx: 0 }]],
      [1, [{ rowIdx: 1 }]],
      [2, [{ rowIdx: 2 }]]
    ]);
    expect(buildRecalcLevels(out, meta, surveys)).toEqual([[0], [1], [2]]);
  });

  it("returns sibling parallel levels ST0 -> ST2 then ST3 and ST4 together", () => {
    const out = stubOut(Array(20).fill(0));
    out[10] = { sidetrackId: 2 } as ComputedRow;
    out[11] = { sidetrackId: 2 } as ComputedRow;
    const meta: SidetrackMetaMap = new Map([
      [0, { tieOnRowIdx: null, parentSidetrackId: null, kickoffMd: null }],
      [2, { tieOnRowIdx: 0, parentSidetrackId: 0, kickoffMd: null }],
      [3, { tieOnRowIdx: 10, parentSidetrackId: 2, kickoffMd: null }],
      [4, { tieOnRowIdx: 11, parentSidetrackId: 2, kickoffMd: null }]
    ]);
    const surveys = new Map([
      [0, [{ rowIdx: 0 }]],
      [2, [{ rowIdx: 2 }]],
      [3, [{ rowIdx: 3 }]],
      [4, [{ rowIdx: 4 }]]
    ]);
    expect(buildRecalcLevels(out, meta, surveys)).toEqual([[0], [2], [3, 4]]);
  });

  it("returns null when tie-on row index is missing for s > 0", () => {
    const out = stubOut([0]);
    const meta: SidetrackMetaMap = new Map([
      [0, { tieOnRowIdx: null, parentSidetrackId: null, kickoffMd: null }],
      [1, { tieOnRowIdx: null, parentSidetrackId: 0, kickoffMd: null }]
    ]);
    const surveys = new Map([
      [0, [{ rowIdx: 0 }]],
      [1, [{ rowIdx: 1 }]]
    ]);
    expect(buildRecalcLevels(out, meta, surveys)).toBeNull();
  });

  it("returns null when tie-on owner equals own sidetrack id", () => {
    const out = stubOut([0, 1]);
    out[1].sidetrackId = 1;
    const meta: SidetrackMetaMap = new Map([
      [0, { tieOnRowIdx: null, parentSidetrackId: null, kickoffMd: null }],
      [1, { tieOnRowIdx: 1, parentSidetrackId: 0, kickoffMd: null }]
    ]);
    const surveys = new Map([
      [0, [{ rowIdx: 0 }]],
      [1, [{ rowIdx: 1 }]]
    ]);
    expect(buildRecalcLevels(out, meta, surveys)).toBeNull();
  });
});

describe("serializeSidetrackTopology", () => {
  it("is stable for ordering and content", () => {
    const meta: SidetrackMetaMap = new Map([
      [0, { tieOnRowIdx: null, parentSidetrackId: null, kickoffMd: null }],
      [1, { tieOnRowIdx: 0, parentSidetrackId: 0, kickoffMd: 1 }]
    ]);
    const surveys = new Map([
      [0, [{ rowIdx: 0 }, { rowIdx: 1 }]],
      [1, [{ rowIdx: 5 }]]
    ]);
    const a = serializeSidetrackTopology(meta, surveys);
    const b = serializeSidetrackTopology(meta, surveys);
    expect(a).toBe(b);
    expect(a).toContain("0:null:null:2:0,1");
    expect(a).toContain("1:0:0:1:5");
  });
});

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

describe("processRows parallel vs sequential recalc parity", () => {
  it("matches with mocked bridge when sidetracks are present", async () => {
    const settings = fallbackOnlySettings();
    const rows: RawRow[] = [
      row(0, 100, 10.0, 20.0),
      row(1, 150, 10.1, 20.1),
      row(2, 200, 10.2, 20.2),
      row(3, 250, 10.3, 20.3),
      row(4, 300, 10.4, 20.4),
      row(5, 320, 10.5, 20.5),
      row(6, 260, 14.0, 25.0),
      row(7, 262, 14.1, 25.1),
      row(8, 264, 14.2, 25.2)
    ];
    rows[6].holeDepthM = rows[6].bitDepthM! + 40;
    rows[7].holeDepthM = rows[7].bitDepthM! + 40;
    rows[8].holeDepthM = rows[8].bitDepthM! + 40;

    const parallel = await processRows(settings, rows);
    const sequential = await processRows(settings, rows, { forceSequentialRecalc: true });
    expect(parallel.rows).toEqual(sequential.rows);
    expect(parallel.errors).toEqual(sequential.errors);
  });
});
