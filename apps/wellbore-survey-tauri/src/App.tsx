import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Command } from "@tauri-apps/plugin-shell";
import ReactMarkdown from "react-markdown";
import {
  endWitsStreamSession,
  ingestCsvChunks,
  ingestCsvFile,
  type IngestProgress,
  ingestWitsMergedFrames,
  persistIngestNow,
  runDownstreamFromStore
} from "./ingest/ingestEngine";
import { DataGrid, type GridColumn } from "./components/DataGrid";
import { PlaybackControls } from "./components/PlaybackControls";
import { PlotPanels } from "./components/PlotPanels";
import { SettingsPanel } from "./components/SettingsPanel";
import { StatusPanel } from "./components/StatusPanel";
import { SidetrackLineageDiagram } from "./components/SidetrackLineageDiagram";
import { BlockingOverlay, HeaderWorkBadge } from "./components/WorkIndicator";
import { ClosedLoopPage } from "./closedloop/ClosedLoopPage";
import { loadSettings, saveSettings } from "./settings/store";
import type { AppSettings, ComputedRow, WitsRecord } from "./data/types";
import { buildWitsMergePolicy, WitsFrameMergeCache } from "./data/witsMerge";

type TabId = "main" | "projections" | "settings" | "help" | "closedloop";

async function* streamToAsyncTextChunks(stream: ReadableStream<string>): AsyncGenerator<string, void, undefined> {
  const reader = stream.getReader();
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      if (typeof next.value === "string" && next.value.length > 0) {
        yield next.value;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

const HELP_DOC_MODULES = import.meta.glob(["../../../docs/user/README.md"], {
  eager: true,
  query: "?raw",
  import: "default"
}) as Record<string, string>;

const HELP_DOCS = Object.entries(HELP_DOC_MODULES)
  .map(([path, content]) => {
    const normalizedPath = path.replace(/^(\.\.\/)+/, "");
    return {
      path: normalizedPath,
      title: normalizedPath.replace(/^docs\//, "").replace(/\.md$/i, ""),
      content
    };
  })
  .sort((a, b) => a.path.localeCompare(b.path));

const MAX_UI_ROWS = 100000;

const SURVEY_COLUMNS: GridColumn[] = [
  { key: "timestamp", label: "Timestamp" },
  { key: "rowIndex", label: "Row" },
  { key: "holeDepthM", label: "Hole Depth (m)" },
  { key: "md", label: "MD (m)" },
  { key: "gammaMd", label: "Gamma MD (m)" },
  { key: "bhaId", label: "BHA" },
  { key: "cl", label: "CL (m)" },
  { key: "rigState", label: "Rig State" },
  { key: "rigSubState", label: "Rig SubState" },
  { key: "rigStateCode", label: "IADC Code" },
  { key: "rigStateConfidence", label: "State Conf" },
  { key: "rigStateReason", label: "State Reason" },
  { key: "incComputedDeg", label: "Inc (deg)" },
  { key: "aziComputedDeg", label: "Azi (deg)" },
  { key: "tfComputedDeg", label: "TF (deg)" },
  { key: "tvd", label: "TVD (m)" },
  { key: "ns", label: "NS (m)" },
  { key: "ew", label: "EW (m)" },
  { key: "vsec", label: "VSEC (m)" },
  { key: "gravTotalMg", label: "Grav (milli-g)" },
  { key: "magTotalNt", label: "Mag (nT)" },
  { key: "dipDeg", label: "Dip (deg)" },
  { key: "qcDebug", label: "QC Debug" },
  { key: "sucopMode", label: "SUCOP Mode" },
  { key: "sucopState", label: "SUCOP State" },
  { key: "sucopAllow", label: "SUCOP Allow" },
  { key: "sucopObservability", label: "S_obs" },
  { key: "sucopPredictedAxialNt", label: "Pred Axial (nT)" },
  { key: "sucopReasonCodes", label: "SUCOP Reasons" },
  { key: "surveySource", label: "Source" },
  { key: "sidetrackId", label: "ST" },
  { key: "skipReason", label: "Skip Reason" }
];

const PROJECTION_COLUMNS: GridColumn[] = [
  { key: "rowIndex", label: "Row" },
  { key: "timestamp", label: "Timestamp" },
  { key: "holeDepthM", label: "Hole Depth (m)" },
  { key: "bitDepthM", label: "Bit Depth (m)" },
  { key: "md", label: "MD (m)" },
  { key: "cl", label: "CL (m)" },
  { key: "projectionAdvanceMdM", label: "AdvanceMD (m)" },
  { key: "projectionMethodId", label: "Proj method" },
  { key: "projectionConfidenceClass", label: "Conf class" },
  { key: "projectionConfidenceScore", label: "Conf score" },
  { key: "projectionSelectionReason", label: "Selection" },
  { key: "projFrameUsed", label: "Frame Used" },
  { key: "projToolfaceUsedDeg", label: "TF Used (deg)" },
  { key: "projDlsDegPer30m", label: "Proj DLS (deg/30m)" },
  { key: "projIncOffsetDeg", label: "Inc Offset (deg)" },
  { key: "incComputedDeg", label: "Inc (deg)" },
  { key: "aziComputedDeg", label: "Azi (deg)" },
  { key: "tvd", label: "TVD (m)" },
  { key: "ns", label: "NS (m)" },
  { key: "ew", label: "EW (m)" },
  { key: "vsec", label: "VSEC (m)" },
  { key: "deltaTvdWellboreM", label: "dTVD vs WB (m)" },
  { key: "deltaNsWellboreM", label: "dNS vs WB (m)" },
  { key: "deltaEwWellboreM", label: "dEW vs WB (m)" },
  { key: "deltaVsecWellboreM", label: "dVSEC vs WB (m)" },
  { key: "ropMPerHr", label: "ROP (m/hr)" },
  { key: "rpm", label: "RPM" },
  { key: "rigState", label: "Rig State" },
  { key: "rigSubState", label: "Rig SubState" },
  { key: "sidetrackId", label: "ST" }
];

interface SidetrackSummaryRow {
  sidetrackId: number;
  parentSidetrackId: number | null;
  bhaName: string;
  bitLeadM: number | null;
  startDate: string;
  endDate: string;
  startHdM: number | null;
  finishHdM: number | null;
  tieOnTvd: number | null;
  tieOnVsec: number | null;
  lengthM: number | null;
}

function finiteNumber(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function fmtNum(value: number | null, digits = 2): string {
  return value === null ? "-" : value.toFixed(digits);
}

function sidetrackName(sidetrackId: number): string {
  return `ST${sidetrackId + 1}`;
}

function bhaNameAndBitLead(settings: AppSettings, bhaId: string | null): { name: string; bitLeadM: number | null } {
  if (bhaId === null) {
    return { name: "-", bitLeadM: null };
  }
  const bha = settings.bhaConfigs.find((b) => b.id === bhaId);
  return { name: bha?.name ?? bhaId, bitLeadM: bha?.bitLeadM ?? null };
}

export default function App(): JSX.Element {
  const isNativeTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  const [settings, setSettings] = useState(loadSettings());
  const [rows, setRows] = useState<ComputedRow[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [current, setCurrent] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [witsConnected, setWitsConnected] = useState(false);
  const [activeTab, setActiveTab] = useState<TabId>("main");
  const [activeSurveySidetrackId, setActiveSurveySidetrackId] = useState<number | null>(null);
  const [latestSessionId, setLatestSessionId] = useState<string | null>(null);
  const [blockingMessage, setBlockingMessage] = useState<string | null>(null);
  const [blockingDetail, setBlockingDetail] = useState<string | null>(null);
  const [surveyCalcDepth, setSurveyCalcDepth] = useState(0);
  const timer = useRef<number | null>(null);
  const witsFlushTimer = useRef<number | null>(null);
  const witsMergeCacheRef = useRef(new WitsFrameMergeCache(buildWitsMergePolicy(settings)));
  const witsMergePolicyRef = useRef(JSON.stringify(buildWitsMergePolicy(settings)));
  const settingsRef = useRef(settings);
  const csvFileInputRef = useRef<HTMLInputElement | null>(null);
  const uiRowCapNotifiedRef = useRef(false);

  const pushError = (message: string): void => {
    setErrors((prev) => [...prev, message].slice(-100));
  };

  const applyRowsToUi = (nextRows: ComputedRow[], seekToEnd: boolean): void => {
    const dropped = Math.max(0, nextRows.length - MAX_UI_ROWS);
    const cappedRows = dropped > 0 ? nextRows.slice(dropped) : nextRows;
    setRows(cappedRows);
    setCurrent((prev) => {
      if (seekToEnd) {
        return cappedRows.length > 0 ? cappedRows.length - 1 : 0;
      }
      if (cappedRows.length === 0) return 0;
      return Math.min(prev, cappedRows.length - 1);
    });
    if (dropped > 0 && !uiRowCapNotifiedRef.current) {
      uiRowCapNotifiedRef.current = true;
      setErrors((old) => [...old, `ui_row_cap_applied kept_last_${MAX_UI_ROWS}_rows dropped_${dropped}`].slice(-100));
    }
  };

  useEffect(() => {
    saveSettings(settings);
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    const onUnload = (): void => {
      void persistIngestNow();
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, []);

  useEffect(() => {
    if (!import.meta.env.DEV && isNativeTauri) {
      Command.sidecar("bridge", [], { env: { WBS_EMBEDDED: "1" } })
        .spawn()
        .catch((err) => console.warn("Could not spawn bridge sidecar:", err));
    }
  }, [isNativeTauri]);

  useEffect(() => {
    const setup = async () => {
      if (!isNativeTauri) {
        return;
      }
      let downstreamInFlight = false;
      let pendingSessionId: string | null = null;

      const runDownstreamCoalesced = (sessionId: string, activeSettings: AppSettings): void => {
        if (downstreamInFlight) {
          // Coalesce bursts of updates while a recompute is already running.
          pendingSessionId = sessionId;
          return;
        }
        downstreamInFlight = true;
        setSurveyCalcDepth((n) => n + 1);
        void runDownstreamFromStore(activeSettings, sessionId)
          .then((result) => {
            applyRowsToUi(result.rows, false);
            setErrors((old) => [...old, ...result.errors].slice(-100));
          })
          .catch((err) => {
            setErrors((old) => [...old, `downstream_recompute_failed ${String(err)}`].slice(-100));
          })
          .finally(() => {
            downstreamInFlight = false;
            setSurveyCalcDepth((n) => Math.max(0, n - 1));
            if (pendingSessionId) {
              const nextSessionId = pendingSessionId;
              pendingSessionId = null;
              runDownstreamCoalesced(nextSessionId, settingsRef.current);
            }
          });
      };

      const clearWitsFlushTimer = (): void => {
        if (witsFlushTimer.current !== null) {
          window.clearTimeout(witsFlushTimer.current);
          witsFlushTimer.current = null;
        }
      };

      const appendMergedFrames = (mergedFrames: WitsRecord[][], activeSettings = settingsRef.current): void => {
        if (mergedFrames.length === 0) return;
        const label = `${activeSettings.witsHost}:${activeSettings.witsPort}`;
        void ingestWitsMergedFrames(activeSettings, mergedFrames, Date.now(), label)
          .then((ingest) => {
            if (!ingest.sessionId) return;
            setLatestSessionId(ingest.sessionId);
            if (ingest.rejected > 0) {
              setErrors((old) => [...old, `ingest_rejected ${ingest.rejected} frame(s)`].slice(-100));
            }
            runDownstreamCoalesced(ingest.sessionId, activeSettings);
          })
          .catch((err) => {
            setErrors((old) => [...old, `ingest_wits_failed ${String(err)}`].slice(-100));
          });
      };

      const scheduleWitsFlushTimer = (): void => {
        clearWitsFlushTimer();
        const waitMs = witsMergeCacheRef.current.msUntilDeadline(Date.now());
        if (waitMs === null) return;
        witsFlushTimer.current = window.setTimeout(() => {
          appendMergedFrames(witsMergeCacheRef.current.flushExpired(Date.now()));
          scheduleWitsFlushTimer();
        }, Math.max(1, waitMs));
      };

      const offStatus = await listen<{ connected: boolean }>("wits-status", (evt) => {
        const connected = evt.payload.connected;
        setWitsConnected(connected);
        if (!connected) {
          appendMergedFrames(witsMergeCacheRef.current.flushAll());
          clearWitsFlushTimer();
          void endWitsStreamSession();
        }
      });
      const offLog = await listen<string>("wits-log", (evt) => {
        setErrors((prev) => [...prev, String(evt.payload)].slice(-100));
      });
      const offFrame = await listen<{ records: WitsRecord[] }>("wits-frame", (evt) => {
        const activeSettings = settingsRef.current;
        const nextPolicy = buildWitsMergePolicy(activeSettings);
        const nextPolicyKey = JSON.stringify(nextPolicy);
        if (nextPolicyKey !== witsMergePolicyRef.current) {
          appendMergedFrames(witsMergeCacheRef.current.flushAll(), activeSettings);
          witsMergeCacheRef.current = new WitsFrameMergeCache(nextPolicy);
          witsMergePolicyRef.current = nextPolicyKey;
        }
        const flushedFrames = witsMergeCacheRef.current.ingest(
          evt.payload.records,
          Date.now(),
          activeSettings.witsMappings,
          activeSettings.csvSentinels
        );
        appendMergedFrames(flushedFrames, activeSettings);
        scheduleWitsFlushTimer();
      });
      return () => {
        clearWitsFlushTimer();
        offStatus();
        offLog();
        offFrame();
      };
    };
    void setup();
  }, [isNativeTauri]);

  useEffect(() => {
    if (!playing || rows.length === 0) {
      if (timer.current !== null) {
        window.clearInterval(timer.current);
        timer.current = null;
      }
      return;
    }
    timer.current = window.setInterval(() => {
      setCurrent((v) => (v + 1 >= rows.length ? rows.length - 1 : v + 1));
    }, Math.max(50, 500 / speed));
    return () => {
      if (timer.current !== null) {
        window.clearInterval(timer.current);
      }
    };
  }, [playing, speed, rows.length]);

  const visibleRows = useMemo(() => rows.slice(0, current + 1), [rows, current]);
  const replayRow = useMemo(() => {
    if (rows.length === 0) return null;
    const idx = Math.max(0, Math.min(current, rows.length - 1));
    return rows[idx];
  }, [rows, current]);
  const rowByRowIndex = useMemo(() => {
    const byIndex = new Map<number, ComputedRow>();
    for (let i = 0; i < rows.length; i += 1) {
      byIndex.set(rows[i].rowIndex, rows[i]);
    }
    return byIndex;
  }, [rows]);
  const surveyRows = useMemo(() => visibleRows.filter((r) => r.surveyAccepted), [visibleRows]);
  const surveyRowsBySidetrack = useMemo(() => {
    const grouped = new Map<number, ComputedRow[]>();
    for (const row of surveyRows) {
      const bucket = grouped.get(row.sidetrackId);
      if (bucket) {
        bucket.push(row);
      } else {
        grouped.set(row.sidetrackId, [row]);
      }
    }
    return [...grouped.entries()].sort((a, b) => a[0] - b[0]);
  }, [surveyRows]);
  const projectionRows = useMemo(() => visibleRows.filter((r) => r.isProjection), [visibleRows]);
  useEffect(() => {
    if (surveyRowsBySidetrack.length === 0) {
      if (activeSurveySidetrackId !== null) {
        setActiveSurveySidetrackId(null);
      }
      return;
    }
    const hasCurrent = activeSurveySidetrackId !== null && surveyRowsBySidetrack.some(([sidetrackId]) => sidetrackId === activeSurveySidetrackId);
    if (!hasCurrent) {
      setActiveSurveySidetrackId(surveyRowsBySidetrack[0][0]);
    }
  }, [surveyRowsBySidetrack, activeSurveySidetrackId]);
  const sidetrackSummaryRows = useMemo<SidetrackSummaryRow[]>(() => {
    const acceptedBySidetrack = new Map<number, ComputedRow[]>();
    for (let i = 0; i < visibleRows.length; i += 1) {
      const row = visibleRows[i];
      if (!row.surveyAccepted) continue;
      const bucket = acceptedBySidetrack.get(row.sidetrackId);
      if (bucket) {
        bucket.push(row);
      } else {
        acceptedBySidetrack.set(row.sidetrackId, [row]);
      }
    }

    const out: SidetrackSummaryRow[] = [];
    for (const [sidetrackId, stRows] of acceptedBySidetrack.entries()) {
      if (stRows.length === 0) continue;
      const orderedRows = [...stRows].sort((a, b) => a.rowIndex - b.rowIndex);
      const firstRow = orderedRows[0];
      const lastRow = orderedRows[orderedRows.length - 1];
      const kickoffRow = orderedRows.find((r) => r.isSidetrackKickoff) ?? firstRow;
      const tieOnRowIdx = kickoffRow.tieOnRowIdx;
      const tieOn = tieOnRowIdx !== null ? rowByRowIndex.get(tieOnRowIdx) ?? null : null;

      const startHdM = finiteNumber(firstRow.holeDepthM);
      const finishHdM = finiteNumber(lastRow.holeDepthM);
      const tieOnTvd = finiteNumber(tieOn?.tvd);
      const tieOnVsec = finiteNumber(tieOn?.vsec);
      const lengthM = startHdM !== null && finishHdM !== null ? finishHdM - startHdM : null;

      out.push({
        sidetrackId,
        parentSidetrackId: kickoffRow.parentSidetrackId,
        bhaName: bhaNameAndBitLead(settings, kickoffRow.bhaId ?? null).name,
        bitLeadM: bhaNameAndBitLead(settings, kickoffRow.bhaId ?? null).bitLeadM,
        startDate: firstRow.timestamp || "-",
        endDate: lastRow.timestamp || "-",
        startHdM,
        finishHdM,
        tieOnTvd,
        tieOnVsec,
        lengthM
      });
    }

    out.sort((a, b) => a.sidetrackId - b.sidetrackId);
    return out;
  }, [visibleRows, rowByRowIndex, settings]);

  const processCsvText = async (text: string, sourceLabel: string): Promise<void> => {
    setSurveyCalcDepth((n) => n + 1);
    uiRowCapNotifiedRef.current = false;
    try {
      setBlockingMessage("Importing CSV...");
      setBlockingDetail("Parsing rows and writing to local database");
      const ingest = await ingestCsvFile(settings, text, sourceLabel);
      setLatestSessionId(ingest.sessionId);
      setBlockingMessage("Calculating surveys...");
      setBlockingDetail(`Rows imported: ${ingest.insertedRows}; rejected: ${ingest.rejected}`);
      const downstreamStarted = performance.now();
      const result = await runDownstreamFromStore(settings, ingest.sessionId);
      const downstreamMs = performance.now() - downstreamStarted;
      applyRowsToUi(result.rows, true);
      const nextErrors = [...result.errors];
      if (ingest.rejected > 0) {
        nextErrors.push(`ingest_rejected ${ingest.rejected} row(s)`);
      }
      nextErrors.push(
        `perf_import parse_ms=${ingest.parseMs.toFixed(0)} finalize_ms=${ingest.finalizeMs.toFixed(0)} total_ms=${ingest.totalMs.toFixed(0)}`
      );
      nextErrors.push(`perf_downstream total_ms=${downstreamMs.toFixed(0)} rows=${result.rows.length}`);
      setErrors(nextErrors);
    } finally {
      setSurveyCalcDepth((n) => Math.max(0, n - 1));
      setBlockingDetail(null);
    }
  };

  const processCsvChunks = async (chunks: AsyncIterable<string>, sourceLabel: string): Promise<void> => {
    setSurveyCalcDepth((n) => n + 1);
    uiRowCapNotifiedRef.current = false;
    try {
      setBlockingMessage("Importing CSV...");
      setBlockingDetail("Starting stream parse...");
      const onProgress = (progress: IngestProgress): void => {
        if (progress.phase === "finalizing") {
          setBlockingMessage("Finalizing import...");
          setBlockingDetail(`Rows read: ${progress.rowsRead}; inserted: ${progress.insertedRows}; rejected: ${progress.rejectedRows}`);
          return;
        }
        setBlockingMessage("Importing CSV...");
        setBlockingDetail(`Rows read: ${progress.rowsRead}; inserted: ${progress.insertedRows}; rejected: ${progress.rejectedRows}`);
      };
      const ingest = await ingestCsvChunks(settings, chunks, sourceLabel, onProgress);
      setLatestSessionId(ingest.sessionId);
      setBlockingMessage("Calculating surveys...");
      setBlockingDetail(`Rows imported: ${ingest.insertedRows}; rejected: ${ingest.rejected}`);
      const downstreamStarted = performance.now();
      const result = await runDownstreamFromStore(settings, ingest.sessionId);
      const downstreamMs = performance.now() - downstreamStarted;
      applyRowsToUi(result.rows, true);
      const nextErrors = [...result.errors];
      if (ingest.rejected > 0) {
        nextErrors.push(`ingest_rejected ${ingest.rejected} row(s)`);
      }
      nextErrors.push(
        `perf_import parse_ms=${ingest.parseMs.toFixed(0)} finalize_ms=${ingest.finalizeMs.toFixed(0)} total_ms=${ingest.totalMs.toFixed(0)}`
      );
      nextErrors.push(`perf_downstream total_ms=${downstreamMs.toFixed(0)} rows=${result.rows.length}`);
      setErrors(nextErrors);
    } finally {
      setSurveyCalcDepth((n) => Math.max(0, n - 1));
      setBlockingDetail(null);
    }
  };

  const handleRecalc = async (): Promise<void> => {
    if (!latestSessionId) {
      pushError("recalc_failed no_active_session");
      return;
    }
    try {
      setBlockingMessage("Calculating surveys...");
      setBlockingDetail("Re-running downstream processing for current session");
      const downstreamStarted = performance.now();
      const result = await runDownstreamFromStore(settings, latestSessionId);
      const downstreamMs = performance.now() - downstreamStarted;
      applyRowsToUi(result.rows, true);
      setErrors([...result.errors, `perf_downstream total_ms=${downstreamMs.toFixed(0)} rows=${result.rows.length}`]);
    } catch (err) {
      pushError(`recalc_failed ${String(err)}`);
    } finally {
      setBlockingMessage(null);
      setBlockingDetail(null);
    }
  };

  const handleFlushData = async (): Promise<void> => {
    try {
      await endWitsStreamSession();
    } catch {
      // Best-effort cleanup; UI state still clears.
    }
    witsMergeCacheRef.current.flushAll();
    setRows([]);
    uiRowCapNotifiedRef.current = false;
    setErrors([]);
    setCurrent(0);
    setPlaying(false);
    setWitsConnected(false);
    setLatestSessionId(null);
  };

  const handleLoadCsv = async (): Promise<void> => {
    try {
      csvFileInputRef.current?.click();
    } catch (err) {
      pushError(`load_csv_failed ${String(err)}`);
      setBlockingMessage(null);
      setBlockingDetail(null);
    }
  };

  const handleStartWits = async (): Promise<void> => {
    try {
      if (!isNativeTauri) {
        pushError("start_wits_unavailable_in_browser");
        return;
      }
      await invoke("start_wits_client", {
        host: settings.witsHost,
        port: settings.witsPort
      });
    } catch (err) {
      pushError(`start_wits_failed ${String(err)}`);
    }
  };

  const handleStopWits = async (): Promise<void> => {
    try {
      if (!isNativeTauri) {
        pushError("stop_wits_unavailable_in_browser");
        return;
      }
      await invoke("stop_wits_client");
    } catch (err) {
      pushError(`stop_wits_failed ${String(err)}`);
    }
  };

  const handleCsvFileInput = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    try {
      setBlockingMessage("Reading file...");
      setBlockingDetail("Loading CSV from selected file");
      if (typeof TextDecoderStream !== "undefined" && typeof file.stream === "function") {
        const textStream = file.stream().pipeThrough(new TextDecoderStream());
        await processCsvChunks(streamToAsyncTextChunks(textStream), file.name || "upload.csv");
      } else {
        const text = await file.text();
        await processCsvText(text, file.name || "upload.csv");
      }
      setBlockingMessage(null);
      setBlockingDetail(null);
    } catch (err) {
      pushError(`read_csv_file_failed ${String(err)}`);
      setBlockingMessage(null);
      setBlockingDetail(null);
    } finally {
      event.target.value = "";
    }
  };

  return (
    <main>
      <header>
        <div className="header-left">
          <h1>GoSurveys</h1>
          <HeaderWorkBadge active={surveyCalcDepth > 0} label="Recalculating surveys..." />
        </div>
        <div className="actions">
          <button onClick={() => void handleLoadCsv()}>Load CSV</button>
          <button onClick={() => void handleRecalc()} disabled={!latestSessionId}>
            Recalc
          </button>
          <button onClick={() => void handleFlushData()}>Flush data</button>
          <button onClick={() => void handleStartWits()}>Start WITS</button>
          <button onClick={() => void handleStopWits()}>Stop WITS</button>
        </div>
      </header>
      {blockingMessage !== null ? <BlockingOverlay message={blockingMessage} detail={blockingDetail ?? undefined} /> : null}
      {!isNativeTauri && (
        <div className="panel">
          Browser mode detected. Run with <code>npm run tauri dev</code> for WITS commands and native dialogs.
        </div>
      )}
      <input ref={csvFileInputRef} type="file" accept=".csv,text/csv" style={{ display: "none" }} onChange={handleCsvFileInput} />

      <nav className="tab-bar">
        <button className={activeTab === "main" ? "tab active" : "tab"} onClick={() => setActiveTab("main")}>
          Surveys + Plots
        </button>
        <button className={activeTab === "projections" ? "tab active" : "tab"} onClick={() => setActiveTab("projections")}>
          Projections ({projectionRows.length})
        </button>
        <button className={activeTab === "settings" ? "tab active" : "tab"} onClick={() => setActiveTab("settings")}>
          Settings
        </button>
        <button className={activeTab === "closedloop" ? "tab active" : "tab"} onClick={() => setActiveTab("closedloop")}>
          Projection Optimisation
        </button>
        <button className={activeTab === "help" ? "tab active" : "tab"} onClick={() => setActiveTab("help")}>
          Help
        </button>
      </nav>

      {activeTab === "main" && (
        <>
          <section className={witsConnected ? "main-top-row wits-connected" : "main-top-row"}>
            {!witsConnected && (
              <div>
                <PlaybackControls
                  current={current}
                  total={rows.length}
                  speed={speed}
                  playing={playing}
                  currentRow={replayRow}
                  onSeek={setCurrent}
                  onPlayToggle={() => setPlaying((v) => !v)}
                  onSpeed={setSpeed}
                />
              </div>
            )}
            <div>
              <StatusPanel
                witsConnected={witsConnected}
                lastTimestamp={visibleRows.length > 0 ? visibleRows[visibleRows.length - 1].timestamp : ""}
                messages={errors}
              />
            </div>
          </section>
          <section className="secondary-row">
            <section className="panel lineage-panel">
              <h3>Sidetracks</h3>
              <SidetrackLineageDiagram rows={visibleRows} chartHeight={360} />
            </section>
            <section className="panel sidetrack-summary-panel">
              <h3>Sidetrack Summary</h3>
              <div className="grid-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>ST Name</th>
                      <th>Parent ST</th>
                      <th>BHA Name</th>
                      <th>Bit Lead (m)</th>
                      <th>Start Date</th>
                      <th>End Date</th>
                      <th>Start HD (m)</th>
                      <th>Finish HD (m)</th>
                      <th>Tie on TVD</th>
                      <th>Tie on VSEC</th>
                      <th>Length (m)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sidetrackSummaryRows.map((r) => (
                      <tr key={`sidetrack-summary-${r.sidetrackId}`}>
                        <td>{sidetrackName(r.sidetrackId)}</td>
                        <td>{r.parentSidetrackId === null ? "-" : sidetrackName(r.parentSidetrackId)}</td>
                        <td>{r.bhaName}</td>
                        <td>{fmtNum(r.bitLeadM, 2)}</td>
                        <td>{r.startDate}</td>
                        <td>{r.endDate}</td>
                        <td>{fmtNum(r.startHdM, 2)}</td>
                        <td>{fmtNum(r.finishHdM, 2)}</td>
                        <td>{fmtNum(r.tieOnTvd, 2)}</td>
                        <td>{fmtNum(r.tieOnVsec, 2)}</td>
                        <td>{fmtNum(r.lengthM, 2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </section>
          <PlotPanels rows={visibleRows} />
          <section className="panel">
            <h3>Accepted Surveys</h3>
            {surveyRowsBySidetrack.length === 0 ? (
              <div>No accepted surveys available.</div>
            ) : (
              <>
                <div className="subtab-bar">
                  {surveyRowsBySidetrack.map(([sidetrackId, stRows]) => (
                    <button
                      key={`sidetrack-grid-tab-${sidetrackId}`}
                      className={activeSurveySidetrackId === sidetrackId ? "tab active" : "tab"}
                      onClick={() => setActiveSurveySidetrackId(sidetrackId)}
                    >
                      {sidetrackName(sidetrackId)} ({stRows.length})
                    </button>
                  ))}
                </div>
                {surveyRowsBySidetrack.map(([sidetrackId, stRows]) =>
                  activeSurveySidetrackId === sidetrackId ? (
                    <DataGrid
                      key={`sidetrack-grid-${sidetrackId}`}
                      title={`Accepted Surveys - ${sidetrackName(sidetrackId)}`}
                      rows={stRows}
                      columns={SURVEY_COLUMNS}
                    />
                  ) : null
                )}
              </>
            )}
          </section>
        </>
      )}

      {activeTab === "projections" && (
        <DataGrid title="Bit Projections" rows={projectionRows} columns={PROJECTION_COLUMNS} />
      )}

      {activeTab === "settings" && (
        <SettingsPanel value={settings} onChange={setSettings} />
      )}

      {activeTab === "closedloop" && (
        <ClosedLoopPage bridgeUrl={settings.bridgeUrl ?? "http://127.0.0.1:9380"} rows={rows} />
      )}

      {activeTab === "help" && (
        <section className="help-docs panel">
          <h3>Documentation</h3>
          <p className="help-intro">
            These docs are bundled with the app and available offline.
          </p>
          <div className="help-docs-list">
            {HELP_DOCS.map((doc) => (
              <article key={doc.path} className="help-doc panel">
                <h4>{doc.title}</h4>
                <p className="help-doc-path">{doc.path}</p>
                <div className="help-markdown">
                  <ReactMarkdown>{doc.content}</ReactMarkdown>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
