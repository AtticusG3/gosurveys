import type { AppSettings, ProjectionPolicySettings } from "../data/types";

export const defaultDerivationPolicy = {
  minStableSlideSamples: 4,
  minStableSlideDurationMs: 30_000,
  minStableSlideAdvanceM: 0.3,
  tfStabilityToleranceDeg: 25,
  maxAllowedSampleGapMs: 120_000,
  slideDeltaStartTrimSamples: 1,
  slideDeltaEndTrimSamples: 1,
  compensationMode: "TF_BEND_HEURISTIC" as const
};

export const defaultProjectionPolicy: ProjectionPolicySettings = {
  maxAdvanceM: 200,
  staleSignalThresholdMs: 300_000,
  maxRealtimeWindowRows: 400,
  trendMinRecentSurveys: 3,
  trendMaxAziSpanDeg: 45,
  inc2dBlendWeight: 0.65,
  slideMaxRpmForSlide: 20,
  slideMinRpmForRotate: 45,
  minRopMPerHrForDrilling: 0.25,
  incNearBitCompKb: 1,
  derivation: { ...defaultDerivationPolicy }
};

const defaultBhaId = "bha-default-1";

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
    applyAxial: false,
    sucopGate: {
      mode: "advisory",
      enableObservability: 0.2,
      disableObservability: 0.15,
      useMinPredictedAxialField: false,
      minPredictedAxialField: 9000,
      useMaxTotalFieldError: true,
      maxTotalFieldError: 1500,
      useMaxAxialFieldError: false,
      maxAxialFieldError: 2500
    }
  },
  sensorOrientation: {
    gxSign: -1,
    gySign: -1,
    gzSign: 1,
    bxSign: 1,
    bySign: 1,
    bzSign: 1
  },
  projection: { ...defaultProjectionPolicy },
  bhaConfigs: [
    {
      id: defaultBhaId,
      name: "BHA 1",
      bitLeadM: 0,
      gammaLeadM: 0,
      motorBendDeg: null,
      toolMode: "flow-on",
      sensorOrientation: {
        gxSign: -1,
        gySign: -1,
        gzSign: 1,
        bxSign: 1,
        bySign: 1,
        bzSign: 1
      },
      startMode: "datetime",
      startDateTime: undefined,
      startSidetrackNumber: 0
    }
  ],
  surveyDepth: {
    maxFlowOffLookbackMinutes: 8,
    pumpOnLpm: 200,
    pumpOffLpm: 180
  },
  qc: {
    gravToleranceMg: 3,
    magToleranceNt: 500,
    dipToleranceDeg: 0.75,
    expectedGravMg: 1000,
    gravInputUnit: "g",
    magInputUnit: "gauss"
  },
  csvMapping: {
    date: "YYYY/MM/DD",
    time: "HH:MM:SS",
    holeDepthM: "Hole Depth (meters)",
    bitDepthM: "Bit Depth (meters)",
    ropMPerHr: "Rate Of Penetration (m_per_hr)",
    rpm: "Rotary RPM (RPM)",
    torque: "Torque (N*m)",
    pumpRate1Lpm: "Pump 1 Rate (lpm)",
    pumpRate2Lpm: "Pump 2 Rate (lpm)",
    pumpRate3Lpm: "Pump 3 Rate (lpm)",
    pumpRateTotalLpm: "Total Pump Rate (lpm)",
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
    { internalField: "date", recordId: "" },
    { internalField: "time", recordId: "" },
    { internalField: "holeDepthM", recordId: "0108" },
    { internalField: "bitDepthM", recordId: "0230" },
    { internalField: "torque", recordId: "0135" },
    { internalField: "pumpRate1Lpm", recordId: "0114" },
    { internalField: "pumpRate2Lpm", recordId: "0115" },
    { internalField: "pumpRate3Lpm", recordId: "0116" },
    { internalField: "pumpRateTotalLpm", recordId: "0117" },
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
  ],
  witsMerge: {
    flushTimeoutSec: 90,
    maxFramesPerGroup: 20,
    fieldRules: [
      { internalField: "bitDepthM", maxWaitSec: 0 },
      { internalField: "gx", maxWaitSec: 12 },
      { internalField: "gy", maxWaitSec: 12 },
      { internalField: "gz", maxWaitSec: 12 },
      { internalField: "bx", maxWaitSec: 12 },
      { internalField: "by", maxWaitSec: 12 },
      { internalField: "bz", maxWaitSec: 12 }
    ]
  }
};
