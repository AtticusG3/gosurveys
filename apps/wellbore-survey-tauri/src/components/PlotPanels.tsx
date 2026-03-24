import { useMemo, useRef, useState } from "react";
import {
  CategoryScale,
  Chart as ChartJS,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip
} from "chart.js";
import zoomPlugin from "chartjs-plugin-zoom";
import { Line } from "react-chartjs-2";
import type { ComputedRow } from "../data/types";
import { getSidetrackColorSet } from "./sidetrackColors";

ChartJS.register(LineElement, PointElement, LinearScale, CategoryScale, Tooltip, zoomPlugin);

interface XY {
  x: number;
  y: number;
}

function isFiniteNumber(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

type DatasetDef = {
  label: string;
  data: XY[];
  borderColor: string;
  backgroundColor: string;
  pointRadius: number;
  pointHoverRadius?: number;
  pointHitRadius?: number;
  borderWidth: number;
  showLine: boolean;
  /** 0 = straight segments; >0 = smooth spline (Chart.js weighted cubic). */
  tension?: number;
  cubicInterpolationMode?: "default" | "monotone";
  borderDash?: number[];
  order: number;
};

function bounds(points: XY[]): { xMin: number; xMax: number; yMin: number; yMax: number } {
  if (points.length === 0) {
    return { xMin: 0, xMax: 1, yMin: 0, yMax: 1 };
  }
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const padX = (Math.max(...xs) - Math.min(...xs) || 1) * 0.05;
  const padY = (Math.max(...ys) - Math.min(...ys) || 1) * 0.05;
  return {
    xMin: Math.min(...xs) - padX,
    xMax: Math.max(...xs) + padX,
    yMin: Math.min(...ys) - padY,
    yMax: Math.max(...ys) + padY
  };
}

function squareBounds(points: XY[]): { xMin: number; xMax: number; yMin: number; yMax: number } {
  if (points.length === 0) {
    return { xMin: -1, xMax: 1, yMin: -1, yMax: 1 };
  }
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(...ys);
  const yMax = Math.max(...ys);
  const centerX = (xMin + xMax) / 2;
  const centerY = (yMin + yMax) / 2;
  const halfSpan = Math.max(xMax - xMin, yMax - yMin, 1) / 2;
  const paddedHalf = halfSpan * 1.05;
  return {
    xMin: centerX - paddedHalf,
    xMax: centerX + paddedHalf,
    yMin: centerY - paddedHalf,
    yMax: centerY + paddedHalf
  };
}

interface Props {
  rows: ComputedRow[];
}

export function PlotPanels({ rows }: Props): JSX.Element {
  const verticalChartRef = useRef<ChartJS<"line"> | null>(null);
  const horizontalChartRef = useRef<ChartJS<"line"> | null>(null);
  const [verticalScaleMode, setVerticalScaleMode] = useState<"fixed" | "free">("free");

  const resetVerticalZoom = (): void => {
    verticalChartRef.current?.resetZoom();
  };

  const resetHorizontalZoom = (): void => {
    horizontalChartRef.current?.resetZoom();
  };

  const resetAllZoom = (): void => {
    resetVerticalZoom();
    resetHorizontalZoom();
  };

  const { vertDatasets, horzDatasets, allVertPts, allHorzPts, maxTvd } = useMemo(() => {
    const sidetrackIds = [...new Set(rows.map((r) => r.sidetrackId))].sort((a, b) => a - b);
    const vds: DatasetDef[] = [];
    const hds: DatasetDef[] = [];
    const vertTieDatasets: DatasetDef[] = [];
    const horzTieDatasets: DatasetDef[] = [];
    const allV: XY[] = [];
    const allH: XY[] = [];
    let mTvd = 0;

    for (let si = 0; si < sidetrackIds.length; si += 1) {
      const stId = sidetrackIds[si];
      const stName = `ST${stId + 1}`;
      const stRows = rows.filter((r) => r.sidetrackId === stId);
      const { survey: surveyColor, projection: projColor } = getSidetrackColorSet(si);

      const survV: XY[] = [];
      const survH: XY[] = [];
      let projSegmentV: XY[] = [];
      let projSegmentH: XY[] = [];
      let projSegmentCount = 0;
      const flushProjectionSegment = (): void => {
        if (projSegmentV.length < 2 || projSegmentH.length < 2) {
          projSegmentV = [];
          projSegmentH = [];
          return;
        }
        projSegmentCount += 1;
        const segLabel = `${stName} proj ${projSegmentCount}`;
        vds.push({
          label: segLabel,
          data: projSegmentV,
          borderColor: projColor,
          backgroundColor: projColor,
          pointRadius: 0,
          pointHoverRadius: 0,
          pointHitRadius: 6,
          borderWidth: 2,
          showLine: true,
          tension: 0.35,
          cubicInterpolationMode: "monotone",
          borderDash: [5, 3],
          order: 2
        });
        hds.push({
          label: segLabel,
          data: projSegmentH,
          borderColor: projColor,
          backgroundColor: projColor,
          pointRadius: 0,
          pointHoverRadius: 0,
          pointHitRadius: 6,
          borderWidth: 2,
          showLine: true,
          tension: 0.35,
          cubicInterpolationMode: "monotone",
          borderDash: [5, 3],
          order: 2
        });
        projSegmentV = [];
        projSegmentH = [];
      };

      for (const r of stRows) {
        if (r.tvd === null || r.vsec === null || r.ns === null || r.ew === null) continue;
        if (!Number.isFinite(r.tvd) || !Number.isFinite(r.vsec) || !Number.isFinite(r.ns) || !Number.isFinite(r.ew)) continue;
        const vPt: XY = { x: r.vsec, y: -r.tvd };
        const hPt: XY = { x: r.ew, y: r.ns };
        if (r.tvd > mTvd) mTvd = r.tvd;
        if (r.surveyAccepted) {
          survV.push(vPt);
          survH.push(hPt);
          flushProjectionSegment();
        } else if (r.isProjection) {
          projSegmentV.push(vPt);
          projSegmentH.push(hPt);
        } else {
          flushProjectionSegment();
        }
        allV.push(vPt);
        allH.push(hPt);
      }
      flushProjectionSegment();

      if (survV.length > 0) {
        vds.push({
          label: `${stName} survey`,
          data: survV,
          borderColor: surveyColor,
          backgroundColor: surveyColor,
          pointRadius: 0,
          pointHoverRadius: 0,
          pointHitRadius: 8,
          borderWidth: 2,
          showLine: true,
          tension: 0.4,
          order: 1
        });
        hds.push({
          label: `${stName} survey`,
          data: survH,
          borderColor: surveyColor,
          backgroundColor: surveyColor,
          pointRadius: 0,
          pointHoverRadius: 0,
          pointHitRadius: 8,
          borderWidth: 2,
          showLine: true,
          tension: 0.4,
          order: 1
        });
      }

      const kickoffRow = stRows.find((r) => r.surveyAccepted && r.isSidetrackKickoff && r.tieOnRowIdx !== null);
      if (kickoffRow && kickoffRow.tieOnRowIdx !== null) {
        const tieOnRow = rows[kickoffRow.tieOnRowIdx];
        if (
          tieOnRow &&
          isFiniteNumber(tieOnRow.tvd) &&
          isFiniteNumber(tieOnRow.vsec) &&
          isFiniteNumber(tieOnRow.ns) &&
          isFiniteNumber(tieOnRow.ew) &&
          isFiniteNumber(kickoffRow.tvd) &&
          isFiniteNumber(kickoffRow.vsec) &&
          isFiniteNumber(kickoffRow.ns) &&
          isFiniteNumber(kickoffRow.ew)
        ) {
          vertTieDatasets.push({
            label: `${stName} tie`,
            data: [
              { x: tieOnRow.vsec, y: -tieOnRow.tvd },
              { x: kickoffRow.vsec, y: -kickoffRow.tvd }
            ],
            borderColor: "#ffd166",
            backgroundColor: "#ffd166",
            pointRadius: 2,
            borderWidth: 1.5,
            showLine: true,
            borderDash: [6, 4],
            order: 0
          });
          horzTieDatasets.push({
            label: `${stName} tie`,
            data: [
              { x: tieOnRow.ew, y: tieOnRow.ns },
              { x: kickoffRow.ew, y: kickoffRow.ns }
            ],
            borderColor: "#ffd166",
            backgroundColor: "#ffd166",
            pointRadius: 2,
            borderWidth: 1.5,
            showLine: true,
            borderDash: [6, 4],
            order: 0
          });
        }
      }
    }

    return {
      vertDatasets: [...vertTieDatasets, ...vds],
      horzDatasets: [...horzTieDatasets, ...hds],
      allVertPts: allV,
      allHorzPts: allH,
      maxTvd: mTvd
    };
  }, [rows]);

  const vb = bounds(allVertPts);
  const hb = squareBounds(allHorzPts);
  const depthPad = Math.max(1, maxTvd) * 0.05;
  const verticalFixedBounds = squareBounds([
    ...allVertPts,
    { x: 0, y: depthPad },
    { x: 0, y: -(maxTvd + depthPad) }
  ]);
  const verticalXMin = verticalScaleMode === "fixed" ? verticalFixedBounds.xMin : vb.xMin;
  const verticalXMax = verticalScaleMode === "fixed" ? verticalFixedBounds.xMax : vb.xMax;
  const verticalYMin = verticalScaleMode === "fixed" ? verticalFixedBounds.yMin : -(maxTvd + depthPad);
  const verticalYMax = verticalScaleMode === "fixed" ? verticalFixedBounds.yMax : depthPad;

  return (
    <section className="panel">
      <h2>Plots</h2>
      <div className="grid-tools">
        <button type="button" onClick={resetVerticalZoom}>
          Reset Vertical Zoom
        </button>
        <button type="button" onClick={resetHorizontalZoom}>
          Reset Horizontal Zoom
        </button>
        <button type="button" onClick={resetAllZoom}>
          Reset All
        </button>
        <div className="scale-mode-group" role="group" aria-label="Vertical plan scale mode">
          <span className="scale-mode-label">Vertical Scale</span>
          <button
            type="button"
            className={verticalScaleMode === "fixed" ? "tab active" : "tab"}
            onClick={() => setVerticalScaleMode("fixed")}
          >
            1:1
          </button>
          <button
            type="button"
            className={verticalScaleMode === "free" ? "tab active" : "tab"}
            onClick={() => setVerticalScaleMode("free")}
          >
            Free
          </button>
        </div>
      </div>
      <div className="primary-plots-grid">
        <div className="plot-card">
          <h3>Vertical Plane (VSEC vs TVD)</h3>
          <div className="responsive-square-plot">
            <Line
              ref={verticalChartRef}
              data={{ datasets: vertDatasets }}
              options={{
                parsing: false,
                animation: false,
                maintainAspectRatio: false,
                plugins: {
                  legend: { display: false },
                  zoom: {
                    pan: { enabled: true, mode: "xy" },
                    zoom: {
                      wheel: { enabled: true },
                      pinch: { enabled: true },
                      mode: "xy"
                    }
                  }
                },
                scales: {
                  x: { type: "linear", min: verticalXMin, max: verticalXMax, title: { display: true, text: "VSEC (m)" } },
                  y: {
                    type: "linear",
                    min: verticalYMin,
                    max: verticalYMax,
                    ticks: { callback: (value) => Math.abs(Number(value)).toFixed(0) },
                    title: { display: true, text: "TVD (m)" }
                  }
                }
              }}
            />
          </div>
        </div>
        <div className="plot-card">
          <h3>Horizontal Plane (EW vs NS)</h3>
          <div className="responsive-square-plot">
            <Line
              ref={horizontalChartRef}
              data={{ datasets: horzDatasets }}
              options={{
                parsing: false,
                animation: false,
                maintainAspectRatio: false,
                plugins: {
                  legend: { display: false },
                  zoom: {
                    pan: { enabled: true, mode: "xy" },
                    zoom: {
                      wheel: { enabled: true },
                      pinch: { enabled: true },
                      mode: "xy"
                    }
                  }
                },
                scales: {
                  x: { type: "linear", min: hb.xMin, max: hb.xMax, title: { display: true, text: "EW (m)" } },
                  y: { type: "linear", min: hb.yMin, max: hb.yMax, title: { display: true, text: "NS (m)" } }
                }
              }}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
