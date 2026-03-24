import { bench } from "vitest";
import { parseCsvToRows } from "../data/csv";
import { shouldSkipSurvey } from "../data/rules";
import { WitsFrameMergeCache, DEFAULT_WITS_MERGE_POLICY } from "../data/witsMerge";
import { defaultSettings } from "../settings/defaults";
import type { RawRow, WitsRecord } from "../data/types";

const mapping = defaultSettings.csvMapping;
const sentinels = defaultSettings.csvSentinels;

function makeCsvLines(nData: number): string {
  const header =
    `${mapping.date},${mapping.time},${mapping.holeDepthM},${mapping.bitDepthM},${mapping.gx},${mapping.gy},${mapping.gz},${mapping.bx},${mapping.by},${mapping.bz},${mapping.inclinationDeg},${mapping.azimuthDeg}\n`;
  let body = "";
  for (let i = 0; i < nData; i += 1) {
    const md = 100 + i * 2;
    body += `2024/01/01,12:00:0${i % 10},${md + 1},${md},0.02,-0.01,-0.99,0.22,0.05,0.41,12.5,33.0\n`;
  }
  return header + body;
}

const csv10k = makeCsvLines(10_000);

bench(
  "csv_parseCsvToRows_10000_lines",
  () => {
    parseCsvToRows(csv10k, mapping, sentinels);
  },
  { time: 2000 }
);

const surveyRows: RawRow[] = Array.from({ length: 5000 }, (_, i) => ({
  rowIndex: i,
  timestamp: "t",
  holeDepthM: 100,
  bitDepthM: 100,
  ropMPerHr: null,
  rpm: null,
  torque: null,
  pumpRate1Lpm: null,
  pumpRate2Lpm: null,
  pumpRate3Lpm: null,
  pumpRateTotalLpm: null,
  gx: 0.1 + i * 1e-9,
  gy: 0.2,
  gz: 0.95,
  bx: 0.2,
  by: 0.1,
  bz: 0.4,
  incDeg: 10,
  aziDeg: 20,
  toolfaceDeg: null,
  nearBitIncDeg: null,
  source: "csv" as const
}));

bench(
  "rules_shouldSkipSurvey_scan_5000",
  () => {
    let prev: RawRow | null = null;
    for (const r of surveyRows) {
      shouldSkipSurvey(r, prev);
      prev = r;
    }
  },
  { time: 1500 }
);

const witsPolicy = DEFAULT_WITS_MERGE_POLICY;
const witsMappings = defaultSettings.witsMappings;

bench(
  "wits_merge_ingest_2000_frames",
  () => {
    const cache = new WitsFrameMergeCache(witsPolicy);
    let flushed = 0;
    for (let i = 0; i < 2000; i += 1) {
      const recs: WitsRecord[] = [
        { recordId: "0230", value: String(1000 + i) },
        { recordId: "1201", value: "0.02" },
        { recordId: "1202", value: "-0.01" },
        { recordId: "1203", value: "-0.99" },
        { recordId: "1211", value: "0.22" },
        { recordId: "1212", value: "0.05" },
        { recordId: "1213", value: "0.41" }
      ];
      const out = cache.ingest(recs, i * 1000, witsMappings, sentinels);
      flushed += out.length;
    }
    if (flushed === 0) {
      throw new Error("expected some flushes");
    }
  },
  { time: 2000 }
);
