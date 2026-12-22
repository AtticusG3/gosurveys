import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computeMwdBatch } from "../compute/bridgeClient";
import { processRows } from "../compute/pipeline";
import { parseRowTimeMs } from "../compute/bhaSurvey";
import { parseCsvToRows } from "../data/csv";
import type { AppSettings, RawRow } from "../data/types";
import { mapWitsFrameToRow } from "../data/wits";
import { defaultSettings } from "../settings/defaults";

const read = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

/** Stand-in for the Go bridge: records what the app sends and answers in the bridge's own JSON shape. */
function fakeBridge(gate: Record<string, unknown> = {}) {
  const sent: Record<string, any[]> = {};
  vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
    const path = new URL(url).pathname;
    const body = JSON.parse(init.body);
    (sent[path] ??= []).push(body);
    const reply =
      path === "/api/recalc-chain"
        ? { stations: body.stations.map((s: object) => ({ ...s, tvd: 0, ns: 0, ew: 0, vSec: 0 })) }
        : path === "/api/project-ahead-batch"
          ? { outputs: body.items.map(() => ({ primary: { methodId: "tangent", state: null, confidence: {} }, alternates: [] })) }
          : { results: body.rows.map(() => ({ toolface: 0, inc: 1, aziCorrected: 1, bzCorrApplied: false, gate })), errors: [] };
    return new Response(JSON.stringify(reply), { status: 200 });
  });
  return sent;
}

afterEach(() => vi.unstubAllGlobals());

function row(rowIndex: number, patch: Partial<RawRow>): RawRow {
  return {
    rowIndex, timestamp: `2026/03/01 00:00:${String(rowIndex).padStart(2, "0")}`,
    holeDepthM: 100, bitDepthM: 100, ropMPerHr: 20, rpm: 60, torque: null,
    pumpRate1Lpm: null, pumpRate2Lpm: null, pumpRate3Lpm: null, pumpRateTotalLpm: 900,
    gx: null, gy: null, gz: null, bx: null, by: null, bz: null,
    incDeg: 10, aziDeg: 20, toolfaceDeg: 0, nearBitIncDeg: null, source: "csv", ...patch
  };
}

describe("WITS attitude", () => {
  const frame = [
    { recordId: "1210", value: "88.5" }, { recordId: "1211", value: "-45.1" }, { recordId: "1212", value: "22.4" }
  ];
  it("reads inclination using the names the settings use", () => {
    expect(mapWitsFrameToRow(frame, defaultSettings.witsMappings, 0, []).incDeg).toBe(88.5);
  });
  it("never reads a magnetic sensor as azimuth or toolface, even with older saved settings", () => {
    const saved = [
      { internalField: "bx", recordId: "1211" }, { internalField: "by", recordId: "1212" },
      { internalField: "azimuthDeg", recordId: "1211" }, { internalField: "toolfaceDeg", recordId: "1212" }
    ];
    for (const mappings of [defaultSettings.witsMappings, saved]) {
      const r = mapWitsFrameToRow(frame, mappings, 0, []);
      expect([r.bx, r.by, r.aziDeg, r.toolfaceDeg]).toEqual([-45.1, 22.4, null, null]);
    }
  });
});

describe("CSV dates", () => {
  const timeOf = (date: string): string => {
    const [r] = parseCsvToRows(`YYYY/MM/DD,HH:MM:SS\n${date},6:05:09`, defaultSettings.csvMapping, []);
    return new Date(parseRowTimeMs(r.timestamp, 0)).toDateString();
  };
  it.each([
    ["1/03/2026", "Sun Mar 01 2026"], ["28/02/2026", "Sat Feb 28 2026"], ["13/03/2026", "Fri Mar 13 2026"],
    ["2026/03/01", "Sun Mar 01 2026"], ["2026-03-01", "Sun Mar 01 2026"], ["3/28/2026", "Sat Mar 28 2026"]
  ])("reads %s as %s", (date, want) => expect(timeOf(date)).toBe(want));
});

describe("pipeline on real-log conditions", () => {
  const settings: AppSettings = { ...defaultSettings, enableRawSensorSurveys: false };

  it("does not accept a station until both inclination and azimuth have updated", async () => {
    fakeBridge();
    const rows = [
      row(0, { bitDepthM: 100, holeDepthM: 100 }),
      row(1, { bitDepthM: 118, holeDepthM: 118, incDeg: 12 }),
      row(2, { bitDepthM: 118.2, holeDepthM: 118.2, incDeg: 12, aziDeg: 25 })
    ];
    const out = (await processRows(settings, rows)).rows;
    expect(out.filter((r) => r.surveyAccepted).map((r) => [r.incComputedDeg, r.aziComputedDeg])).toEqual([
      [expect.closeTo(10), expect.closeTo(20)], [expect.closeTo(12), expect.closeTo(25)]
    ]);
    expect(out[1].surveyAccepted).toBe(true); // at the depth the survey was taken
  });

  // As in real Pason logs: the new azimuth lands on the first row of raw sensors, which failed QC here.
  it("completes a station when its azimuth arrives with rejected raw sensors", async () => {
    fakeBridge();
    const raw = { gx: 0, gy: 0, gz: 1, bx: 0, by: 0, bz: 50, aziDeg: 25, incDeg: 12 };
    const rows = [
      row(0, {}),
      row(1, { bitDepthM: 118, holeDepthM: 118, incDeg: 12 }),
      row(2, { bitDepthM: 118.1, holeDepthM: 118.1, ...raw }),
      row(3, { bitDepthM: 121, holeDepthM: 121, incDeg: 12, aziDeg: 25 })
    ];
    const out = (await processRows(defaultSettings, rows)).rows;
    expect(out[2].skipReason).toBe("qc_out_of_range");
    expect(out.map((r) => r.surveyAccepted)).toEqual([true, true, false, false]);
    expect(out[1].aziComputedDeg).toBeCloseTo(25);
  });

  it("does not repeat an old survey deeper after the bit is reamed off bottom", async () => {
    fakeBridge();
    const rows = [
      row(0, {}),
      row(1, { bitDepthM: 118, holeDepthM: 118 }),
      row(2, { bitDepthM: 114, holeDepthM: 118, ropMPerHr: 0 }),
      row(3, { bitDepthM: 117.8, holeDepthM: 118 })
    ];
    const out = (await processRows(settings, rows)).rows;
    expect(out[2].rigState).toBe("TRIPPING");
    expect(out.map((r) => r.surveyAccepted)).toEqual([true, false, false, false]);
  });

  it("projects slides when the log has no pump or torque columns", async () => {
    fakeBridge();
    const quiet = { rpm: 0, pumpRateTotalLpm: null };
    const out = (await processRows(settings, [row(0, {}), row(1, { ...quiet, bitDepthM: 101, holeDepthM: 101 })])).rows;
    expect(out[1].rigSubState).toBe("SLIDE_DRILLING");
    expect(out[1].isProjection).toBe(true);
  });

  it("still reports on bottom to the engine when a bit lead is set", async () => {
    const sent = fakeBridge();
    const lead: AppSettings = { ...settings, bhaConfigs: [{ ...settings.bhaConfigs[0], bitLeadM: 15 }] };
    await processRows(lead, [row(0, {}), row(1, { bitDepthM: 101, holeDepthM: 101.5 })]);
    const { latest } = sent["/api/project-ahead-batch"][0].items[0].realtime;
    expect(latest.depthBitM).toBe(86);
    expect(latest.depthHoleM - latest.depthBitM).toBeCloseTo(0.5);
  });
});

describe("SUCOP gate", () => {
  it("sends limits in the solver's unit and shows results in nT", async () => {
    const sent = fakeBridge({ allowSucop: true, predictedAxial: 0.1, totalFieldError: 0.02, axialFieldError: 0.03 });
    const { results } = await computeMwdBatch(defaultSettings, [{ gx: 0, gy: 0, gz: 1, bx: 0, by: 0, bz: 0.5 }]);
    const { gate } = sent["/api/mwd-batch"][0];
    expect([gate.maxTotalFieldError, gate.minPredictedAxialField, gate.maxAxialFieldError]).toEqual([0.015, 0.09, 0.025]);
    expect(results[0]?.gate).toMatchObject({ allowSucop: true });
    expect(results[0]?.gate.predictedAxial).toBeCloseTo(10_000);
    expect(results[0]?.gate.totalFieldError).toBeCloseTo(2_000);
    expect(results[0]?.gate.axialFieldError).toBeCloseTo(3_000);
  });
});

// tauri-plugin-shell refuses a sidecar whose name differs from bundle.externalBin or lacks allow-spawn.
describe("packaged app", () => {
  it("is allowed to start the bridge it ships with", () => {
    const [bin] = JSON.parse(read("../../src-tauri/tauri.conf.json")).bundle.externalBin;
    const { permissions } = JSON.parse(read("../../src-tauri/capabilities/default.json"));
    const spawn = permissions.find((p: { identifier?: string }) => p.identifier === "shell:allow-spawn");
    expect(spawn.allow).toEqual([{ name: bin, sidecar: true, args: false }]);
    expect(read("../App.tsx")).toContain(`Command.sidecar("${bin}"`);
  });
});
