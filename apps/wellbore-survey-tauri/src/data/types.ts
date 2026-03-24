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
  /** Total geomagnetic field strength (nT). Bridge converts to Gauss internally. */
  bTotal: number;
  dipAngleDeg: number;
  applyAxial: boolean;
  sucopGate: SucopGateSettings;
}

export type SucopGateRolloutMode = "legacy_only" | "advisory" | "authority";

export interface SucopGateSettings {
  mode: SucopGateRolloutMode;
  enableObservability: number;
  disableObservability: number;
  useMinPredictedAxialField: boolean;
  minPredictedAxialField: number;
  useMaxTotalFieldError: boolean;
  maxTotalFieldError: number;
  useMaxAxialFieldError: boolean;
  maxAxialFieldError: number;
}

export interface ColumnMapping {
  date: string;
  time: string;
  holeDepthM: string;
  bitDepthM: string;
  ropMPerHr: string;
  rpm: string;
  torque: string;
  pumpRate1Lpm: string;
  pumpRate2Lpm: string;
  pumpRate3Lpm: string;
  pumpRateTotalLpm: string;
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

/** g = 1g, mps2 = m/s^2, milli-g = MWD convention 1000 = 1g */
export type GravInputUnit = "g" | "mps2" | "milli-g";
export type MagInputUnit = "gauss" | "uT" | "nT";

export interface QcSettings {
  /** Gravity tolerance in milli-g (1000 = 1g). */
  gravToleranceMg: number;
  magToleranceNt: number;
  dipToleranceDeg: number;
  /** Expected gravity magnitude in milli-g (1000 = 1g). */
  expectedGravMg: number;
  gravInputUnit: GravInputUnit;
  magInputUnit: MagInputUnit;
}

export interface WitsMappingRow {
  internalField: string;
  recordId: string;
}

export interface WitsMergeFieldRule {
  internalField: string;
  /** Max seconds allowed since previous required field in sequence. */
  maxWaitSec: number;
}

export interface WitsMergeSettings {
  /** Hard timeout for flushing incomplete merged groups. */
  flushTimeoutSec: number;
  /** Safety valve to avoid unbounded group growth. */
  maxFramesPerGroup: number;
  /** Required field sequence and per-step timing between fields. */
  fieldRules: WitsMergeFieldRule[];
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
  qc: QcSettings;
  csvMapping: ColumnMapping;
  csvSentinels: number[];
  witsHost: string;
  witsPort: number;
  witsMappings: WitsMappingRow[];
  witsMerge: WitsMergeSettings;
}

export interface RawRow {
  rowIndex: number;
  timestamp: string;
  holeDepthM: number | null;
  bitDepthM: number | null;
  ropMPerHr: number | null;
  rpm: number | null;
  torque: number | null;
  pumpRate1Lpm: number | null;
  pumpRate2Lpm: number | null;
  pumpRate3Lpm: number | null;
  pumpRateTotalLpm: number | null;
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

export type RigState =
  | "DRILLING"
  | "TRIPPING"
  | "CIRCULATING"
  | "OUT_OF_HOLE"
  | "CONNECTION"
  | "OTHER";

export type RigSubState =
  | "ROTARY_DRILLING"
  | "SLIDE_DRILLING"
  | "BACKREAMING"
  | "REAMING"
  | "TRIP_IN"
  | "TRIP_OUT"
  | "CONNECTION_MAKE"
  | "CONNECTION_BREAK"
  | "CIRCULATE_ON_BOTTOM"
  | "CIRCULATE_OFF_BOTTOM"
  | "OOH_STANDBY"
  | "STATIC_IN_HOLE"
  | "UNKNOWN";

export interface ComputedRow extends RawRow {
  md: number | null;
  /** Course length from previous computed station in this sidetrack. */
  cl: number | null;
  surveySkipped: boolean;
  skipReason: string | null;
  surveySource: "raw_mwd" | "fallback_inc_azi" | "none";
  surveyAccepted: boolean;
  isProjection: boolean;
  sidetrackId: number;
  /** Parent survey row index used as the sidetrack chain anchor. */
  tieOnRowIdx: number | null;
  parentSidetrackId: number | null;
  /** MD of the divergence-selected sidetrack kickoff survey. */
  kickoffMd: number | null;
  /** True only for the selected kickoff row within a sidetrack. */
  isSidetrackKickoff: boolean;
  /** Gravity magnitude in milli-g (1000 = 1g). */
  gravTotalMg: number | null;
  magTotalNt: number | null;
  dipDeg: number | null;
  qcDebug: string | null;
  sucopAllow: boolean | null;
  sucopState: "ENABLED" | "DISABLED" | null;
  sucopMode: SucopGateRolloutMode | null;
  sucopObservability: number | null;
  sucopPredictedAxialNt: number | null;
  sucopTotalFieldErrorNt: number | null;
  sucopAxialFieldErrorNt: number | null;
  sucopReasonCodes: string | null;
  sucopDisagreesLegacy: boolean | null;
  sucopBzCorrApplied: boolean | null;
  incComputedDeg: number | null;
  aziComputedDeg: number | null;
  tfComputedDeg: number | null;
  tvd: number | null;
  ns: number | null;
  ew: number | null;
  vsec: number | null;
  rigState: RigState;
  rigSubState: RigSubState;
  /** Coarse numeric code compatible with common IADC activity buckets. */
  rigStateCode: number;
  /** 0..1 heuristic confidence from telemetry completeness and signal strength. */
  rigStateConfidence: number;
  rigStateReason: string;
}

export interface WitsRecord {
  recordId: string;
  value: string;
}
