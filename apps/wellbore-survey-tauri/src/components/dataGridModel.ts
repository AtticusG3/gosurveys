import type { ComputedRow } from "../data/types";

export type GridSortKey = keyof ComputedRow;

export interface GridColumn {
  key: GridSortKey;
  label: string;
}

/**
 * Pure filter + sort used by DataGrid. Benchmarked separately from React for optimisation work.
 */
export function filterAndSortGridRows(
  rows: ComputedRow[],
  columns: GridColumn[],
  filter: string,
  sortKey: GridSortKey,
  desc: boolean
): ComputedRow[] {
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
}
