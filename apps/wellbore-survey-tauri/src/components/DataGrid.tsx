import { useMemo, useState } from "react";
import type { ComputedRow } from "../data/types";

type SortKey = keyof ComputedRow;

export interface GridColumn {
  key: SortKey;
  label: string;
}

interface Props {
  title: string;
  rows: ComputedRow[];
  columns: GridColumn[];
  onPasteTsv?: (text: string) => void;
}

function cell(v: unknown): string {
  if (v === null || v === undefined) {
    return "";
  }
  if (typeof v === "number") {
    return Number.isFinite(v) ? v.toFixed(3) : "";
  }
  if (typeof v === "boolean") {
    return v ? "yes" : "";
  }
  return String(v);
}

export function DataGrid({ title, rows, columns, onPasteTsv }: Props): JSX.Element {
  const [sortKey, setSortKey] = useState<SortKey>("rowIndex");
  const [desc, setDesc] = useState(false);
  const [filter, setFilter] = useState("");

  const filtered = useMemo(() => {
    const target = filter
      ? rows.filter((r) => {
          const lower = filter.toLowerCase();
          return columns.some((col) => {
            const v = r[col.key];
            return v !== null && v !== undefined && String(v).toLowerCase().includes(lower);
          });
        })
      : rows;
    const sorted = [...target].sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (av === bv) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return String(av).localeCompare(String(bv), undefined, { numeric: true });
    });
    return desc ? sorted.reverse() : sorted;
  }, [rows, filter, sortKey, desc, columns]);

  return (
    <section className="panel">
      <h2>{title} ({rows.length} rows)</h2>
      <div className="grid-tools">
        <input placeholder="filter" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button onClick={() => setDesc((v) => !v)}>Sort {desc ? "desc" : "asc"}</button>
      </div>
      {onPasteTsv && (
        <textarea
          className="paste-box"
          placeholder="Paste TSV rows here and click import"
          onBlur={(e) => {
            if (e.target.value.trim()) {
              onPasteTsv(e.target.value);
              e.target.value = "";
            }
          }}
        />
      )}
      <div className="grid-wrap">
        <table className="data-table">
          <thead>
            <tr>
              {columns.map((col) => (
                <th key={col.key} onClick={() => setSortKey(col.key)}>
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => (
              <tr key={`${r.source}-${r.rowIndex}`}>
                {columns.map((col) => (
                  <td key={col.key}>{cell(r[col.key])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
