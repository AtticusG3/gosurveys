import type { ColumnMapping, RawRow } from "./types";

function parseNumber(value: string, sentinels: number[]): number | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  const n = Number(trimmed);
  if (Number.isNaN(n)) {
    return null;
  }
  if (sentinels.includes(n)) {
    return null;
  }
  return n;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "\"") {
      const peek = line[i + 1];
      if (peek === "\"") {
        cur += "\"";
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === "," && !inQuotes) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

export interface CsvParsedRow {
  /** 0-based data row index (excludes header) */
  rowIndex: number;
  /** Original physical line including commas */
  rawLine: string;
  row: RawRow;
}

export function parseCsvToRowsWithRaw(
  csvText: string,
  mapping: ColumnMapping,
  sentinels: number[]
): CsvParsedRow[] {
  const lines = csvText.replace(/\r\n/g, "\n").split("\n").filter((v) => v.length > 0);
  if (lines.length < 2) {
    return [];
  }
  const headers = parseCsvLine(lines[0]);
  const idx = new Map<string, number>();
  headers.forEach((h, i) => idx.set(h.trim(), i));

  const resolveIndex = (specifier: string): number | undefined => {
    const trimmed = specifier.trim();
    if (trimmed.startsWith("#")) {
      const index = Number(trimmed.slice(1));
      if (Number.isInteger(index)) {
        return index;
      }
    }
    return idx.get(trimmed);
  };

  const getCell = (cols: string[], specifier: string): string => {
    const i = resolveIndex(specifier);
    if (i === undefined || i < 0 || i >= cols.length) {
      return "";
    }
    return cols[i] ?? "";
  };

  const out: CsvParsedRow[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const cols = parseCsvLine(rawLine);
    const date = getCell(cols, mapping.date).trim();
    const time = getCell(cols, mapping.time).trim();
    out.push({
      rowIndex: i - 1,
      rawLine,
      row: {
        rowIndex: i - 1,
        timestamp: `${date} ${time}`.trim(),
        holeDepthM: parseNumber(getCell(cols, mapping.holeDepthM), sentinels),
        bitDepthM: parseNumber(getCell(cols, mapping.bitDepthM), sentinels),
        ropMPerHr: parseNumber(getCell(cols, mapping.ropMPerHr), sentinels),
        rpm: parseNumber(getCell(cols, mapping.rpm), sentinels),
        torque: parseNumber(getCell(cols, mapping.torque), sentinels),
        pumpRate1Lpm: parseNumber(getCell(cols, mapping.pumpRate1Lpm), sentinels),
        pumpRate2Lpm: parseNumber(getCell(cols, mapping.pumpRate2Lpm), sentinels),
        pumpRate3Lpm: parseNumber(getCell(cols, mapping.pumpRate3Lpm), sentinels),
        pumpRateTotalLpm: parseNumber(getCell(cols, mapping.pumpRateTotalLpm), sentinels),
        gx: parseNumber(getCell(cols, mapping.gx), sentinels),
        gy: parseNumber(getCell(cols, mapping.gy), sentinels),
        gz: parseNumber(getCell(cols, mapping.gz), sentinels),
        bx: parseNumber(getCell(cols, mapping.bx), sentinels),
        by: parseNumber(getCell(cols, mapping.by), sentinels),
        bz: parseNumber(getCell(cols, mapping.bz), sentinels),
        incDeg: parseNumber(getCell(cols, mapping.inclinationDeg), sentinels),
        aziDeg: parseNumber(getCell(cols, mapping.azimuthDeg), sentinels),
        toolfaceDeg: parseNumber(getCell(cols, mapping.toolfaceDeg), sentinels),
        nearBitIncDeg: parseNumber(getCell(cols, mapping.nearBitIncDeg), sentinels),
        source: "csv"
      }
    });
  }
  return out;
}

export function parseCsvToRows(csvText: string, mapping: ColumnMapping, sentinels: number[]): RawRow[] {
  return parseCsvToRowsWithRaw(csvText, mapping, sentinels).map((p) => p.row);
}
