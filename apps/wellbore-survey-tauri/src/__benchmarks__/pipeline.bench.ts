import { bench, vi } from "vitest";
import { defaultSettings } from "../settings/defaults";
import type { AppSettings, RawRow } from "../data/types";

const gate = {
  mode: "advisory" as const,
  allowSucop: true,
  nextState: "DISABLED" as const,
  observability: 0,
  predictedAxial: 0,
  hasTotalFieldError: false,
  totalFieldError: 0,
  hasAxialFieldError: false,
  axialFieldError: 0,
  reasons: [] as string[],
  disagreesLegacy: false
};

vi.mock("../compute/bridgeClient", () => ({
  projectAheadBatch: vi.fn(async (_settings: unknown, items: unknown[]) =>
    items.map(() => ({ primary: { methodId: "tangent", state: null, confidence: {} }, alternates: [] }))),
  computeMwdBatch: vi.fn(async (_settings: unknown, rows: unknown[]) => ({
    results: (rows as unknown[]).map(() => ({
      tfDeg: 45,
      incDeg: 12,
      aziDeg: 33,
      gate,
      bzCorrApplied: false
    })),
    errors: [] as string[]
  })),
  recalcChainFromAnchor: vi.fn(
    async (
      _settings: unknown,
      stations: Array<{ md: number; inc: number; azi: number }>,
      anchor: { md: number; tvd: number; ns: number; ew: number; vSec: number }
    ) =>
      stations.map((s) => {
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
      })
  )
}));

import { processRows } from "../compute/pipeline";

function sensorRow(i: number, md: number): RawRow {
  return {
    rowIndex: i,
    timestamp: `t${i}`,
    holeDepthM: md + 0.5,
    bitDepthM: md,
    ropMPerHr: 12,
    rpm: 90,
    torque: 5,
    pumpRate1Lpm: 3000,
    pumpRate2Lpm: null,
    pumpRate3Lpm: null,
    pumpRateTotalLpm: null,
    gx: 0.02 + i * 1e-6,
    gy: -0.01,
    gz: -0.99,
    bx: 0.22,
    by: 0.05,
    bz: 0.41,
    incDeg: 12 + (i % 10) * 0.05,
    aziDeg: 33,
    toolfaceDeg: null,
    nearBitIncDeg: null,
    source: "csv"
  };
}

function buildRows(n: number): RawRow[] {
  const rows: RawRow[] = [];
  let md = 100;
  for (let i = 0; i < n; i += 1) {
    md += 5;
    rows.push(sensorRow(i, md));
  }
  return rows;
}

const settingsSensor: AppSettings = {
  ...defaultSettings,
  enableRawSensorSurveys: true,
  enableFallbackSurveys: true,
  geomagnetic: {
    ...defaultSettings.geomagnetic,
    bTotal: 50000,
    dipAngleDeg: 60,
    applyAxial: true
  },
  qc: {
    ...defaultSettings.qc,
    gravToleranceMg: 500,
    magToleranceNt: 50000,
    dipToleranceDeg: 10,
    expectedGravMg: 1000
  }
};

bench(
  "e2e_ts_processRows_2000_sensor_mocked_bridge",
  async () => {
    const rows = buildRows(2000);
    await processRows(settingsSensor, rows);
  },
  { time: 1500 }
);

bench(
  "e2e_ts_processRows_500_fallback_only_mocked_bridge",
  async () => {
    const s: AppSettings = {
      ...settingsSensor,
      enableRawSensorSurveys: false,
      enableFallbackSurveys: true,
      bitLeadM: 0
    };
    const rows: RawRow[] = [];
    let md = 100;
    for (let i = 0; i < 500; i += 1) {
      md += 10;
      rows.push({
        rowIndex: i,
        timestamp: `t${i}`,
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
        incDeg: 10 + i * 0.01,
        aziDeg: 20 + i * 0.01,
        toolfaceDeg: null,
        nearBitIncDeg: null,
        source: "csv"
      });
    }
    await processRows(s, rows);
  },
  { time: 1500 }
);
