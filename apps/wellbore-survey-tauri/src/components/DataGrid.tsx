import { useMemo, useState } from "react";
import type { ComputedRow } from "../data/types";
import { filterAndSortGridRows, type GridColumn, type GridSortKey } from "./dataGridModel";

export type { GridColumn } from "./dataGridModel";

type SortKey = GridSortKey;

interface Props {
  title: string;
  rows: ComputedRow[];
  columns: GridColumn[];
}

function cell(v: unknown, key: SortKey): string {
  if (v === null || v === undefined) {
    return "";
  }
  if (key === "sidetrackId" && typeof v === "number" && Number.isFinite(v)) {
    return String(v + 1);
  }
  if (typeof v === "number") {
    return Number.isFinite(v) ? v.toFixed(3) : "";
  }
  if (typeof v === "boolean") {
    return v ? "yes" : "";
  }
  return String(v);
}

export function DataGrid({ title, rows, columns }: Props): JSX.Element {
  const [sortKey, setSortKey] = useState<SortKey>("rowIndex");
  const [desc, setDesc] = useState(false);
  const [filter, setFilter] = useState("");

  const filtered = useMemo(
    () => filterAndSortGridRows(rows, columns, filter, sortKey, desc),
    [rows, filter, sortKey, desc, columns]
  );

  return (
    <section className="panel">
      <h2>{title} ({rows.length} rows)</h2>
      <div className="grid-tools">
        <input placeholder="filter" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button onClick={() => setDesc((v) => !v)}>Sort {desc ? "desc" : "asc"}</button>
      </div>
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
                  <td key={col.key}>{cell(r[col.key], col.key)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
