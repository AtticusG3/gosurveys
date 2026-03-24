import { useMemo, useState } from "react";
import type { ComputedRow } from "../data/types";
import { getSidetrackColorSet } from "./sidetrackColors";

type NodeDef = {
  sidetrackId: number;
  parentSidetrackId: number | null;
  anchorParentSidetrackId: number | null;
  tieOnMd: number | null;
  kickoffMd: number | null;
  endMd: number | null;
};

type PositionedNode = NodeDef & {
  lane: number;
  x: number;
  yStart: number;
  yTieOn: number | null;
  yKickoff: number | null;
  yEnd: number;
  isDefinitive: boolean;
};

interface Props {
  rows: ComputedRow[];
  chartHeight?: number;
}

const TOP_PAD = 20;
const BOTTOM_PAD = 28;
const LEFT_PAD = 40;
const RIGHT_PAD = 16;
const LANE_SPACING = 64;
const DEFAULT_CHART_HEIGHT = 420;

function finiteNumber(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function buildNodeDefs(rows: ComputedRow[], allRows: ComputedRow[]): NodeDef[] {
  const bySidetrack = new Map<number, ComputedRow[]>();

  for (const row of rows) {
    const bucket = bySidetrack.get(row.sidetrackId);
    if (bucket) {
      bucket.push(row);
    } else {
      bySidetrack.set(row.sidetrackId, [row]);
    }
  }

  const nodes: NodeDef[] = [];

  for (const [sidetrackId, stRows] of bySidetrack.entries()) {
    let parentSidetrackId: number | null = null;
    let anchorParentSidetrackId: number | null = null;
    let tieOnMd: number | null = null;
    let kickoffMd: number | null = null;
    let endMd: number | null = null;

    for (const row of stRows) {
      if (row.parentSidetrackId !== null) {
        parentSidetrackId = row.parentSidetrackId;
      }

      if (row.tieOnRowIdx !== null && allRows[row.tieOnRowIdx]) {
        const tieOnRow = allRows[row.tieOnRowIdx];
        const maybeTieMd = finiteNumber(tieOnRow.md);
        const tieOnSidetrackId = tieOnRow.sidetrackId;
        if (maybeTieMd !== null) {
          if (tieOnMd === null || maybeTieMd < tieOnMd) {
            tieOnMd = maybeTieMd;
            anchorParentSidetrackId = tieOnSidetrackId;
          }
        } else if (anchorParentSidetrackId === null) {
          anchorParentSidetrackId = tieOnSidetrackId;
        }
      }

      const maybeKickoffMd = finiteNumber(row.kickoffMd);
      if (maybeKickoffMd !== null) {
        kickoffMd = kickoffMd === null ? maybeKickoffMd : Math.min(kickoffMd, maybeKickoffMd);
      }

      const maybeEndMd = finiteNumber(row.md);
      if (maybeEndMd !== null) {
        endMd = endMd === null ? maybeEndMd : Math.max(endMd, maybeEndMd);
      }
    }

    nodes.push({
      sidetrackId,
      parentSidetrackId,
      anchorParentSidetrackId,
      tieOnMd,
      kickoffMd,
      endMd
    });
  }

  // Strict left-to-right sidetrack order.
  nodes.sort((a, b) => a.sidetrackId - b.sidetrackId);
  return nodes;
}

function resolveRoot(nodes: NodeDef[]): number | null {
  if (nodes.length === 0) return null;
  const explicitRoots = nodes
    .filter((node) => node.parentSidetrackId === null)
    .map((node) => node.sidetrackId)
    .sort((a, b) => a - b);
  if (explicitRoots.length > 0) return explicitRoots[0];
  return nodes[0].sidetrackId;
}

function computeDefinitiveChain(nodes: NodeDef[], rootId: number): Set<number> {
  const children = new Map<number, NodeDef[]>();

  for (const node of nodes) {
    if (node.parentSidetrackId === null) continue;
    const bucket = children.get(node.parentSidetrackId);
    if (bucket) {
      bucket.push(node);
    } else {
      children.set(node.parentSidetrackId, [node]);
    }
  }

  for (const group of children.values()) {
    group.sort((a, b) => {
      const aEnd = a.endMd ?? Number.NEGATIVE_INFINITY;
      const bEnd = b.endMd ?? Number.NEGATIVE_INFINITY;
      if (aEnd !== bEnd) return bEnd - aEnd;
      return a.sidetrackId - b.sidetrackId;
    });
  }

  const definitive = new Set<number>();
  let cursor: number | null = rootId;

  while (cursor !== null && !definitive.has(cursor)) {
    definitive.add(cursor);
    const next: NodeDef | null = children.get(cursor)?.[0] ?? null;
    cursor = next?.sidetrackId ?? null;
  }

  return definitive;
}

export function SidetrackLineageDiagram({ rows, chartHeight = DEFAULT_CHART_HEIGHT }: Props): JSX.Element {
  const [hoverSidetrack, setHoverSidetrack] = useState<number | null>(null);
  const [selectedSidetrack, setSelectedSidetrack] = useState<number | null>(null);

  const layout = useMemo(() => {
    const filtered = rows.filter((row) => row.surveyAccepted || row.isProjection);
    const nodes = buildNodeDefs(filtered, rows);
    if (nodes.length === 0) return null;

    const rootId = resolveRoot(nodes);
    if (rootId === null) return null;

    const definitiveChain = computeDefinitiveChain(nodes, rootId);
    const maxMd = Math.max(1, ...nodes.map((node) => node.endMd ?? 0));
    const drawableHeight = chartHeight - TOP_PAD - BOTTOM_PAD;
    const mdToY = (md: number): number => TOP_PAD + (md / maxMd) * drawableHeight;

    const positioned: PositionedNode[] = nodes.map((node, index) => {
      const x = LEFT_PAD + index * LANE_SPACING;
      const yTieOn = node.tieOnMd !== null ? mdToY(node.tieOnMd) : null;
      const yKickoff = node.kickoffMd !== null ? mdToY(node.kickoffMd) : null;
      const startMd = node.tieOnMd ?? (node.parentSidetrackId === null ? 0 : node.kickoffMd ?? 0);
      const yStart = mdToY(startMd);
      const yEnd = mdToY(node.endMd ?? startMd);

      return {
        ...node,
        lane: index,
        x,
        yStart,
        yTieOn,
        yKickoff,
        yEnd,
        isDefinitive: definitiveChain.has(node.sidetrackId)
      };
    });

    const byId = new Map(positioned.map((node) => [node.sidetrackId, node]));
    const width = LEFT_PAD + RIGHT_PAD + Math.max(1, positioned.length - 1) * LANE_SPACING;
    const height = chartHeight;

    return { positioned, byId, width, height, maxMd, mdToY };
  }, [chartHeight, rows]);

  if (!layout) {
    return <div className="lineage-empty">No sidetrack lineage available.</div>;
  }

  const nodesToDraw = layout.positioned;
  const visible = new Set(nodesToDraw.map((node) => node.sidetrackId));

  return (
    <div className="lineage-wrap">
      <svg className="lineage-svg" viewBox={`0 0 ${layout.width} ${layout.height}`} role="img" aria-label="Sidetracks">
        <g className="lineage-axis">
          <line x1={28} y1={TOP_PAD} x2={28} y2={layout.height - BOTTOM_PAD} />
          {[0, 0.25, 0.5, 0.75, 1].map((t) => {
            const md = Math.round(layout.maxMd * t);
            const y = layout.mdToY(md);
            return (
              <g key={md}>
                <line x1={24} y1={y} x2={layout.width - RIGHT_PAD} y2={y} className="lineage-grid" />
                <text x={20} y={y + 4} textAnchor="end" className="lineage-axis-label">
                  {md}
                </text>
              </g>
            );
          })}
        </g>

        <g>
  {nodesToDraw.map((node) => {
    if (node.anchorParentSidetrackId === null || node.yTieOn === null) return null;
    if (!visible.has(node.anchorParentSidetrackId)) return null;

    const parent = layout.byId.get(node.anchorParentSidetrackId);
    if (!parent || !visible.has(parent.sidetrackId)) return null;

    const isActive = node.sidetrackId === hoverSidetrack || node.sidetrackId === selectedSidetrack;
    const { projection } = getSidetrackColorSet(node.lane);

    const connectorPath = `M ${parent.x} ${node.yTieOn} L ${node.x} ${node.yTieOn}`;

    return (
      <path
        key={`connector-${node.sidetrackId}`}
        d={connectorPath}
        className={["lineage-connector", isActive ? "active" : ""].join(" ")}
        style={{
          stroke: projection,
          strokeWidth: isActive ? 5 : node.isDefinitive ? 3.5 : 2,
          opacity: isActive ? 1 : node.isDefinitive ? 0.95 : 0.6,
          fill: "none"
        }}
      />
    );
  })}
</g>

        <g>
          {nodesToDraw.map((node) => {
            const isHovered = node.sidetrackId === hoverSidetrack;
            const isSelected = node.sidetrackId === selectedSidetrack;
            const isActive = isHovered || isSelected;
            const { survey, projection } = getSidetrackColorSet(node.lane);

            return (
              <g
                key={`sidetrack-${node.sidetrackId}`}
                className="lineage-node-group"
                onMouseEnter={() => setHoverSidetrack(node.sidetrackId)}
                onMouseLeave={() => setHoverSidetrack((current) => (current === node.sidetrackId ? null : current))}
                onClick={() => setSelectedSidetrack((current) => (current === node.sidetrackId ? null : node.sidetrackId))}
              >
                <line
                  x1={node.x}
                  y1={node.yStart}
                  x2={node.x}
                  y2={node.yEnd}
                  className={["lineage-segment", isActive ? "active" : ""].join(" ")}
                  style={{
                    stroke: survey,
                    strokeWidth: isActive ? 5 : node.isDefinitive ? 3.5 : 2,
                    opacity: isActive ? 1 : node.isDefinitive ? 1 : 0.65
                  }}
                />

                {node.yTieOn !== null && (
                  <circle
                    cx={node.x}
                    cy={node.yTieOn}
                    r={3}
                    className="lineage-tieon"
                    style={{ fill: projection, opacity: node.isDefinitive ? 0.95 : 0.75 }}
                  />
                )}

                {node.yKickoff !== null && node.yTieOn !== null && Math.abs(node.yKickoff - node.yTieOn) > 2 && (
                  <circle
                    cx={node.x}
                    cy={node.yKickoff}
                    r={3}
                    className="lineage-kickoff"
                    style={{ fill: projection, opacity: node.isDefinitive ? 0.95 : 0.75 }}
                  />
                )}

                <circle
                  cx={node.x}
                  cy={node.yEnd}
                  r={4}
                  className={["lineage-end", isActive ? "active" : ""].join(" ")}
                  style={{ fill: survey, opacity: node.isDefinitive ? 1 : 0.8 }}
                />

                <text x={node.x} y={layout.height - 8} textAnchor="middle" className="lineage-lane-label">
                  ST{node.sidetrackId + 1}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}
