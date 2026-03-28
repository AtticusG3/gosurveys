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

type CsvRowHandler = (row: CsvParsedRow) => void | Promise<void>;

function buildCsvRow(
  rowIndex: number,
  rawLine: string,
  mapping: ColumnMapping,
  sentinels: number[],
  resolveIndex: (specifier: string) => number | undefined
): CsvParsedRow {
  const cols = parseCsvLine(rawLine);
  const getCell = (specifier: string): string => {
    const i = resolveIndex(specifier);
    if (i === undefined || i < 0 || i >= cols.length) {
      return "";
    }
    return cols[i] ?? "";
  };
  const date = getCell(mapping.date).trim();
  const time = getCell(mapping.time).trim();
  return {
    rowIndex,
    rawLine,
    row: {
      rowIndex,
      timestamp: `${date} ${time}`.trim(),
      holeDepthM: parseNumber(getCell(mapping.holeDepthM), sentinels),
      bitDepthM: parseNumber(getCell(mapping.bitDepthM), sentinels),
      ropMPerHr: parseNumber(getCell(mapping.ropMPerHr), sentinels),
      rpm: parseNumber(getCell(mapping.rpm), sentinels),
      torque: parseNumber(getCell(mapping.torque), sentinels),
      pumpRate1Lpm: parseNumber(getCell(mapping.pumpRate1Lpm), sentinels),
      pumpRate2Lpm: parseNumber(getCell(mapping.pumpRate2Lpm), sentinels),
      pumpRate3Lpm: parseNumber(getCell(mapping.pumpRate3Lpm), sentinels),
      pumpRateTotalLpm: parseNumber(getCell(mapping.pumpRateTotalLpm), sentinels),
      gx: parseNumber(getCell(mapping.gx), sentinels),
      gy: parseNumber(getCell(mapping.gy), sentinels),
      gz: parseNumber(getCell(mapping.gz), sentinels),
      bx: parseNumber(getCell(mapping.bx), sentinels),
      by: parseNumber(getCell(mapping.by), sentinels),
      bz: parseNumber(getCell(mapping.bz), sentinels),
      incDeg: parseNumber(getCell(mapping.inclinationDeg), sentinels),
      aziDeg: parseNumber(getCell(mapping.azimuthDeg), sentinels),
      toolfaceDeg: parseNumber(getCell(mapping.toolfaceDeg), sentinels),
      nearBitIncDeg: parseNumber(getCell(mapping.nearBitIncDeg), sentinels),
      source: "csv"
    }
  };
}

export async function parseCsvTextWithRaw(
  csvText: string,
  mapping: ColumnMapping,
  sentinels: number[],
  onRow: CsvRowHandler
): Promise<number> {
  const lines = csvText.replace(/\r\n/g, "\n").split("\n");
  if (lines.length < 2) {
    return 0;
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
  let emitted = 0;
  for (let i = 1; i < lines.length; i += 1) {
    const rawLine = lines[i];
    if (rawLine.length === 0) continue;
    await onRow(buildCsvRow(i - 1, rawLine, mapping, sentinels, resolveIndex));
    emitted += 1;
  }
  return emitted;
}

export async function parseCsvChunksWithRaw(
  chunks: AsyncIterable<string>,
  mapping: ColumnMapping,
  sentinels: number[],
  onRow: CsvRowHandler
): Promise<number> {
  let headerParsed = false;
  let resolveIndex: ((specifier: string) => number | undefined) | null = null;
  let pending = "";
  let rowIndex = 0;
  let emitted = 0;

  const processLine = async (line: string): Promise<void> => {
    const clean = line.endsWith("\r") ? line.slice(0, -1) : line;
    if (clean.length === 0) return;
    if (!headerParsed) {
      const headers = parseCsvLine(clean);
      const idx = new Map<string, number>();
      headers.forEach((h, i) => idx.set(h.trim(), i));
      resolveIndex = (specifier: string): number | undefined => {
        const trimmed = specifier.trim();
        if (trimmed.startsWith("#")) {
          const index = Number(trimmed.slice(1));
          if (Number.isInteger(index)) return index;
        }
        return idx.get(trimmed);
      };
      headerParsed = true;
      return;
    }
    if (!resolveIndex) return;
    await onRow(buildCsvRow(rowIndex, clean, mapping, sentinels, resolveIndex));
    rowIndex += 1;
    emitted += 1;
  };

  for await (const chunk of chunks) {
    pending += chunk;
    let newlineIdx = pending.indexOf("\n");
    while (newlineIdx >= 0) {
      const line = pending.slice(0, newlineIdx);
      pending = pending.slice(newlineIdx + 1);
      await processLine(line);
      newlineIdx = pending.indexOf("\n");
    }
  }
  if (pending.length > 0) {
    await processLine(pending);
  }
  return emitted;
}
