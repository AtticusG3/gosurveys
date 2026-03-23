import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { parseCsvToRows } from "./data/csv";
import { processRows } from "./compute/pipeline";
import { DataGrid, type GridColumn } from "./components/DataGrid";
import { PlaybackControls } from "./components/PlaybackControls";
import { PlotPanels } from "./components/PlotPanels";
import { SettingsPanel } from "./components/SettingsPanel";
import { StatusPanel } from "./components/StatusPanel";
import { loadSettings, saveSettings } from "./settings/store";
import type { ComputedRow, RawRow, WitsRecord } from "./data/types";
import { mapWitsFrameToRow } from "./data/wits";

type TabId = "main" | "projections" | "settings";

const SURVEY_COLUMNS: GridColumn[] = [
  { key: "timestamp", label: "Timestamp" },
  { key: "rowIndex", label: "Row" },
  { key: "md", label: "MD (m)" },
  { key: "incComputedDeg", label: "Inc (deg)" },
  { key: "aziComputedDeg", label: "Azi (deg)" },
  { key: "tfComputedDeg", label: "TF (deg)" },
  { key: "tvd", label: "TVD (m)" },
  { key: "ns", label: "NS (m)" },
  { key: "ew", label: "EW (m)" },
  { key: "vsec", label: "VSEC (m)" },
  { key: "gravTotalMg", label: "Grav (mGal)" },
  { key: "magTotalNt", label: "Mag (nT)" },
  { key: "dipDeg", label: "Dip (deg)" },
  { key: "surveySource", label: "Source" },
  { key: "sidetrackId", label: "ST" },
  { key: "skipReason", label: "Skip Reason" }
];

const PROJECTION_COLUMNS: GridColumn[] = [
  { key: "rowIndex", label: "Row" },
  { key: "timestamp", label: "Timestamp" },
  { key: "bitDepthM", label: "Bit Depth (m)" },
  { key: "md", label: "MD (m)" },
  { key: "incComputedDeg", label: "Inc (deg)" },
  { key: "aziComputedDeg", label: "Azi (deg)" },
  { key: "tvd", label: "TVD (m)" },
  { key: "ns", label: "NS (m)" },
  { key: "ew", label: "EW (m)" },
  { key: "vsec", label: "VSEC (m)" },
  { key: "ropMPerHr", label: "ROP (m/hr)" },
  { key: "rpm", label: "RPM" },
  { key: "sidetrackId", label: "ST" }
];

export default function App(): JSX.Element {
  const isNativeTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  const [settings, setSettings] = useState(loadSettings());
  const [rawRows, setRawRows] = useState<RawRow[]>([]);
  const [rows, setRows] = useState<ComputedRow[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [current, setCurrent] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [witsConnected, setWitsConnected] = useState(false);
  const [activeTab, setActiveTab] = useState<TabId>("main");
  const timer = useRef<number | null>(null);
  const witsIndexRef = useRef(0);
  const settingsRef = useRef(settings);
  const csvFileInputRef = useRef<HTMLInputElement | null>(null);

  const pushError = (message: string): void => {
    setErrors((prev) => [...prev, message].slice(-100));
  };

  useEffect(() => {
    saveSettings(settings);
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    const setup = async () => {
      const offStatus = await listen<{ connected: boolean }>("wits-status", (evt) => {
        setWitsConnected(evt.payload.connected);
      });
      const offLog = await listen<string>("wits-log", (evt) => {
        setErrors((prev) => [...prev, String(evt.payload)].slice(-100));
      });
      const offFrame = await listen<{ records: WitsRecord[] }>("wits-frame", (evt) => {
        const activeSettings = settingsRef.current;
        const row = mapWitsFrameToRow(
          evt.payload.records,
          activeSettings.witsMappings,
          witsIndexRef.current,
          activeSettings.csvSentinels
        );
        witsIndexRef.current += 1;
        setRawRows((prev) => {
          const nextRaw = [...prev, row];
          void processRows(settingsRef.current, nextRaw).then((result) => {
            setRows(result.rows);
            setErrors((old) => [...old, ...result.errors].slice(-100));
          });
          return nextRaw;
        });
      });
      return () => {
        offStatus();
        offLog();
        offFrame();
      };
    };
    void setup();
  }, []);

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
  const surveyRows = useMemo(() => visibleRows.filter((r) => r.surveyAccepted), [visibleRows]);
  const projectionRows = useMemo(() => visibleRows.filter((r) => r.isProjection), [visibleRows]);

  const processCsvText = async (text: string): Promise<void> => {
    const parsed = parseCsvToRows(text, settings.csvMapping, settings.csvSentinels);
    setRawRows(parsed);
    const result = await processRows(settings, parsed);
    setRows(result.rows);
    setErrors(result.errors);
    setCurrent(result.rows.length > 0 ? result.rows.length - 1 : 0);
  };

  const handleLoadCsv = async (): Promise<void> => {
    try {
      if (isNativeTauri) {
        const path = await open({ multiple: false, filters: [{ name: "CSV", extensions: ["csv"] }] });
        if (!path || typeof path !== "string") {
          return;
        }
        const text = await invoke<string>("read_text_file", { path });
        await processCsvText(text);
        return;
      }
      csvFileInputRef.current?.click();
    } catch (err) {
      pushError(`load_csv_failed ${String(err)}`);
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
      const text = await file.text();
      await processCsvText(text);
    } catch (err) {
      pushError(`read_csv_file_failed ${String(err)}`);
    } finally {
      event.target.value = "";
    }
  };

  const handlePasteTsv = (text: string): void => {
    const lines = text.trim().split(/\r?\n/);
    if (lines.length === 0) return;
    const base = rawRows.length;
    const pasted: RawRow[] = lines.map((line, idx) => {
      const parts = line.split("\t");
      const n = (i: number): number | null => {
        const v = Number(parts[i]);
        return Number.isFinite(v) ? v : null;
      };
      return {
        rowIndex: base + idx,
        timestamp: parts[0] || "",
        bitDepthM: n(1),
        ropMPerHr: n(2),
        rpm: n(3),
        gx: n(4),
        gy: n(5),
        gz: n(6),
        bx: n(7),
        by: n(8),
        bz: n(9),
        incDeg: null,
        aziDeg: null,
        toolfaceDeg: null,
        source: "csv"
      };
    });
    const next = [...rawRows, ...pasted];
    setRawRows(next);
    void processRows(settings, next).then((result) => {
      setRows(result.rows);
      setErrors((prev) => [...prev, ...result.errors].slice(-100));
    });
  };

  return (
    <main>
      <header>
        <h1>Wellbore Survey</h1>
        <div className="actions">
          <button onClick={() => void handleLoadCsv()}>Load CSV</button>
          <button onClick={() => void handleStartWits()}>Start WITS</button>
          <button onClick={() => void handleStopWits()}>Stop WITS</button>
        </div>
      </header>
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
      </nav>

      {activeTab === "main" && (
        <>
          <PlaybackControls
            current={current}
            total={rows.length}
            speed={speed}
            playing={playing}
            onSeek={setCurrent}
            onPlayToggle={() => setPlaying((v) => !v)}
            onSpeed={setSpeed}
          />
          <StatusPanel
            witsConnected={witsConnected}
            lastTimestamp={visibleRows.length > 0 ? visibleRows[visibleRows.length - 1].timestamp : ""}
            messages={errors}
          />
          <PlotPanels rows={visibleRows} />
          <DataGrid title="Accepted Surveys" rows={surveyRows} columns={SURVEY_COLUMNS} onPasteTsv={handlePasteTsv} />
        </>
      )}

      {activeTab === "projections" && (
        <DataGrid title="Bit Projections" rows={projectionRows} columns={PROJECTION_COLUMNS} />
      )}

      {activeTab === "settings" && (
        <SettingsPanel value={settings} onChange={setSettings} />
      )}
    </main>
  );
}
