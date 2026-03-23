export type Mode = "csv_replay" | "wits_realtime";

export interface AnchorStation {
  md: number;
  tvd: number;
  ns: number;
  ew: number;
  incDeg: number;
  aziDeg: number;
}

export interface GeomagneticSettings {
  declinationDeg: number;
  gridConvergenceDeg: number;
  latitudeDeg: number;
  longitudeDeg: number;
  bTotal: number;
  dipAngleDeg: number;
  applyAxial: boolean;
}

export interface ColumnMapping {
  date: string;
  time: string;
  bitDepthM: string;
  ropMPerHr: string;
  rpm: string;
  gx: string;
  gy: string;
  gz: string;
  bx: string;
  by: string;
  bz: string;
  inclinationDeg: string;
  azimuthDeg: string;
  toolfaceDeg: string;
  nearBitIncDeg: string;
}

export interface SensorOrientation {
  gxSign: 1 | -1;
  gySign: 1 | -1;
  gzSign: 1 | -1;
  bxSign: 1 | -1;
  bySign: 1 | -1;
  bzSign: 1 | -1;
}

export interface WitsMappingRow {
  internalField: string;
  recordId: string;
}

export interface AppSettings {
  mode: Mode;
  rpcTarget: string;
  bridgeUrl: string;
  bitLeadM: number;
  vsaDeg: number;
  enableRawSensorSurveys: boolean;
  enableFallbackSurveys: boolean;
  anchor: AnchorStation;
  geomagnetic: GeomagneticSettings;
  sensorOrientation: SensorOrientation;
  csvMapping: ColumnMapping;
  csvSentinels: number[];
  witsHost: string;
  witsPort: number;
  witsMappings: WitsMappingRow[];
}

export interface RawRow {
  rowIndex: number;
  timestamp: string;
  bitDepthM: number | null;
  ropMPerHr: number | null;
  rpm: number | null;
  gx: number | null;
  gy: number | null;
  gz: number | null;
  bx: number | null;
  by: number | null;
  bz: number | null;
  incDeg: number | null;
  aziDeg: number | null;
  toolfaceDeg: number | null;
  source: "csv" | "wits";
}

export interface ComputedRow extends RawRow {
  md: number | null;
  surveySkipped: boolean;
  skipReason: string | null;
  surveySource: "raw_mwd" | "fallback_inc_azi" | "none";
  surveyAccepted: boolean;
  isProjection: boolean;
  sidetrackId: number;
  gravTotalMg: number | null;
  magTotalNt: number | null;
  dipDeg: number | null;
  incComputedDeg: number | null;
  aziComputedDeg: number | null;
  tfComputedDeg: number | null;
  tvd: number | null;
  ns: number | null;
  ew: number | null;
  vsec: number | null;
}

export interface WitsRecord {
  recordId: string;
  value: string;
}
