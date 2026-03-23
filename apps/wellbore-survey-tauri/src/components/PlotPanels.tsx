import { useMemo } from "react";
import {
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip
} from "chart.js";
import { Line } from "react-chartjs-2";
import type { ComputedRow } from "../data/types";

ChartJS.register(LineElement, PointElement, LinearScale, CategoryScale, Tooltip, Legend);

const SURVEY_COLORS = ["#4da3ff", "#ff6b6b", "#ffa94d", "#a78bfa", "#38bdf8", "#f472b6"];
const PROJ_COLORS = ["#1a5f99", "#993f3f", "#996630", "#6b5b99", "#216e94", "#934469"];

interface XY {
  x: number;
  y: number;
}

type DatasetDef = {
  label: string;
  data: XY[];
  borderColor: string;
  backgroundColor: string;
  pointRadius: number;
  borderWidth: number;
  showLine: boolean;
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

interface Props {
  rows: ComputedRow[];
}

export function PlotPanels({ rows }: Props): JSX.Element {
  const { vertDatasets, horzDatasets, allVertPts, allHorzPts, maxTvd } = useMemo(() => {
    const sidetrackIds = [...new Set(rows.map((r) => r.sidetrackId))].sort((a, b) => a - b);
    const vds: DatasetDef[] = [];
    const hds: DatasetDef[] = [];
    const allV: XY[] = [];
    const allH: XY[] = [];
    let mTvd = 0;

    for (let si = 0; si < sidetrackIds.length; si += 1) {
      const stId = sidetrackIds[si];
      const stRows = rows.filter((r) => r.sidetrackId === stId);
      const surveyColor = SURVEY_COLORS[si % SURVEY_COLORS.length];
      const projColor = PROJ_COLORS[si % PROJ_COLORS.length];

      const survV: XY[] = [];
      const projV: XY[] = [];
      const survH: XY[] = [];
      const projH: XY[] = [];

      for (const r of stRows) {
        if (r.tvd === null || r.vsec === null || r.ns === null || r.ew === null) continue;
        if (!Number.isFinite(r.tvd) || !Number.isFinite(r.vsec) || !Number.isFinite(r.ns) || !Number.isFinite(r.ew)) continue;
        const vPt: XY = { x: r.vsec, y: -r.tvd };
        const hPt: XY = { x: r.ns, y: r.ew };
        if (r.tvd > mTvd) mTvd = r.tvd;
        if (r.surveyAccepted) {
          survV.push(vPt);
          survH.push(hPt);
        } else if (r.isProjection) {
          projV.push(vPt);
          projH.push(hPt);
        }
        allV.push(vPt);
        allH.push(hPt);
      }

      survV.sort((a, b) => b.y - a.y);
      survH.sort((a, b) => {
        const mdA = survV.findIndex((p) => p === a);
        const mdB = survV.findIndex((p) => p === b);
        return mdA - mdB;
      });

      if (survV.length > 0) {
        vds.push({
          label: `ST${stId} survey`,
          data: survV,
          borderColor: surveyColor,
          backgroundColor: surveyColor,
          pointRadius: 3,
          borderWidth: 2,
          showLine: true,
          order: 1
        });
        hds.push({
          label: `ST${stId} survey`,
          data: survH,
          borderColor: surveyColor,
          backgroundColor: surveyColor,
          pointRadius: 3,
          borderWidth: 2,
          showLine: true,
          order: 1
        });
      }
      if (projV.length > 0) {
        vds.push({
          label: `ST${stId} proj`,
          data: projV,
          borderColor: projColor,
          backgroundColor: projColor,
          pointRadius: 1,
          borderWidth: 0,
          showLine: false,
          order: 2
        });
        hds.push({
          label: `ST${stId} proj`,
          data: projH,
          borderColor: projColor,
          backgroundColor: projColor,
          pointRadius: 1,
          borderWidth: 0,
          showLine: false,
          order: 2
        });
      }
    }

    return { vertDatasets: vds, horzDatasets: hds, allVertPts: allV, allHorzPts: allH, maxTvd: mTvd };
  }, [rows]);

  const vb = bounds(allVertPts);
  const hb = bounds(allHorzPts);
  const depthPad = Math.max(1, maxTvd) * 0.05;

  return (
    <section className="panel">
      <h2>Plots</h2>
      <div className="plot-grid">
        <div>
          <h3>Vertical Plane (VSEC vs TVD)</h3>
          <Line
            data={{ datasets: vertDatasets }}
            options={{
              parsing: false,
              animation: false,
              scales: {
                x: { type: "linear", min: vb.xMin, max: vb.xMax, title: { display: true, text: "VSEC (m)" } },
                y: {
                  type: "linear",
                  min: -(maxTvd + depthPad),
                  max: depthPad,
                  ticks: { callback: (value) => Math.abs(Number(value)).toFixed(0) },
                  title: { display: true, text: "TVD (m)" }
                }
              }
            }}
          />
        </div>
        <div>
          <h3>Horizontal Plane (NS vs EW)</h3>
          <Line
            data={{ datasets: horzDatasets }}
            options={{
              parsing: false,
              animation: false,
              scales: {
                x: { type: "linear", min: hb.xMin, max: hb.xMax, title: { display: true, text: "NS (m)" } },
                y: { type: "linear", min: hb.yMin, max: hb.yMax, title: { display: true, text: "EW (m)" } }
              }
            }}
          />
        </div>
      </div>
    </section>
  );
}
