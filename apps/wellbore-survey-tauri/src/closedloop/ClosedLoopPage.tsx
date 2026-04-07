import { useEffect, useState, type ReactNode } from "react";
import {
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  Tooltip,
  type ChartOptions,
} from "chart.js";
import { Bar } from "react-chartjs-2";
import {
  compareCandidate,
  fetchClosedLoopStatus,
  listCandidates,
  listDatasets,
  promoteCandidate,
  registerDataset,
  runEvaluation,
  runOptimization,
  type ClosedLoopDatasetRegistrationRequest,
  type ClosedLoopDatasetRow,
} from "./api";
import type { ComputedRow } from "../data/types";
import type {
  CandidateRecord,
  ClosedLoopStatus,
  ComparisonReport,
  DatasetManifest,
  PromotionStatus,
  ScoreMetrics,
  ScoreResult,
} from "./types";

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend);

interface Props {
  bridgeUrl: string;
  rows: ComputedRow[];
}

const STATUS_COLORS: Record<PromotionStatus, string> = {
  draft: "#8899b5",
  evaluated: "#6b9bd1",
  approved: "#6bcc8a",
  active: "#6bcc8a",
  rejected: "#e87272",
  archived: "#8899b5",
};

function fmtN(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "-";
  return v.toFixed(digits);
}

function fmtDate(iso: string | undefined): string {
  if (!iso) return "-";
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function StatusBadge({ status }: { status: PromotionStatus }) {
  return (
    <span
      style={{
        display: "inline-block",
        padding: "2px 8px",
        borderRadius: 4,
        fontSize: 11,
        fontWeight: 600,
        color: "#0c1118",
        background: STATUS_COLORS[status] ?? "#8899b5",
      }}
    >
      {status}
    </span>
  );
}

function GuardrailBadge({ passed }: { passed: boolean }) {
  return (
    <span
      style={{
        fontWeight: 600,
        color: passed ? "#6bcc8a" : "#e87272",
      }}
    >
      {passed ? "PASS" : "FAIL"}
    </span>
  );
}

function InlineError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div
      style={{
        marginTop: 6,
        padding: "6px 10px",
        borderRadius: 6,
        background: "rgba(232,114,114,0.12)",
        border: "1px solid #5a3030",
        color: "#e8a0a0",
        fontSize: 12,
      }}
    >
      {message}
    </div>
  );
}

function ScrollableTableDetails({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details style={{ marginTop: 8 }}>
      <summary style={{ cursor: "pointer", fontSize: 12, color: "#9cb0cf" }}>{summary}</summary>
      <div className="grid-wrap" style={{ maxHeight: 260, marginTop: 4 }}>
        {children}
      </div>
    </details>
  );
}

function PanelTableSection(props: {
  title: string;
  count: number;
  emptyMessage: string;
  isEmpty: boolean;
  children: ReactNode;
}) {
  return (
    <details open className="panel" style={{ marginBottom: 12 }}>
      <summary style={{ cursor: "pointer", fontSize: 14, fontWeight: 600, color: "#dde6f6" }}>
        {props.title} ({props.count})
      </summary>
      {props.isEmpty ? (
        <p style={{ fontSize: 12, color: "#8899b5" }}>{props.emptyMessage}</p>
      ) : (
        <div className="grid-wrap" style={{ marginTop: 8 }}>
          <table className="data-table">{props.children}</table>
        </div>
      )}
    </details>
  );
}

function MetricsTable({ metrics, label }: { metrics: ScoreMetrics; label?: string }) {
  const rows: [string, number, number][] = [
    ["Mean Positional Error (m)", metrics.meanPositionalErrorM, 4],
    ["RMS Positional Error (m)", metrics.rmsPositionalErrorM, 4],
    ["Max Positional Error (m)", metrics.maxPositionalErrorM, 4],
    ["Median Positional Error (m)", metrics.medianPositionalErrorM, 4],
    ["P95 Positional Error (m)", metrics.p95PositionalErrorM, 4],
    ["Mean TVD Error (m)", metrics.meanTvdErrorM, 4],
    ["Mean Inc Error (deg)", metrics.meanIncErrorDeg, 4],
    ["Mean Azi Error (deg)", metrics.meanAziErrorDeg, 4],
  ];
  return (
    <div className="grid-wrap" style={{ maxHeight: "none" }}>
      {label && (
        <h4 style={{ margin: "6px 0", fontSize: 12, color: "#9cb0cf" }}>{label}</h4>
      )}
      <table className="data-table">
        <thead>
          <tr>
            <th>Metric</th>
            <th>Value</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, val, digits]) => (
            <tr key={name}>
              <td>{name}</td>
              <td>{fmtN(val, digits)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DeltaMetricsTable({
  baseline,
  candidate,
  deltas,
}: {
  baseline: ScoreMetrics;
  candidate: ScoreMetrics;
  deltas: ScoreMetrics;
}) {
  const fields: [string, keyof ScoreMetrics, number][] = [
    ["Mean Positional (m)", "meanPositionalErrorM", 4],
    ["RMS Positional (m)", "rmsPositionalErrorM", 4],
    ["Max Positional (m)", "maxPositionalErrorM", 4],
    ["Median Positional (m)", "medianPositionalErrorM", 4],
    ["P95 Positional (m)", "p95PositionalErrorM", 4],
    ["Mean TVD (m)", "meanTvdErrorM", 4],
    ["Mean Inc (deg)", "meanIncErrorDeg", 4],
    ["Mean Azi (deg)", "meanAziErrorDeg", 4],
  ];
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th>Metric</th>
          <th>Baseline</th>
          <th>Candidate</th>
          <th>Delta</th>
        </tr>
      </thead>
      <tbody>
        {fields.map(([label, key, digits]) => {
          const d = deltas[key];
          const improved = d < 0;
          return (
            <tr key={key}>
              <td>{label}</td>
              <td>{fmtN(baseline[key], digits)}</td>
              <td>{fmtN(candidate[key], digits)}</td>
              <td style={{ color: improved ? "#6bcc8a" : d > 0 ? "#e87272" : "#dde6f6" }}>
                {d > 0 ? "+" : ""}
                {fmtN(d, digits)}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function ClosedLoopPage({ bridgeUrl, rows }: Props): JSX.Element {
  const [status, setStatus] = useState<ClosedLoopStatus | null>(null);
  const [datasets, setDatasets] = useState<DatasetManifest[]>([]);
  const [candidates, setCandidates] = useState<CandidateRecord[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState<string | null>(null);
  const [baselineScore, setBaselineScore] = useState<ScoreResult | null>(null);
  const [optimStrategy, setOptimStrategy] = useState<"grid" | "random">("grid");
  const [maxIter, setMaxIter] = useState(50);
  const [baselineUseLinearResidual, setBaselineUseLinearResidual] = useState(false);
  const [optimResult, setOptimResult] = useState<{
    runId: string;
    status: string;
    bestCandidate: CandidateRecord | null;
  } | null>(null);
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(null);
  const [comparison, setComparison] = useState<ComparisonReport | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sidetrackSelection, setSidetrackSelection] = useState<string>("all");
  const [rangeStartRow, setRangeStartRow] = useState<string>("");
  const [rangeEndRow, setRangeEndRow] = useState<string>("");
  const [datasetName, setDatasetName] = useState<string>("");
  const [datasetDescription, setDatasetDescription] = useState<string>("");
  const [enforcePromotionGuardrails, setEnforcePromotionGuardrails] = useState(true);

  const clearError = () => setError(null);

  const loadAll = async () => {
    clearError();
    setLoading("Loading status...");
    try {
      const [s, ds, cs] = await Promise.all([
        fetchClosedLoopStatus(bridgeUrl),
        listDatasets(bridgeUrl),
        listCandidates(bridgeUrl),
      ]);
      setStatus(s);
      setDatasets(ds);
      setCandidates(cs);
    } catch (err) {
      setError(`Failed to load: ${String(err)}`);
    } finally {
      setLoading(null);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [bridgeUrl]);

  const sidetrackIds = Array.from(new Set(rows.map((r) => r.sidetrackId))).sort((a, b) => a - b);

  const handleCreateDatasetFromRows = async () => {
    clearError();
    setLoading("Creating dataset from imported data...");
    try {
      const startRow = rangeStartRow.trim() === "" ? null : Number.parseInt(rangeStartRow, 10);
      const endRow = rangeEndRow.trim() === "" ? null : Number.parseInt(rangeEndRow, 10);
      if (startRow !== null && !Number.isFinite(startRow)) {
        throw new Error("invalid_start_row");
      }
      if (endRow !== null && !Number.isFinite(endRow)) {
        throw new Error("invalid_end_row");
      }
      if (startRow !== null && endRow !== null && startRow > endRow) {
        throw new Error("start_row_gt_end_row");
      }

      const sidetrackId = sidetrackSelection === "all" ? null : Number.parseInt(sidetrackSelection, 10);
      const withinSidetrack = sidetrackId === null
        ? rows
        : rows.filter((r) => r.sidetrackId === sidetrackId);
      const withinRange = withinSidetrack.filter((r) => {
        if (startRow !== null && r.rowIndex < startRow) return false;
        if (endRow !== null && r.rowIndex > endRow) return false;
        return true;
      });

      const mappedRows: ClosedLoopDatasetRow[] = [];
      for (const row of withinRange) {
        const md = row.md;
        const tvd = row.tvd;
        const ns = row.ns;
        const ew = row.ew;
        const inc = row.incComputedDeg ?? row.incDeg;
        const azi = row.aziComputedDeg ?? row.aziDeg;
        if (
          md === null || tvd === null || ns === null || ew === null || inc === null || azi === null ||
          !Number.isFinite(md) || !Number.isFinite(tvd) || !Number.isFinite(ns) || !Number.isFinite(ew) ||
          !Number.isFinite(inc) || !Number.isFinite(azi)
        ) {
          continue;
        }

        const tsMs = Number.isFinite(Date.parse(row.timestamp)) ? Date.parse(row.timestamp) : row.rowIndex * 1000;
        mappedRows.push({
          timestampMs: tsMs,
          md,
          inc,
          azi,
          tvd,
          ns,
          ew,
          bitDepthM: row.bitDepthM ?? md,
          holeDepthM: row.holeDepthM ?? md,
          gx: row.gx ?? 0,
          gy: row.gy ?? 0,
          gz: row.gz ?? 0,
          bx: row.bx ?? 0,
          by: row.by ?? 0,
          bz: row.bz ?? 0,
          rpm: row.rpm ?? 0,
          ropMPerHr: row.ropMPerHr ?? 0,
          dlsDeg30m: 0,
          toolfaceDeg: row.tfComputedDeg ?? row.toolfaceDeg ?? 0,
          isSurvey: row.surveyAccepted,
          qualityFlag: row.surveyAccepted ? "survey_accepted" : "computed",
        });
      }

      if (mappedRows.length === 0) {
        throw new Error("no_mappable_rows_in_selection");
      }

      const surveyCount = mappedRows.reduce((n, r) => n + (r.isSurvey ? 1 : 0), 0);
      if (surveyCount < 2) {
        throw new Error("selection_needs_at_least_two_surveys");
      }

      const nowIso = new Date().toISOString();
      const sidetrackLabel = sidetrackId === null ? "all-sidetracks" : `sidetrack-${sidetrackId}`;
      const req: ClosedLoopDatasetRegistrationRequest = {
        manifest: {
          name:
            datasetName.trim() !== ""
              ? datasetName.trim()
              : `Imported ${sidetrackLabel} rows-${mappedRows[0].md.toFixed(1)}-${mappedRows[mappedRows.length - 1].md.toFixed(1)}`,
          description:
            datasetDescription.trim() !== ""
              ? datasetDescription.trim()
              : `Built from computed rows (${sidetrackLabel})`,
          version: `imported-${nowIso}`,
          qualityStats: {
            totalRows: withinRange.length,
            validRows: mappedRows.length,
            excludedRows: withinRange.length - mappedRows.length,
            nullSentinel: 0,
          },
        },
        wells: [
          {
            wellId: sidetrackLabel,
            rows: mappedRows,
          },
        ],
      };

      const created = await registerDataset(bridgeUrl, req);
      const ds = await listDatasets(bridgeUrl);
      setDatasets(ds);
      setSelectedDatasetId(created.id);
    } catch (err) {
      setError(`Create dataset failed: ${String(err)}`);
    } finally {
      setLoading(null);
    }
  };

  const handleRunBaseline = async () => {
    if (!selectedDatasetId) return;
    clearError();
    setLoading("Running baseline evaluation...");
    try {
      const score = await runEvaluation(
        bridgeUrl,
        selectedDatasetId,
        undefined,
        baselineUseLinearResidual
          ? { residualMode: "linear", residualGain: 0.5 }
          : undefined,
      );
      setBaselineScore(score);
    } catch (err) {
      setError(`Baseline eval failed: ${String(err)}`);
    } finally {
      setLoading(null);
    }
  };

  const handleRunOptimisation = async () => {
    if (!selectedDatasetId) return;
    clearError();
    setLoading("Running optimisation...");
    try {
      const result = await runOptimization(
        bridgeUrl,
        selectedDatasetId,
        optimStrategy,
        maxIter,
      );
      setOptimResult(result);
      const cs = await listCandidates(bridgeUrl);
      setCandidates(cs);
    } catch (err) {
      setError(`Optimisation failed: ${String(err)}`);
    } finally {
      setLoading(null);
    }
  };

  const handleSelectCandidate = async (candidateId: string) => {
    setSelectedCandidateId(candidateId);
    clearError();
    setLoading("Loading comparison...");
    try {
      const cmp = await compareCandidate(bridgeUrl, candidateId);
      setComparison(cmp);
    } catch (err) {
      setError(`Compare failed: ${String(err)}`);
      setComparison(null);
    } finally {
      setLoading(null);
    }
  };

  const handlePromote = async (candidateId: string, newStatus: PromotionStatus) => {
    clearError();
    setLoading(`Promoting to ${newStatus}...`);
    try {
      const result = await promoteCandidate(bridgeUrl, candidateId, newStatus, enforcePromotionGuardrails);
      if (!result.ok || !result.decision.allowed) {
        setError(
          `Promotion blocked: ${result.decision.reasons.join("; ")}`,
        );
      }
      const cs = await listCandidates(bridgeUrl);
      setCandidates(cs);
    } catch (err) {
      setError(`Promote failed: ${String(err)}`);
    } finally {
      setLoading(null);
    }
  };

  const selectedCandidate = candidates.find((c) => c.id === selectedCandidateId) ?? null;
  const improvementChartLabels = [
    "Mean Pos",
    "RMS Pos",
    "P95 Pos",
    "Mean TVD",
    "Mean Inc",
    "Mean Azi",
  ];
  const improvementChartData = comparison
    ? [
        -comparison.metricDeltas.meanPositionalErrorM,
        -comparison.metricDeltas.rmsPositionalErrorM,
        -comparison.metricDeltas.p95PositionalErrorM,
        -comparison.metricDeltas.meanTvdErrorM,
        -comparison.metricDeltas.meanIncErrorDeg,
        -comparison.metricDeltas.meanAziErrorDeg,
      ]
    : [];
  const improvementBarColors = improvementChartData.map((v) =>
    v > 0 ? "rgba(107, 204, 138, 0.75)" : v < 0 ? "rgba(232, 114, 114, 0.75)" : "rgba(136, 153, 181, 0.75)",
  );
  const improvementChartOptions: ChartOptions<"bar"> = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          label: (ctx) => `Improvement: ${fmtN(ctx.raw as number, 4)} (candidate - baseline inverted)`,
        },
      },
    },
    scales: {
      x: {
        ticks: { color: "#b9c8df" },
        grid: { color: "rgba(120, 140, 170, 0.2)" },
      },
      y: {
        ticks: { color: "#b9c8df" },
        grid: { color: "rgba(120, 140, 170, 0.2)" },
      },
    },
  };

  return (
    <div>
      {loading && (
        <div
          style={{
            padding: "6px 12px",
            marginBottom: 8,
            borderRadius: 6,
            background: "#1a2435",
            border: "1px solid #2d3a52",
            color: "#6b9bd1",
            fontSize: 12,
          }}
        >
          {loading}
        </div>
      )}
      <InlineError message={error} />

      {/* 1. Overview Panel */}
      <details open className="panel" style={{ marginBottom: 12 }}>
        <summary style={{ cursor: "pointer", fontSize: 14, fontWeight: 600, color: "#dde6f6" }}>
          Closed-Loop Optimisation
        </summary>
        <p style={{ fontSize: 12, color: "#8899b5", margin: "8px 0" }}>
          Offline optimisation of projection logic using historical ground-truth data.
          Build datasets from imported computed rows (sidetrack and row-range selection),
          run baseline evaluations, search for better configurations, compare candidates
          against the baseline, and promote winning configs through a gated workflow.
        </p>
        {status && (
          <table className="data-table" style={{ maxWidth: 480 }}>
            <tbody>
              <tr>
                <td style={{ color: "#8899b5" }}>Datasets</td>
                <td>{status.datasetCount}</td>
              </tr>
              <tr>
                <td style={{ color: "#8899b5" }}>Candidates</td>
                <td>{status.candidateCount}</td>
              </tr>
              <tr>
                <td style={{ color: "#8899b5" }}>Active Candidate</td>
                <td>
                  {status.activeCandidate
                    ? `${status.activeCandidate.id} (score ${fmtN(status.activeCandidate.score.overallScore, 4)})`
                    : "None"}
                </td>
              </tr>
              <tr>
                <td style={{ color: "#8899b5" }}>Scoring Version</td>
                <td>{status.scoringVersion}</td>
              </tr>
            </tbody>
          </table>
        )}
        <div style={{ display: "grid", gap: 8, marginTop: 10 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
            <label style={{ fontSize: 12 }}>
              Sidetrack
              <select
                value={sidetrackSelection}
                onChange={(e) => setSidetrackSelection(e.target.value)}
                style={{ marginTop: 2 }}
              >
                <option value="all">All sidetracks</option>
                {sidetrackIds.map((sid) => (
                  <option key={sid} value={String(sid)}>
                    Sidetrack {sid}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ fontSize: 12 }}>
              Start Row (optional)
              <input
                type="number"
                value={rangeStartRow}
                onChange={(e) => setRangeStartRow(e.target.value)}
                style={{ width: 110, marginTop: 2 }}
              />
            </label>
            <label style={{ fontSize: 12 }}>
              End Row (optional)
              <input
                type="number"
                value={rangeEndRow}
                onChange={(e) => setRangeEndRow(e.target.value)}
                style={{ width: 110, marginTop: 2 }}
              />
            </label>
            <label style={{ fontSize: 12 }}>
              Dataset Name (optional)
              <input
                type="text"
                value={datasetName}
                onChange={(e) => setDatasetName(e.target.value)}
                style={{ width: 240, marginTop: 2 }}
              />
            </label>
            <label style={{ fontSize: 12 }}>
              Description (optional)
              <input
                type="text"
                value={datasetDescription}
                onChange={(e) => setDatasetDescription(e.target.value)}
                style={{ width: 260, marginTop: 2 }}
              />
            </label>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={() => void handleCreateDatasetFromRows()} disabled={loading !== null || rows.length === 0}>
              Create Dataset From Imported Data
            </button>
            <button onClick={() => void loadAll()} disabled={loading !== null}>
              Refresh
            </button>
          </div>
        </div>
      </details>

      {/* 2. Datasets Section */}
      <PanelTableSection
        title="Datasets"
        count={datasets.length}
        emptyMessage="No datasets registered. Create one from imported computed rows."
        isEmpty={datasets.length === 0}
      >
        <thead>
          <tr>
            <th>Select</th>
            <th>ID</th>
            <th>Name</th>
            <th>Wells</th>
            <th>Rows</th>
            <th>Valid</th>
            <th>Excluded</th>
            <th>Version</th>
            <th>Created</th>
          </tr>
        </thead>
        <tbody>
          {datasets.map((ds) => (
            <tr
              key={ds.id}
              style={{
                background: ds.id === selectedDatasetId ? "rgba(107,155,209,0.12)" : undefined,
              }}
            >
              <td>
                <input
                  type="radio"
                  name="cl-dataset"
                  checked={ds.id === selectedDatasetId}
                  onChange={() => setSelectedDatasetId(ds.id)}
                />
              </td>
              <td style={{ fontFamily: "Consolas, monospace", fontSize: 11 }}>{ds.id.slice(0, 8)}</td>
              <td>{ds.name}</td>
              <td>{ds.wellCount}</td>
              <td>{ds.rowCount}</td>
              <td>{ds.qualityStats.validRows}</td>
              <td>{ds.qualityStats.excludedRows}</td>
              <td>{ds.version}</td>
              <td>{fmtDate(ds.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </PanelTableSection>

      {/* 3. Baseline Evaluation Section */}
      <details open className="panel" style={{ marginBottom: 12 }}>
        <summary style={{ cursor: "pointer", fontSize: 14, fontWeight: 600, color: "#dde6f6" }}>
          Baseline Evaluation
        </summary>
        <div style={{ marginTop: 8, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <button
            onClick={() => void handleRunBaseline()}
            disabled={!selectedDatasetId || loading !== null}
          >
            Run Baseline Evaluation
          </button>
          <label style={{ fontSize: 12, color: "#9cb0cf", display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="checkbox"
              checked={baselineUseLinearResidual}
              onChange={(e) => setBaselineUseLinearResidual(e.target.checked)}
            />
            Offline linear residual (train mean correction on matches, then re-score)
          </label>
          {!selectedDatasetId && (
            <span style={{ fontSize: 11, color: "#8899b5" }}>Select a dataset first</span>
          )}
        </div>
        {baselineScore && (
          <div style={{ marginTop: 10 }}>
            <div style={{ display: "flex", gap: 16, alignItems: "center", marginBottom: 8 }}>
              <span style={{ fontSize: 13 }}>
                Overall Score:{" "}
                <strong style={{ color: "#6b9bd1" }}>
                  {fmtN(baselineScore.overallScore, 4)}
                </strong>
              </span>
              <span style={{ fontSize: 12, color: "#8899b5" }}>
                Matches: {baselineScore.matchCount}
              </span>
              <span style={{ fontSize: 12 }}>
                Guardrails: <GuardrailBadge passed={baselineScore.guardrails.passed} />
              </span>
            </div>
            <MetricsTable metrics={baselineScore.metrics} label="Score Metrics" />

            {/* Slice metrics */}
            {baselineScore.sliceMetrics.length > 0 && (
              <ScrollableTableDetails summary={`Slice Metrics (${baselineScore.sliceMetrics.length})`}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Slice</th>
                      <th>Matches</th>
                      <th>Mean Pos (m)</th>
                      <th>RMS Pos (m)</th>
                      <th>Mean TVD (m)</th>
                      <th>Mean Inc (deg)</th>
                      <th>Mean Azi (deg)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {baselineScore.sliceMetrics.map((s) => (
                      <tr key={s.sliceName}>
                        <td>{s.sliceName}</td>
                        <td>{s.matchCount}</td>
                        <td>{fmtN(s.meanPositionalErrorM, 4)}</td>
                        <td>{fmtN(s.rmsPositionalErrorM, 4)}</td>
                        <td>{fmtN(s.meanTvdErrorM, 4)}</td>
                        <td>{fmtN(s.meanIncErrorDeg, 4)}</td>
                        <td>{fmtN(s.meanAziErrorDeg, 4)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollableTableDetails>
            )}

            {/* Tail risk */}
            <details style={{ marginTop: 8 }}>
              <summary style={{ cursor: "pointer", fontSize: 12, color: "#9cb0cf" }}>
                Tail Risk
              </summary>
              <table className="data-table" style={{ maxWidth: 400, marginTop: 4 }}>
                <tbody>
                  <tr>
                    <td style={{ color: "#8899b5" }}>Worst Decile Mean (m)</td>
                    <td>{fmtN(baselineScore.tailRisk.worstDecileMeanErrorM, 4)}</td>
                  </tr>
                  <tr>
                    <td style={{ color: "#8899b5" }}>Worst Decile Max (m)</td>
                    <td>{fmtN(baselineScore.tailRisk.worstDecileMaxErrorM, 4)}</td>
                  </tr>
                  <tr>
                    <td style={{ color: "#8899b5" }}>P99 Positional (m)</td>
                    <td>{fmtN(baselineScore.tailRisk.p99PositionalErrorM, 4)}</td>
                  </tr>
                  <tr>
                    <td style={{ color: "#8899b5" }}>Exceeds Threshold</td>
                    <td>
                      {baselineScore.tailRisk.exceedsThresholdCount} (
                      {fmtN(baselineScore.tailRisk.exceedsThresholdPercent, 2)}%)
                    </td>
                  </tr>
                </tbody>
              </table>
            </details>

            {/* Guardrail details */}
            {!baselineScore.guardrails.passed && baselineScore.guardrails.failures.length > 0 && (
              <div
                style={{
                  marginTop: 8,
                  padding: "6px 10px",
                  borderRadius: 6,
                  background: "rgba(232,114,114,0.08)",
                  border: "1px solid #5a3030",
                  fontSize: 12,
                  color: "#e8a0a0",
                }}
              >
                <strong>Guardrail failures:</strong>
                <ul style={{ margin: "4px 0 0 16px", padding: 0 }}>
                  {baselineScore.guardrails.failures.map((f, i) => (
                    <li key={i}>{f}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </details>

      {/* 4. Optimisation Runs Section */}
      <details open className="panel" style={{ marginBottom: 12 }}>
        <summary style={{ cursor: "pointer", fontSize: 14, fontWeight: 600, color: "#dde6f6" }}>
          Optimisation
        </summary>
        <div style={{ display: "flex", gap: 12, alignItems: "flex-end", marginTop: 8, flexWrap: "wrap" }}>
          <label style={{ fontSize: 12 }}>
            Strategy
            <select
              value={optimStrategy}
              onChange={(e) => setOptimStrategy(e.target.value as "grid" | "random")}
              style={{ marginTop: 2 }}
            >
              <option value="grid">Grid Search</option>
              <option value="random">Random Search</option>
            </select>
          </label>
          <label style={{ fontSize: 12 }}>
            Max Iterations
            <input
              type="number"
              min={1}
              max={1000}
              value={maxIter}
              onChange={(e) => setMaxIter(Math.max(1, parseInt(e.target.value, 10) || 1))}
              style={{ width: 80, marginTop: 2 }}
            />
          </label>
          <button
            onClick={() => void handleRunOptimisation()}
            disabled={!selectedDatasetId || loading !== null}
          >
            Run Optimisation
          </button>
        </div>
        {optimResult && (
          <div style={{ marginTop: 10 }}>
            <table className="data-table" style={{ maxWidth: 480 }}>
              <tbody>
                <tr>
                  <td style={{ color: "#8899b5" }}>Run ID</td>
                  <td style={{ fontFamily: "Consolas, monospace", fontSize: 11 }}>
                    {optimResult.runId}
                  </td>
                </tr>
                <tr>
                  <td style={{ color: "#8899b5" }}>Status</td>
                  <td>{optimResult.status}</td>
                </tr>
                {optimResult.bestCandidate && (
                  <>
                    <tr>
                      <td style={{ color: "#8899b5" }}>Best Candidate</td>
                      <td style={{ fontFamily: "Consolas, monospace", fontSize: 11 }}>
                        {optimResult.bestCandidate.id.slice(0, 8)}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ color: "#8899b5" }}>Best Score</td>
                      <td>{fmtN(optimResult.bestCandidate.score.overallScore, 4)}</td>
                    </tr>
                    <tr>
                      <td style={{ color: "#8899b5" }}>vs Baseline</td>
                      <td>
                        {baselineScore
                          ? fmtN(
                              optimResult.bestCandidate.score.overallScore -
                                baselineScore.overallScore,
                              4,
                            )
                          : "-"}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ color: "#8899b5" }}>Runtime (ms)</td>
                      <td>{optimResult.bestCandidate.runtimeMs}</td>
                    </tr>
                  </>
                )}
              </tbody>
            </table>
          </div>
        )}
      </details>

      {/* 5. Candidate List Section */}
      <PanelTableSection
        title="Candidates"
        count={candidates.length}
        emptyMessage="No candidates. Run an optimisation to generate candidates."
        isEmpty={candidates.length === 0}
      >
        <thead>
          <tr>
            <th>ID</th>
            <th>Status</th>
            <th>Overall Score</th>
            <th>Mean Error (m)</th>
            <th>Runtime (ms)</th>
            <th>Created</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {candidates.map((c) => (
            <tr
              key={c.id}
              style={{
                background: c.id === selectedCandidateId ? "rgba(107,155,209,0.12)" : undefined,
                cursor: "pointer",
              }}
              onClick={() => void handleSelectCandidate(c.id)}
            >
              <td style={{ fontFamily: "Consolas, monospace", fontSize: 11 }}>{c.id.slice(0, 8)}</td>
              <td>
                <StatusBadge status={c.status} />
              </td>
              <td>{fmtN(c.score.overallScore, 4)}</td>
              <td>{fmtN(c.score.metrics.meanPositionalErrorM, 4)}</td>
              <td>{c.runtimeMs}</td>
              <td>{fmtDate(c.createdAt)}</td>
              <td>
                <button
                  style={{ padding: "2px 6px", fontSize: 11 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleSelectCandidate(c.id);
                  }}
                >
                  Compare
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </PanelTableSection>

      {/* 6. Candidate Comparison Section */}
      {comparison && selectedCandidate && (
        <details open className="panel" style={{ marginBottom: 12 }}>
          <summary style={{ cursor: "pointer", fontSize: 14, fontWeight: 600, color: "#dde6f6" }}>
            Comparison: {selectedCandidate.id.slice(0, 8)} vs Baseline
          </summary>
          <div style={{ marginTop: 8 }}>
            <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
              <span style={{ fontSize: 13 }}>
                Score Delta:{" "}
                <strong
                  style={{
                    color: comparison.scoreDelta < 0 ? "#6bcc8a" : comparison.scoreDelta > 0 ? "#e87272" : "#dde6f6",
                  }}
                >
                  {comparison.scoreDelta > 0 ? "+" : ""}
                  {fmtN(comparison.scoreDelta, 4)}
                </strong>
              </span>
              <span style={{ fontSize: 12 }}>
                Guardrails: <GuardrailBadge passed={comparison.guardrailsPassed} />
              </span>
              <span
                style={{
                  fontSize: 12,
                  padding: "2px 8px",
                  borderRadius: 4,
                  background:
                    comparison.recommendation === "promote"
                      ? "rgba(107,204,138,0.15)"
                      : comparison.recommendation === "reject"
                        ? "rgba(232,114,114,0.15)"
                        : "rgba(107,155,209,0.1)",
                  color:
                    comparison.recommendation === "promote"
                      ? "#6bcc8a"
                      : comparison.recommendation === "reject"
                        ? "#e87272"
                        : "#6b9bd1",
                }}
              >
                Recommendation: {comparison.recommendation}
              </span>
            </div>

            {/* Delta metrics */}
            <div style={{ marginBottom: 10 }}>
              <h4 style={{ margin: "6px 0", fontSize: 12, color: "#9cb0cf" }}>Improvement Chart</h4>
              <div
                style={{
                  height: 220,
                  border: "1px solid #2d3a52",
                  borderRadius: 6,
                  padding: 8,
                  background: "#111923",
                }}
              >
                <Bar
                  options={improvementChartOptions}
                  data={{
                    labels: improvementChartLabels,
                    datasets: [
                      {
                        label: "Improvement (higher is better)",
                        data: improvementChartData,
                        backgroundColor: improvementBarColors,
                        borderColor: improvementBarColors,
                        borderWidth: 1,
                      },
                    ],
                  }}
                />
              </div>
            </div>
            <DeltaMetricsTable
              baseline={comparison.baselineScore.metrics}
              candidate={comparison.candidateScore.metrics}
              deltas={comparison.metricDeltas}
            />

            {/* Slice comparisons */}
            {comparison.sliceComparisons.length > 0 && (
              <ScrollableTableDetails summary={`Slice Comparisons (${comparison.sliceComparisons.length})`}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Slice</th>
                      <th>Baseline Mean (m)</th>
                      <th>Candidate Mean (m)</th>
                      <th>Improvement</th>
                    </tr>
                  </thead>
                  <tbody>
                    {comparison.sliceComparisons.map((s) => (
                      <tr key={s.sliceName}>
                        <td>{s.sliceName}</td>
                        <td>{fmtN(s.baselineMeanErr, 4)}</td>
                        <td>{fmtN(s.candidateMeanErr, 4)}</td>
                        <td
                          style={{
                            color: s.improvement > 0 ? "#6bcc8a" : s.improvement < 0 ? "#e87272" : "#dde6f6",
                          }}
                        >
                          {s.improvement > 0 ? "+" : ""}
                          {fmtN(s.improvement, 2)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollableTableDetails>
            )}

            {/* Action buttons */}
            <div
              style={{
                marginTop: 10,
                marginBottom: 8,
                padding: "8px 10px",
                borderRadius: 6,
                border: "1px solid #2d3a52",
                background: "#121c28",
              }}
            >
              <label style={{ fontSize: 12, color: "#c7d4ea", display: "flex", gap: 6, alignItems: "center" }}>
                <input
                  type="checkbox"
                  checked={enforcePromotionGuardrails}
                  onChange={(e) => setEnforcePromotionGuardrails(e.target.checked)}
                />
                Enforce promotion restrictions (guardrails + baseline improvement checks)
              </label>
              {!enforcePromotionGuardrails && (
                <div style={{ marginTop: 6, fontSize: 11, color: "#e8a0a0" }}>
                  Restrictions disabled. Approve/Active transitions can bypass guardrail failures.
                </div>
              )}
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
              <button
                style={{ background: "rgba(107,204,138,0.15)", color: "#6bcc8a", borderColor: "#3a6b4a" }}
                onClick={() => void handlePromote(selectedCandidate.id, "approved")}
                disabled={loading !== null}
              >
                Approve
              </button>
              <button
                style={{ background: "rgba(232,114,114,0.12)", color: "#e87272", borderColor: "#5a3030" }}
                onClick={() => void handlePromote(selectedCandidate.id, "rejected")}
                disabled={loading !== null}
              >
                Reject
              </button>
              <button
                onClick={() => void handlePromote(selectedCandidate.id, "archived")}
                disabled={loading !== null}
              >
                Archive
              </button>
            </div>
          </div>
        </details>
      )}

      {/* 7. Audit Section */}
      {selectedCandidate && (
        <details className="panel" style={{ marginBottom: 12 }}>
          <summary style={{ cursor: "pointer", fontSize: 14, fontWeight: 600, color: "#dde6f6" }}>
            Audit: {selectedCandidate.id.slice(0, 8)}
          </summary>
          <div style={{ marginTop: 8 }}>
            <table className="data-table" style={{ maxWidth: 560 }}>
              <tbody>
                <tr>
                  <td style={{ color: "#8899b5" }}>Candidate ID</td>
                  <td style={{ fontFamily: "Consolas, monospace", fontSize: 11 }}>
                    {selectedCandidate.id}
                  </td>
                </tr>
                <tr>
                  <td style={{ color: "#8899b5" }}>Parent ID</td>
                  <td style={{ fontFamily: "Consolas, monospace", fontSize: 11 }}>
                    {selectedCandidate.parentId || "-"}
                  </td>
                </tr>
                <tr>
                  <td style={{ color: "#8899b5" }}>Dataset ID</td>
                  <td style={{ fontFamily: "Consolas, monospace", fontSize: 11 }}>
                    {selectedCandidate.datasetId}
                  </td>
                </tr>
                <tr>
                  <td style={{ color: "#8899b5" }}>Dataset Version</td>
                  <td>{selectedCandidate.datasetVersion}</td>
                </tr>
                <tr>
                  <td style={{ color: "#8899b5" }}>Scoring Version</td>
                  <td>{selectedCandidate.scoringVersion}</td>
                </tr>
                <tr>
                  <td style={{ color: "#8899b5" }}>Residual Model</td>
                  <td style={{ fontFamily: "Consolas, monospace", fontSize: 11 }}>
                    {selectedCandidate.residualModelRef || "-"}
                  </td>
                </tr>
                <tr>
                  <td style={{ color: "#8899b5" }}>Config ID</td>
                  <td style={{ fontFamily: "Consolas, monospace", fontSize: 11 }}>
                    {selectedCandidate.overlayConfig.id}
                  </td>
                </tr>
                <tr>
                  <td style={{ color: "#8899b5" }}>Config Version</td>
                  <td>{selectedCandidate.overlayConfig.version}</td>
                </tr>
                <tr>
                  <td style={{ color: "#8899b5" }}>Config Description</td>
                  <td>{selectedCandidate.overlayConfig.description}</td>
                </tr>
                <tr>
                  <td style={{ color: "#8899b5" }}>Status</td>
                  <td>
                    <StatusBadge status={selectedCandidate.status} />
                  </td>
                </tr>
                <tr>
                  <td style={{ color: "#8899b5" }}>Created</td>
                  <td>{fmtDate(selectedCandidate.createdAt)}</td>
                </tr>
                {selectedCandidate.promotedAt && (
                  <tr>
                    <td style={{ color: "#8899b5" }}>Promoted</td>
                    <td>
                      {fmtDate(selectedCandidate.promotedAt)}
                      {selectedCandidate.promotedBy
                        ? ` by ${selectedCandidate.promotedBy}`
                        : ""}
                    </td>
                  </tr>
                )}
                <tr>
                  <td style={{ color: "#8899b5" }}>Runtime (ms)</td>
                  <td>{selectedCandidate.runtimeMs}</td>
                </tr>
                {selectedCandidate.notes && (
                  <tr>
                    <td style={{ color: "#8899b5" }}>Notes</td>
                    <td>{selectedCandidate.notes}</td>
                  </tr>
                )}
              </tbody>
            </table>

            {/* Overlay config parameters */}
            {Object.keys(selectedCandidate.overlayConfig.parameters).length > 0 && (
              <details style={{ marginTop: 8 }}>
                <summary style={{ cursor: "pointer", fontSize: 12, color: "#9cb0cf" }}>
                  Overlay Config Parameters (
                  {Object.keys(selectedCandidate.overlayConfig.parameters).length})
                </summary>
                <div className="grid-wrap" style={{ maxHeight: 260, marginTop: 4 }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Parameter</th>
                        <th>Value</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(selectedCandidate.overlayConfig.parameters).map(
                        ([key, val]) => (
                          <tr key={key}>
                            <td style={{ fontFamily: "Consolas, monospace", fontSize: 11 }}>
                              {key}
                            </td>
                            <td>{fmtN(val, 6)}</td>
                          </tr>
                        ),
                      )}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
          </div>
        </details>
      )}
    </div>
  );
}
