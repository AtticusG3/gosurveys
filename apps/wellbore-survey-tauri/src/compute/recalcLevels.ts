import type { ComputedRow } from "../data/types";

export type SidetrackMetaEntry = {
  tieOnRowIdx: number | null;
  parentSidetrackId: number | null;
  kickoffMd: number | null;
};

export type SidetrackMetaMap = Map<number, SidetrackMetaEntry>;

/** Minimal survey shape for topology serialization (row indices per sidetrack). */
export interface SidetrackSurveyRowRef {
  rowIdx: number;
}

/**
 * Canonical string for comparing sidetrack topology between pipeline passes.
 * Includes sidetrack id, parent, tie-on row index, survey count, and ordered rowIdx lists.
 */
export function serializeSidetrackTopology(
  sidetrackMeta: SidetrackMetaMap,
  sidetrackSurveys: Map<number, SidetrackSurveyRowRef[]>
): string {
  const ids = [...sidetrackSurveys.keys()].sort((a, b) => a - b);
  const parts: string[] = [];
  for (const id of ids) {
    const meta = sidetrackMeta.get(id);
    const surveys = sidetrackSurveys.get(id) ?? [];
    const rowIdxs = surveys.map((s) => s.rowIdx).join(",");
    parts.push(
      `${id}:${meta?.parentSidetrackId ?? "null"}:${meta?.tieOnRowIdx ?? "null"}:${surveys.length}:${rowIdxs}`
    );
  }
  return parts.join("|");
}

/**
 * Topological levels for parallel recalc-chain: pred(s) = out[tieOnRowIdx].sidetrackId.
 * Returns null if the graph is invalid or cyclic (fall back to sequential).
 */
export function buildRecalcLevels(
  out: ComputedRow[],
  sidetrackMeta: SidetrackMetaMap,
  sidetrackSurveys: Map<number, SidetrackSurveyRowRef[]>
): number[][] | null {
  const ids = [...sidetrackSurveys.keys()].sort((a, b) => a - b);
  const idSet = new Set(ids);
  const children = new Map<number, number[]>();
  for (const s of ids) {
    if (s === 0) continue;
    const meta = sidetrackMeta.get(s);
    const r = meta?.tieOnRowIdx;
    if (r === null || r === undefined) return null;
    if (r < 0 || r >= out.length) return null;
    const owner = out[r].sidetrackId;
    if (owner === s) return null;
    if (!idSet.has(owner)) return null;
    if (!children.has(owner)) children.set(owner, []);
    children.get(owner)!.push(s);
  }

  const indegree = new Map<number, number>();
  for (const s of ids) {
    indegree.set(s, s === 0 ? 0 : 1);
  }

  const levels: number[][] = [];
  let frontier = ids.filter((s) => (indegree.get(s) ?? 0) === 0).sort((a, b) => a - b);
  if (frontier.length === 0) return null;

  let processed = 0;
  while (frontier.length > 0) {
    levels.push(frontier);
    processed += frontier.length;
    const next: number[] = [];
    for (const s of frontier) {
      for (const c of children.get(s) ?? []) {
        const v = (indegree.get(c) ?? 0) - 1;
        indegree.set(c, v);
        if (v === 0) next.push(c);
      }
    }
    frontier = next.sort((a, b) => a - b);
  }

  if (processed !== ids.length) return null;
  return levels;
}
