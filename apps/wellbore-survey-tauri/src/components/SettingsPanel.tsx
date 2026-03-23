import type { AppSettings, Mode, SensorOrientation, WitsMappingRow } from "../data/types";

interface Props {
  value: AppSettings;
  onChange: (v: AppSettings) => void;
}

function updateMappingRow(rows: WitsMappingRow[], idx: number, patch: Partial<WitsMappingRow>): WitsMappingRow[] {
  return rows.map((r, i) => (i === idx ? { ...r, ...patch } : r));
}

const csvMappingLabels: Array<{ key: keyof AppSettings["csvMapping"]; label: string }> = [
  { key: "date", label: "date" },
  { key: "time", label: "time" },
  { key: "bitDepthM", label: "bitDepthM" },
  { key: "ropMPerHr", label: "ropMPerHr" },
  { key: "rpm", label: "rpm" },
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

export function SettingsPanel({ value, onChange }: Props): JSX.Element {
  const set = <K extends keyof AppSettings>(key: K, v: AppSettings[K]) => onChange({ ...value, [key]: v });
  const setMode = (mode: Mode) => set("mode", mode);
  const setAnchor = (patch: Partial<AppSettings["anchor"]>) => onChange({ ...value, anchor: { ...value.anchor, ...patch } });
  const setGeo = (patch: Partial<AppSettings["geomagnetic"]>) => onChange({ ...value, geomagnetic: { ...value.geomagnetic, ...patch } });
  const setSensor = (key: keyof SensorOrientation, sign: 1 | -1) =>
    onChange({ ...value, sensorOrientation: { ...value.sensorOrientation, [key]: sign } });

  return (
    <section className="panel settings-panel">
      <div className="settings-row">
        <div className="settings-section">
          <h3>General</h3>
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
              Bit Lead (m)
              <input type="number" value={value.bitLeadM} onChange={(e) => set("bitLeadM", Number(e.target.value))} />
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
        </div>

        <div className="settings-section">
          <h3>Anchor Station</h3>
          <div className="settings-grid">
            <label>MD <input type="number" value={value.anchor.md} onChange={(e) => setAnchor({ md: Number(e.target.value) })} /></label>
            <label>TVD <input type="number" value={value.anchor.tvd} onChange={(e) => setAnchor({ tvd: Number(e.target.value) })} /></label>
            <label>NS <input type="number" value={value.anchor.ns} onChange={(e) => setAnchor({ ns: Number(e.target.value) })} /></label>
            <label>EW <input type="number" value={value.anchor.ew} onChange={(e) => setAnchor({ ew: Number(e.target.value) })} /></label>
            <label>Inc (deg) <input type="number" value={value.anchor.incDeg} onChange={(e) => setAnchor({ incDeg: Number(e.target.value) })} /></label>
            <label>Azi (deg) <input type="number" value={value.anchor.aziDeg} onChange={(e) => setAnchor({ aziDeg: Number(e.target.value) })} /></label>
          </div>
        </div>

        <div className="settings-section">
          <h3>Geomagnetics</h3>
          <div className="settings-grid">
            <label>Declination (deg) <input type="number" value={value.geomagnetic.declinationDeg} onChange={(e) => setGeo({ declinationDeg: Number(e.target.value) })} /></label>
            <label>Grid Conv (deg) <input type="number" value={value.geomagnetic.gridConvergenceDeg} onChange={(e) => setGeo({ gridConvergenceDeg: Number(e.target.value) })} /></label>
            <label>Latitude (deg) <input type="number" value={value.geomagnetic.latitudeDeg} onChange={(e) => setGeo({ latitudeDeg: Number(e.target.value) })} /></label>
            <label>Longitude (deg) <input type="number" value={value.geomagnetic.longitudeDeg} onChange={(e) => setGeo({ longitudeDeg: Number(e.target.value) })} /></label>
            <label>Btotal <input type="number" value={value.geomagnetic.bTotal} onChange={(e) => setGeo({ bTotal: Number(e.target.value) })} /></label>
            <label>Dip Angle (deg) <input type="number" value={value.geomagnetic.dipAngleDeg} onChange={(e) => setGeo({ dipAngleDeg: Number(e.target.value) })} /></label>
            <label className="checkbox-label">
              <input type="checkbox" checked={value.geomagnetic.applyAxial} onChange={(e) => setGeo({ applyAxial: e.target.checked })} />
              Apply Axial Correction
            </label>
          </div>
        </div>
      </div>

      <div className="settings-row">
        <div className="settings-section">
          <h3>Sensor Orientation</h3>
          <p className="mapping-help">Sign multiplier applied to raw sensor readings before MWD calculation.</p>
          <div className="sensor-grid">
            {sensorAxes.map((axis) => (
              <label key={axis.key}>
                {axis.label}
                <select
                  value={value.sensorOrientation[axis.key]}
                  onChange={(e) => setSensor(axis.key, Number(e.target.value) as 1 | -1)}
                >
                  <option value={1}>+1</option>
                  <option value={-1}>-1</option>
                </select>
              </label>
            ))}
          </div>
        </div>

        <div className="settings-section">
          <h3>WITS Connection</h3>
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
                <th>Internal Field</th>
                <th>CSV Header or #Index</th>
              </tr>
            </thead>
            <tbody>
              {csvMappingLabels.map((def) => (
                <tr key={def.key}>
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
          <table className="compact-table">
            <thead>
              <tr>
                <th>Internal Field</th>
                <th>Record ID</th>
              </tr>
            </thead>
            <tbody>
              {value.witsMappings.map((row, idx) => (
                <tr key={row.internalField}>
                  <td>{row.internalField}</td>
                  <td>
                    <input
                      value={row.recordId}
                      onChange={(e) => onChange({ ...value, witsMappings: updateMappingRow(value.witsMappings, idx, { recordId: e.target.value }) })}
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
