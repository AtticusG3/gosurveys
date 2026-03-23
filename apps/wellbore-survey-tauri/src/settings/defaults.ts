import type { AppSettings } from "../data/types";

export const defaultSettings: AppSettings = {
  mode: "csv_replay",
  rpcTarget: "127.0.0.1:9280",
  bridgeUrl: "http://127.0.0.1:9380",
  bitLeadM: 0,
  vsaDeg: 0,
  enableRawSensorSurveys: true,
  enableFallbackSurveys: true,
  anchor: {
    md: 0,
    tvd: 0,
    ns: 0,
    ew: 0,
    incDeg: 0,
    aziDeg: 0
  },
  geomagnetic: {
    declinationDeg: 0,
    gridConvergenceDeg: 0,
    latitudeDeg: 0,
    longitudeDeg: 0,
    bTotal: 0,
    dipAngleDeg: 0,
    applyAxial: false
  },
  sensorOrientation: {
    gxSign: -1,
    gySign: -1,
    gzSign: 1,
    bxSign: 1,
    bySign: 1,
    bzSign: 1
  },
  csvMapping: {
    date: "YYYY/MM/DD",
    time: "HH:MM:SS",
    bitDepthM: "Bit Depth (meters)",
    ropMPerHr: "Rate Of Penetration (m_per_hr)",
    rpm: "Rotary RPM (RPM)",
    gx: "Gx (N/A)",
    gy: "Gy (N/A)",
    gz: "Gz (N/A)",
    bx: "Bx (N/A)",
    by: "By (N/A)",
    bz: "Bz (N/A)",
    inclinationDeg: "Inclination (degrees)",
    azimuthDeg: "Azimuth (degrees)",
    toolfaceDeg: "Tool Face (degrees)",
    nearBitIncDeg: "NEAR BIT INC (Degrees)"
  },
  csvSentinels: [-999.25],
  witsHost: "127.0.0.1",
  witsPort: 4000,
  witsMappings: [
    { internalField: "bitDepthM", recordId: "0230" },
    { internalField: "gx", recordId: "1201" },
    { internalField: "gy", recordId: "1202" },
    { internalField: "gz", recordId: "1203" },
    { internalField: "bx", recordId: "1211" },
    { internalField: "by", recordId: "1212" },
    { internalField: "bz", recordId: "1213" },
    { internalField: "rpm", recordId: "0119" },
    { internalField: "ropMPerHr", recordId: "0126" },
    { internalField: "inclinationDeg", recordId: "1210" },
    { internalField: "azimuthDeg", recordId: "1211" },
    { internalField: "toolfaceDeg", recordId: "1212" },
    { internalField: "nearBitIncDeg", recordId: "1214" }
  ]
};
