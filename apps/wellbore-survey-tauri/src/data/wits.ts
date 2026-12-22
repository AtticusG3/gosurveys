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

  // A record also mapped to another field is that field's value (older defaults gave Bx's record to azimuth
  // and By's to toolface), so it is not attitude.
  const attitude = (...names: string[]): number | null => {
    for (const name of names) {
      const id = mappings.find((m) => m.internalField === name)?.recordId;
      if (id && !mappings.some((m) => m.recordId === id && !names.includes(m.internalField))) {
        return num(name);
      }
    }
    return null;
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
    incDeg: attitude("inclinationDeg", "incDeg"),
    aziDeg: attitude("azimuthDeg", "aziDeg"),
    toolfaceDeg: attitude("toolfaceDeg"),
    nearBitIncDeg: num("nearBitIncDeg"),
    source: "wits"
  };
}
