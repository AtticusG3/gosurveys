import type { RawRow, WitsMappingRow, WitsRecord } from "./types";

export function parseWitsLine(line: string): WitsRecord | null {
  const trimmed = line.replace(/\r?\n$/, "").trim();
  if (!trimmed || trimmed === "&&" || trimmed === "!!" || trimmed.length < 5) {
    return null;
  }
  return {
    recordId: trimmed.slice(0, 4),
    value: trimmed.slice(4)
  };
}

export function mapWitsFrameToRow(
  records: WitsRecord[],
  mappings: WitsMappingRow[],
  rowIndex: number,
  sentinels: number[]
): RawRow {
  const byId = new Map<string, string>();
  for (const r of records) {
    byId.set(r.recordId, r.value);
  }

  const num = (field: string): number | null => {
    const map = mappings.find((m) => m.internalField === field);
    if (!map) {
      return null;
    }
    const raw = byId.get(map.recordId);
    if (!raw) {
      return null;
    }
    const v = Number(raw);
    if (Number.isNaN(v) || sentinels.includes(v)) {
      return null;
    }
    return v;
  };

  return {
    rowIndex,
    timestamp: new Date().toISOString(),
    holeDepthM: num("holeDepthM"),
    bitDepthM: num("bitDepthM"),
    ropMPerHr: num("ropMPerHr"),
    rpm: num("rpm"),
    torque: num("torque"),
    pumpRate1Lpm: num("pumpRate1Lpm"),
    pumpRate2Lpm: num("pumpRate2Lpm"),
    pumpRate3Lpm: num("pumpRate3Lpm"),
    pumpRateTotalLpm: num("pumpRateTotalLpm"),
    gx: num("gx"),
    gy: num("gy"),
    gz: num("gz"),
    bx: num("bx"),
    by: num("by"),
    bz: num("bz"),
    incDeg: num("incDeg"),
    aziDeg: num("aziDeg"),
    toolfaceDeg: num("toolfaceDeg"),
    nearBitIncDeg: num("nearBitIncDeg"),
    source: "wits"
  };
}
