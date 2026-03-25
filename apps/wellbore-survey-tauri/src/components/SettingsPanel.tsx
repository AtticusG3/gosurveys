import { useEffect, useState } from "react";
import { updateFirstBhaBitLead } from "../compute/bhaSurvey";
import type { AppSettings, BHAConfig, Mode, SensorOrientation, ToolMode, WitsMappingRow, WitsMergeFieldRule } from "../data/types";
import { defaultDerivationPolicy, defaultProjectionPolicy } from "../settings/defaults";

interface Props {
  value: AppSettings;
  onChange: (v: AppSettings) => void;
}

function updateMappingRowByField(rows: WitsMappingRow[], internalField: string, patch: Partial<WitsMappingRow>): WitsMappingRow[] {
  return rows.map((r) => (r.internalField === internalField ? { ...r, ...patch } : r));
}

function updateMergeRule(rows: WitsMergeFieldRule[], idx: number, patch: Partial<WitsMergeFieldRule>): WitsMergeFieldRule[] {
  return rows.map((r, i) => (i === idx ? { ...r, ...patch } : r));
}

function moveMergeRule(rows: WitsMergeFieldRule[], idx: number, delta: -1 | 1): WitsMergeFieldRule[] {
  const target = idx + delta;
  if (target < 0 || target >= rows.length) return rows;
  const next = [...rows];
  const [item] = next.splice(idx, 1);
  next.splice(target, 0, item);
  return next;
}

const csvMappingLabels: Array<{ key: keyof AppSettings["csvMapping"]; label: string }> = [
  { key: "date", label: "date" },
  { key: "time", label: "time" },
  { key: "holeDepthM", label: "holeDepthM" },
  { key: "bitDepthM", label: "bitDepthM" },
  { key: "ropMPerHr", label: "ropMPerHr" },
  { key: "rpm", label: "rpm" },
  { key: "torque", label: "torque" },
  { key: "pumpRate1Lpm", label: "pumpRate1Lpm" },
  { key: "pumpRate2Lpm", label: "pumpRate2Lpm" },
  { key: "pumpRate3Lpm", label: "pumpRate3Lpm" },
  { key: "pumpRateTotalLpm", label: "pumpRateTotalLpm" },
  { key: "gx", label: "gx" },
  { key: "gy", label: "gy" },
  { key: "gz", label: "gz" },
  { key: "bx", label: "bx" },
  { key: "by", label: "by" },
  { key: "bz", label: "bz" },
  { key: "inclinationDeg", label: "inclinationDeg" },
  { key: "azimuthDeg", label: "azimuthDeg" },
  { key: "toolfaceDeg", label: "toolfaceDeg" },
  { key: "nearBitIncDeg", label: "nearBitIncDeg" }
];

const sensorAxes: Array<{ key: keyof SensorOrientation; label: string }> = [
  { key: "gxSign", label: "Gx" },
  { key: "gySign", label: "Gy" },
  { key: "gzSign", label: "Gz" },
  { key: "bxSign", label: "Bx" },
  { key: "bySign", label: "By" },
  { key: "bzSign", label: "Bz" }
];

function newBhaId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `bha-${Date.now()}`;
}

export function SettingsPanel({ value, onChange }: Props): JSX.Element {
  const bhaList = value.bhaConfigs.length > 0 ? value.bhaConfigs : [];
  const [bhaTab, setBhaTab] = useState(0);
  useEffect(() => {
    if (bhaTab >= bhaList.length && bhaList.length > 0) {
      setBhaTab(bhaList.length - 1);
    }
  }, [bhaTab, bhaList.length]);

  const set = <K extends keyof AppSettings>(key: K, v: AppSettings[K]) => onChange({ ...value, [key]: v });
  const setMode = (mode: Mode) => set("mode", mode);
  const setAnchor = (patch: Partial<AppSettings["anchor"]>) => onChange({ ...value, anchor: { ...value.anchor, ...patch } });
  const setGeo = (patch: Partial<AppSettings["geomagnetic"]>) => onChange({ ...value, geomagnetic: { ...value.geomagnetic, ...patch } });
  const setQc = (patch: Partial<AppSettings["qc"]>) => onChange({ ...value, qc: { ...value.qc, ...patch } });
  const setProjection = (patch: Partial<AppSettings["projection"]>) =>
    onChange({ ...value, projection: { ...defaultProjectionPolicy, ...value.projection, ...patch } });
  const setDerivation = (patch: Partial<typeof defaultDerivationPolicy>) =>
    onChange({
      ...value,
      projection: {
        ...defaultProjectionPolicy,
        ...value.projection,
        derivation: { ...defaultDerivationPolicy, ...value.projection?.derivation, ...patch }
      }
    });
  const patchBha = (idx: number, patch: Partial<BHAConfig>) => {
    const next = value.bhaConfigs.map((b, i) => (i === idx ? { ...b, ...patch } : b));
    let merged: AppSettings = { ...value, bhaConfigs: next };
    if (idx === 0) {
      merged = {
        ...merged,
        bitLeadM: next[0]?.bitLeadM ?? merged.bitLeadM,
        sensorOrientation: next[0] ? { ...next[0].sensorOrientation } : merged.sensorOrientation
      };
    }
    onChange(merged);
  };
  const addBha = () => {
    const last = value.bhaConfigs[value.bhaConfigs.length - 1];
    const base: BHAConfig = last ?? {
      id: newBhaId(),
      name: "BHA 1",
      bitLeadM: 0,
      gammaLeadM: 0,
      motorBendDeg: null,
      toolMode: "flow-on",
      sensorOrientation: { ...value.sensorOrientation },
      startMode: "datetime",
      startDateTime: undefined,
      startSidetrackNumber: 0
    };
    const added: BHAConfig = {
      ...base,
      id: newBhaId(),
      name: `BHA ${value.bhaConfigs.length + 1}`,
      startMode: "datetime",
      startDateTime: undefined,
      startSidetrackNumber: 0
    };
    onChange({ ...value, bhaConfigs: [...value.bhaConfigs, added] });
    setBhaTab(value.bhaConfigs.length);
  };
  const removeBha = (idx: number) => {
    if (value.bhaConfigs.length <= 1) return;
    const next = value.bhaConfigs.filter((_, i) => i !== idx);
    const merged: AppSettings = {
      ...value,
      bhaConfigs: next,
      bitLeadM: next[0]?.bitLeadM ?? value.bitLeadM,
      sensorOrientation: next[0] ? { ...next[0].sensorOrientation } : value.sensorOrientation
    };
    onChange(merged);
    setBhaTab(Math.min(idx, next.length - 1));
  };
  const setWitsMerge = (patch: Partial<AppSettings["witsMerge"]>) =>
    onChange({ ...value, witsMerge: { ...value.witsMerge, ...patch } });
  const witsInternalFields = [...new Set(value.witsMappings.map((m) => m.internalField))].sort();
  const witsByField = new Map(value.witsMappings.map((row) => [row.internalField, row]));
  const orderedWitsRows: WitsMappingRow[] = [
    ...csvMappingLabels.map((def) => witsByField.get(def.key) ?? { internalField: def.key, recordId: "" }),
    ...value.witsMappings.filter((row) => !csvMappingLabels.some((def) => def.key === row.internalField))
  ];

  return (
    <section className="panel settings-panel">
      <div className="settings-row">
        <div className="settings-section settings-section-full settings-section-vertical">
          <h3>General and Anchor Station</h3>
          <h4>General</h4>
          <div className="settings-grid">
            <label>
              Mode
              <select value={value.mode} onChange={(e) => setMode(e.target.value as Mode)}>
                <option value="csv_replay">CSV Replay</option>
                <option value="wits_realtime">WITS Realtime</option>
              </select>
            </label>
            <label>
              RPC Target
              <input value={value.rpcTarget} onChange={(e) => set("rpcTarget", e.target.value)} />
            </label>
            <label>
              Bridge URL
              <input value={value.bridgeUrl} onChange={(e) => set("bridgeUrl", e.target.value)} />
            </label>
            <label>
              Bit Lead (m) BHA 1
              <input
                type="number"
                value={value.bitLeadM}
                onChange={(e) => onChange(updateFirstBhaBitLead(Number(e.target.value), value))}
              />
            </label>
            <label>
              VSA (deg)
              <input type="number" value={value.vsaDeg} onChange={(e) => set("vsaDeg", Number(e.target.value))} />
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={value.enableRawSensorSurveys}
                onChange={(e) => set("enableRawSensorSurveys", e.target.checked)}
              />
              Enable Raw Sensor Surveys
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={value.enableFallbackSurveys}
                onChange={(e) => set("enableFallbackSurveys", e.target.checked)}
              />
              Enable Fallback Surveys
            </label>
          </div>
          <h4>Bit projection</h4>
          <p className="mapping-help">
            Short-horizon projection from the last accepted survey (tangent, trend, 2D near-bit blend, 3D slide). See
            canonical_trajectory_projection_definitions.txt in the repo root.
          </p>
          <div className="settings-grid">
            <label>
              Max advance (m)
              <input
                type="number"
                value={value.projection?.maxAdvanceM ?? defaultProjectionPolicy.maxAdvanceM}
                onChange={(e) => setProjection({ maxAdvanceM: Number(e.target.value) })}
              />
            </label>
            <label>
              Trend min surveys
              <input
                type="number"
                value={value.projection?.trendMinRecentSurveys ?? defaultProjectionPolicy.trendMinRecentSurveys}
                onChange={(e) => setProjection({ trendMinRecentSurveys: Math.max(2, Math.floor(Number(e.target.value))) })}
              />
            </label>
            <label>
              2D IncNearBit blend weight
              <input
                type="number"
                step="0.05"
                min={0}
                max={1}
                value={value.projection?.inc2dBlendWeight ?? defaultProjectionPolicy.inc2dBlendWeight}
                onChange={(e) => setProjection({ inc2dBlendWeight: Number(e.target.value) })}
              />
            </label>
            <label>
              TF-bend k_b
              <input
                type="number"
                step="0.05"
                value={value.projection?.incNearBitCompKb ?? defaultProjectionPolicy.incNearBitCompKb}
                onChange={(e) => setProjection({ incNearBitCompKb: Number(e.target.value) })}
              />
            </label>
            <label>
              Slide max RPM
              <input
                type="number"
                value={value.projection?.slideMaxRpmForSlide ?? defaultProjectionPolicy.slideMaxRpmForSlide}
                onChange={(e) => setProjection({ slideMaxRpmForSlide: Number(e.target.value) })}
              />
            </label>
            <label>
              Rotate min RPM
              <input
                type="number"
                value={value.projection?.slideMinRpmForRotate ?? defaultProjectionPolicy.slideMinRpmForRotate}
                onChange={(e) => setProjection({ slideMinRpmForRotate: Number(e.target.value) })}
              />
            </label>
            <label>
              Stale signal threshold (ms)
              <input
                type="number"
                value={value.projection?.staleSignalThresholdMs ?? defaultProjectionPolicy.staleSignalThresholdMs}
                onChange={(e) => setProjection({ staleSignalThresholdMs: Number(e.target.value) })}
              />
            </label>
            <label>
              Realtime window max rows
              <input
                type="number"
                value={value.projection?.maxRealtimeWindowRows ?? defaultProjectionPolicy.maxRealtimeWindowRows}
                onChange={(e) => setProjection({ maxRealtimeWindowRows: Math.max(10, Math.floor(Number(e.target.value))) })}
              />
            </label>
          </div>
          <h5>deriveRealtimeSignals / slide intervals</h5>
          <div className="settings-grid">
            <label>
              Min stable slide samples
              <input
                type="number"
                value={value.projection?.derivation?.minStableSlideSamples ?? defaultDerivationPolicy.minStableSlideSamples}
                onChange={(e) => setDerivation({ minStableSlideSamples: Math.max(2, Math.floor(Number(e.target.value))) })}
              />
            </label>
            <label>
              Min slide duration (ms)
              <input
                type="number"
                value={value.projection?.derivation?.minStableSlideDurationMs ?? defaultDerivationPolicy.minStableSlideDurationMs}
                onChange={(e) => setDerivation({ minStableSlideDurationMs: Number(e.target.value) })}
              />
            </label>
            <label>
              Min slide advance (m)
              <input
                type="number"
                step="0.05"
                value={value.projection?.derivation?.minStableSlideAdvanceM ?? defaultDerivationPolicy.minStableSlideAdvanceM}
                onChange={(e) => setDerivation({ minStableSlideAdvanceM: Number(e.target.value) })}
              />
            </label>
            <label>
              TF stability max std (deg)
              <input
                type="number"
                value={value.projection?.derivation?.tfStabilityToleranceDeg ?? defaultDerivationPolicy.tfStabilityToleranceDeg}
                onChange={(e) => setDerivation({ tfStabilityToleranceDeg: Number(e.target.value) })}
              />
            </label>
            <label>
              Max sample gap (ms)
              <input
                type="number"
                value={value.projection?.derivation?.maxAllowedSampleGapMs ?? defaultDerivationPolicy.maxAllowedSampleGapMs}
                onChange={(e) => setDerivation({ maxAllowedSampleGapMs: Number(e.target.value) })}
              />
            </label>
            <label>
              Trim start / end samples
              <span style={{ display: "flex", gap: 8 }}>
                <input
                  type="number"
                  value={value.projection?.derivation?.slideDeltaStartTrimSamples ?? defaultDerivationPolicy.slideDeltaStartTrimSamples}
                  onChange={(e) => setDerivation({ slideDeltaStartTrimSamples: Math.max(0, Math.floor(Number(e.target.value))) })}
                />
                <input
                  type="number"
                  value={value.projection?.derivation?.slideDeltaEndTrimSamples ?? defaultDerivationPolicy.slideDeltaEndTrimSamples}
                  onChange={(e) => setDerivation({ slideDeltaEndTrimSamples: Math.max(0, Math.floor(Number(e.target.value))) })}
                />
              </span>
            </label>
            <label>
              IncNearBitComp mode
              <select
                value={value.projection?.derivation?.compensationMode ?? defaultDerivationPolicy.compensationMode}
                onChange={(e) =>
                  setDerivation({
                    compensationMode: e.target.value as (typeof defaultDerivationPolicy)["compensationMode"]
                  })
                }
              >
                <option value="TF_BEND_HEURISTIC">TF_BEND_HEURISTIC</option>
                <option value="PASS_THROUGH_FLAGGED">PASS_THROUGH_FLAGGED</option>
                <option value="NONE">NONE</option>
                <option value="EMPIRICAL_RESPONSE_MODEL">EMPIRICAL_RESPONSE_MODEL</option>
              </select>
            </label>
          </div>
          <h4>Anchor Station</h4>
          <div className="settings-grid">
            <label>MD <input type="number" value={value.anchor.md} onChange={(e) => setAnchor({ md: Number(e.target.value) })} /></label>
            <label>TVD <input type="number" value={value.anchor.tvd} onChange={(e) => setAnchor({ tvd: Number(e.target.value) })} /></label>
            <label>NS <input type="number" value={value.anchor.ns} onChange={(e) => setAnchor({ ns: Number(e.target.value) })} /></label>
            <label>EW <input type="number" value={value.anchor.ew} onChange={(e) => setAnchor({ ew: Number(e.target.value) })} /></label>
            <label>Inc (deg) <input type="number" value={value.anchor.incDeg} onChange={(e) => setAnchor({ incDeg: Number(e.target.value) })} /></label>
            <label>Azi (deg) <input type="number" value={value.anchor.aziDeg} onChange={(e) => setAnchor({ aziDeg: Number(e.target.value) })} /></label>
          </div>
        </div>
      </div>

      <div className="settings-row settings-row-three">
        <div className="settings-section">
          <h3>Geomagnetics</h3>
          <div className="settings-grid">
            <label>Declination (deg) <input type="number" value={value.geomagnetic.declinationDeg} onChange={(e) => setGeo({ declinationDeg: Number(e.target.value) })} /></label>
            <label>Grid Conv (deg) <input type="number" value={value.geomagnetic.gridConvergenceDeg} onChange={(e) => setGeo({ gridConvergenceDeg: Number(e.target.value) })} /></label>
            <label>Latitude (deg) <input type="number" value={value.geomagnetic.latitudeDeg} onChange={(e) => setGeo({ latitudeDeg: Number(e.target.value) })} /></label>
            <label>Longitude (deg) <input type="number" value={value.geomagnetic.longitudeDeg} onChange={(e) => setGeo({ longitudeDeg: Number(e.target.value) })} /></label>
            <label>
              Btotal (nT)
              <input type="number" value={value.geomagnetic.bTotal} onChange={(e) => setGeo({ bTotal: Number(e.target.value) })} />
            </label>
            <label>Dip Angle (deg) <input type="number" value={value.geomagnetic.dipAngleDeg} onChange={(e) => setGeo({ dipAngleDeg: Number(e.target.value) })} /></label>
            <label className="checkbox-label">
              <input type="checkbox" checked={value.geomagnetic.applyAxial} onChange={(e) => setGeo({ applyAxial: e.target.checked })} />
              Apply Axial Correction
            </label>
            <label>
              SUCOP Gate Mode
              <select
                value={value.geomagnetic.sucopGate.mode}
                onChange={(e) => setGeo({ sucopGate: { ...value.geomagnetic.sucopGate, mode: e.target.value as AppSettings["geomagnetic"]["sucopGate"]["mode"] } })}
              >
                <option value="legacy_only">legacy_only</option>
                <option value="advisory">advisory</option>
                <option value="authority">authority</option>
              </select>
            </label>
            <label>
              Obs Enable
              <input
                type="number"
                step="0.01"
                value={value.geomagnetic.sucopGate.enableObservability}
                onChange={(e) => setGeo({ sucopGate: { ...value.geomagnetic.sucopGate, enableObservability: Number(e.target.value) } })}
              />
            </label>
            <label>
              Obs Disable
              <input
                type="number"
                step="0.01"
                value={value.geomagnetic.sucopGate.disableObservability}
                onChange={(e) => setGeo({ sucopGate: { ...value.geomagnetic.sucopGate, disableObservability: Number(e.target.value) } })}
              />
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={value.geomagnetic.sucopGate.useMinPredictedAxialField}
                onChange={(e) => setGeo({ sucopGate: { ...value.geomagnetic.sucopGate, useMinPredictedAxialField: e.target.checked } })}
              />
              Use Min Pred Axial
            </label>
            <label>
              Min Pred Axial (nT)
              <input
                type="number"
                value={value.geomagnetic.sucopGate.minPredictedAxialField}
                onChange={(e) => setGeo({ sucopGate: { ...value.geomagnetic.sucopGate, minPredictedAxialField: Number(e.target.value) } })}
              />
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={value.geomagnetic.sucopGate.useMaxTotalFieldError}
                onChange={(e) => setGeo({ sucopGate: { ...value.geomagnetic.sucopGate, useMaxTotalFieldError: e.target.checked } })}
              />
              Use Max Total Error
            </label>
            <label>
              Max Total Error (nT)
              <input
                type="number"
                value={value.geomagnetic.sucopGate.maxTotalFieldError}
                onChange={(e) => setGeo({ sucopGate: { ...value.geomagnetic.sucopGate, maxTotalFieldError: Number(e.target.value) } })}
              />
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={value.geomagnetic.sucopGate.useMaxAxialFieldError}
                onChange={(e) => setGeo({ sucopGate: { ...value.geomagnetic.sucopGate, useMaxAxialFieldError: e.target.checked } })}
              />
              Use Max Axial Error
            </label>
            <label>
              Max Axial Error (nT)
              <input
                type="number"
                value={value.geomagnetic.sucopGate.maxAxialFieldError}
                onChange={(e) => setGeo({ sucopGate: { ...value.geomagnetic.sucopGate, maxAxialFieldError: Number(e.target.value) } })}
              />
            </label>
          </div>
        </div>

        <div className="settings-section">
          <h3>Survey Settings</h3>
          <h4>BHA Configuration</h4>
          <p className="mapping-help">Each BHA defines bit/gamma lead, tool mode for survey depth, start interval, and sensor signs.</p>
          <div className="settings-bha-tabs">
            {bhaList.map((b, i) => (
              <button
                key={b.id}
                type="button"
                className={i === bhaTab ? "bha-tab active" : "bha-tab"}
                onClick={() => setBhaTab(i)}
              >
                {b.name || `BHA ${i + 1}`}
              </button>
            ))}
            <button type="button" className="bha-tab-add" onClick={addBha}>
              + Add BHA
            </button>
          </div>
          {bhaList.length > 0 && bhaTab >= 0 && bhaTab < bhaList.length ? (
            <div className="settings-bha-panel">
              <div className="settings-grid">
                <label>
                  Name
                  <input
                    value={bhaList[bhaTab].name}
                    onChange={(e) => patchBha(bhaTab, { name: e.target.value })}
                  />
                </label>
                <label>
                  Bit lead (m)
                  <input
                    type="number"
                    value={bhaList[bhaTab].bitLeadM}
                    onChange={(e) => patchBha(bhaTab, { bitLeadM: Number(e.target.value) })}
                  />
                </label>
                <label>
                  Gamma lead (m)
                  <input
                    type="number"
                    value={bhaList[bhaTab].gammaLeadM}
                    onChange={(e) => patchBha(bhaTab, { gammaLeadM: Number(e.target.value) })}
                  />
                </label>
                <label>
                  Motor bend (deg)
                  <input
                    type="number"
                    value={bhaList[bhaTab].motorBendDeg ?? ""}
                    placeholder="optional"
                    onChange={(e) => {
                      const v = e.target.value.trim();
                      patchBha(bhaTab, { motorBendDeg: v === "" || Number.isNaN(Number(v)) ? null : Number(v) });
                    }}
                  />
                </label>
                <label>
                  Tool mode
                  <select
                    value={bhaList[bhaTab].toolMode}
                    onChange={(e) => patchBha(bhaTab, { toolMode: e.target.value as ToolMode })}
                  >
                    <option value="flow-on">Flow-on</option>
                    <option value="flow-off">Flow-off</option>
                    <option value="em">EM</option>
                  </select>
                </label>
                <label>
                  BHA start
                  <select
                    value={bhaList[bhaTab].startMode}
                    onChange={(e) =>
                      patchBha(bhaTab, { startMode: e.target.value === "sidetrack" ? "sidetrack" : "datetime" })
                    }
                  >
                    <option value="datetime">Datetime</option>
                    <option value="sidetrack">Sidetrack number</option>
                  </select>
                </label>
                {bhaList[bhaTab].startMode === "datetime" ? (
                  <label>
                    Start datetime (ISO)
                    <input
                      value={bhaList[bhaTab].startDateTime ?? ""}
                      onChange={(e) => patchBha(bhaTab, { startDateTime: e.target.value || undefined })}
                      placeholder="e.g. 2025-03-15T12:00:00"
                    />
                  </label>
                ) : (
                  <label>
                    Sidetrack ID
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={bhaList[bhaTab].startSidetrackNumber ?? 0}
                      onChange={(e) => patchBha(bhaTab, { startSidetrackNumber: Number(e.target.value) })}
                    />
                  </label>
                )}
                {value.bhaConfigs.length > 1 ? (
                  <label className="settings-bha-remove-wrap">
                    <button type="button" className="bha-remove" onClick={() => removeBha(bhaTab)}>
                      Remove this BHA
                    </button>
                  </label>
                ) : null}
              </div>
              <h4>Sensor orientation (this BHA)</h4>
              <p className="mapping-help">Applied to raw G/B vectors before MWD when this BHA is active (single-BHA matches legacy).</p>
              <div className="sensor-grid">
                {sensorAxes.map((axis) => (
                  <label key={axis.key}>
                    {axis.label}
                    <select
                      value={bhaList[bhaTab].sensorOrientation[axis.key]}
                      onChange={(e) =>
                        patchBha(bhaTab, {
                          sensorOrientation: {
                            ...bhaList[bhaTab].sensorOrientation,
                            [axis.key]: Number(e.target.value) as 1 | -1
                          }
                        })
                      }
                    >
                      <option value={1}>+1</option>
                      <option value={-1}>-1</option>
                    </select>
                  </label>
                ))}
              </div>
            </div>
          ) : null}
          <h4>Flow-off / pump detection</h4>
          <div className="settings-grid">
            <label>
              Max flow-off lookback (min)
              <input
                type="number"
                min={0}
                value={value.surveyDepth.maxFlowOffLookbackMinutes}
                onChange={(e) =>
                  onChange({
                    ...value,
                    surveyDepth: { ...value.surveyDepth, maxFlowOffLookbackMinutes: Number(e.target.value) }
                  })
                }
              />
            </label>
            <label>
              Pump on (LPM)
              <input
                type="number"
                min={0}
                value={value.surveyDepth.pumpOnLpm}
                onChange={(e) =>
                  onChange({ ...value, surveyDepth: { ...value.surveyDepth, pumpOnLpm: Number(e.target.value) } })
                }
              />
            </label>
            <label>
              Pump off (LPM)
              <input
                type="number"
                min={0}
                value={value.surveyDepth.pumpOffLpm}
                onChange={(e) =>
                  onChange({ ...value, surveyDepth: { ...value.surveyDepth, pumpOffLpm: Number(e.target.value) } })
                }
              />
            </label>
          </div>
          <h4>Survey QC</h4>
          <div className="settings-grid">
            <label>
              Mag Tolerance (nT)
              <input type="number" value={value.qc.magToleranceNt} onChange={(e) => setQc({ magToleranceNt: Number(e.target.value) })} />
            </label>
            <label>
              Grav Input Unit
              <select
                value={value.qc.gravInputUnit}
                onChange={(e) => setQc({ gravInputUnit: e.target.value as AppSettings["qc"]["gravInputUnit"] })}
              >
                <option value="g">g</option>
                <option value="mps2">m/s^2</option>
                <option value="milli-g">milli-g (1000=1g)</option>
              </select>
            </label>
            <label>
              Expected Grav (milli-g, 1000=1g)
              <input type="number" value={value.qc.expectedGravMg} onChange={(e) => setQc({ expectedGravMg: Number(e.target.value) })} />
            </label>
            <label>
              Grav Tolerance (milli-g)
              <input type="number" value={value.qc.gravToleranceMg} onChange={(e) => setQc({ gravToleranceMg: Number(e.target.value) })} />
            </label>
            <label>
              Dip Tolerance (deg)
              <input type="number" value={value.qc.dipToleranceDeg} onChange={(e) => setQc({ dipToleranceDeg: Number(e.target.value) })} />
            </label>
            <label>
              Mag Input Unit
              <select
                value={value.qc.magInputUnit}
                onChange={(e) => setQc({ magInputUnit: e.target.value as AppSettings["qc"]["magInputUnit"] })}
              >
                <option value="gauss">gauss</option>
                <option value="uT">uT</option>
                <option value="nT">nT</option>
              </select>
            </label>
          </div>
        </div>

        <div className="settings-section">
          <h3>WITS Setup</h3>
          <h4>WITS Connection</h4>
          <div className="settings-grid">
            <label>
              WITS Host
              <input value={value.witsHost} onChange={(e) => set("witsHost", e.target.value)} />
            </label>
            <label>
              WITS Port
              <input type="number" value={value.witsPort} onChange={(e) => set("witsPort", Number(e.target.value))} />
            </label>
          </div>
          <h4>WITS Merge Policy</h4>
          <div className="settings-grid">
            <label>
              Flush Timeout (sec)
              <input
                type="number"
                min={1}
                value={value.witsMerge.flushTimeoutSec}
                onChange={(e) => setWitsMerge({ flushTimeoutSec: Number(e.target.value) })}
              />
            </label>
            <label>
              Max Frames Per Group
              <input
                type="number"
                min={1}
                value={value.witsMerge.maxFramesPerGroup}
                onChange={(e) => setWitsMerge({ maxFramesPerGroup: Number(e.target.value) })}
              />
            </label>
          </div>
          <table className="compact-table wits-merge-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Field</th>
                <th>Timeout (s)</th>
                <th>Order</th>
                <th>Del</th>
              </tr>
            </thead>
            <tbody>
              {value.witsMerge.fieldRules.map((rule, idx) => (
                <tr key={`wits-merge-rule-${idx}`}>
                  <td>{idx + 1}</td>
                  <td>
                    <select
                      value={rule.internalField}
                      onChange={(e) =>
                        setWitsMerge({
                          fieldRules: updateMergeRule(value.witsMerge.fieldRules, idx, {
                            internalField: e.target.value
                          })
                        })
                      }
                    >
                      {witsInternalFields.map((field) => (
                        <option key={field} value={field}>
                          {field}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={rule.maxWaitSec}
                      onChange={(e) =>
                        setWitsMerge({
                          fieldRules: updateMergeRule(value.witsMerge.fieldRules, idx, {
                            maxWaitSec: Number(e.target.value)
                          })
                        })
                      }
                    />
                  </td>
                  <td>
                    <div className="wits-order-actions">
                      <button
                        type="button"
                        aria-label="Move rule up"
                        onClick={() =>
                          setWitsMerge({
                            fieldRules: moveMergeRule(value.witsMerge.fieldRules, idx, -1)
                          })
                        }
                        disabled={idx === 0}
                      >
                        +
                      </button>
                      <button
                        type="button"
                        aria-label="Move rule down"
                        onClick={() =>
                          setWitsMerge({
                            fieldRules: moveMergeRule(value.witsMerge.fieldRules, idx, 1)
                          })
                        }
                        disabled={idx === value.witsMerge.fieldRules.length - 1}
                      >
                        -
                      </button>
                    </div>
                  </td>
                  <td>
                    <button
                      type="button"
                      aria-label="Remove rule"
                      onClick={() =>
                        setWitsMerge({
                          fieldRules: value.witsMerge.fieldRules.filter((_, i) => i !== idx)
                        })
                      }
                      disabled={value.witsMerge.fieldRules.length <= 1}
                    >
                      x
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button
            type="button"
            onClick={() =>
              setWitsMerge({
                fieldRules: [
                  ...value.witsMerge.fieldRules,
                  { internalField: witsInternalFields[0] ?? "bitDepthM", maxWaitSec: 12 }
                ]
              })
            }
          >
            Add Field Rule
          </button>
        </div>
      </div>

      <div className="settings-row">
        <div className="settings-section">
          <h3>CSV Column Mapping</h3>
          <p className="mapping-help">
            Use exact CSV header names or #columnIndex (0-based), for example #3.
          </p>
          <table className="compact-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Internal Field</th>
                <th>CSV Header or #Index</th>
              </tr>
            </thead>
            <tbody>
              {csvMappingLabels.map((def, idx) => (
                <tr key={def.key}>
                  <td>{idx + 1}</td>
                  <td>{def.label}</td>
                  <td>
                    <input
                      value={value.csvMapping[def.key]}
                      onChange={(e) =>
                        onChange({
                          ...value,
                          csvMapping: { ...value.csvMapping, [def.key]: e.target.value }
                        })
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="settings-section">
          <h3>WITS Mapping</h3>
          <p className="mapping-help">
            Map each internal field to its WITS record ID tag. Row numbers align with CSV Mapping for side-by-side setup.
          </p>
          <table className="compact-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Internal Field</th>
                <th>Record ID</th>
              </tr>
            </thead>
            <tbody>
              {orderedWitsRows.map((row, idx) => (
                <tr key={row.internalField}>
                  <td>{idx + 1}</td>
                  <td>{row.internalField}</td>
                  <td>
                    <input
                      value={row.recordId}
                      onChange={(e) =>
                        onChange({
                          ...value,
                          witsMappings: updateMappingRowByField(value.witsMappings, row.internalField, { recordId: e.target.value })
                        })
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
