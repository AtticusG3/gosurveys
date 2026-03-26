import type { AppSettings, BHAConfig, DerivationPolicySettings, ProjectionPolicySettings, SurveyDepthSettings } from "../data/types";
import { defaultDerivationPolicy, defaultProjectionPolicy, defaultSettings } from "./defaults";

const SETTINGS_KEY = "wellbore-survey-mvp-settings-v1";

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) {
      return defaultSettings;
    }
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const parsedWitsMappings = Array.isArray(parsed.witsMappings) ? parsed.witsMappings : [];
    const parsedWitsByField = new Map(parsedWitsMappings.map((row) => [row.internalField, row.recordId]));
    const mergedWitsMappings = [
      ...defaultSettings.witsMappings.map((row) => ({
        internalField: row.internalField,
        recordId: parsedWitsByField.get(row.internalField) ?? row.recordId
      })),
      ...parsedWitsMappings.filter(
        (row) => row.internalField.trim() !== "" && !defaultSettings.witsMappings.some((d) => d.internalField === row.internalField)
      )
    ];

    const parsedBha = Array.isArray(parsed.bhaConfigs) ? (parsed.bhaConfigs as Partial<BHAConfig>[]) : [];
    const legacySo = { ...defaultSettings.sensorOrientation, ...(parsed.sensorOrientation ?? {}) };
    const legacyBitLead = Number.isFinite(parsed.bitLeadM) ? Number(parsed.bitLeadM) : defaultSettings.bitLeadM;
    const mergedBha: BHAConfig[] =
      parsedBha.length > 0
        ? parsedBha.map((b, i) => {
            const def = defaultSettings.bhaConfigs[Math.min(i, defaultSettings.bhaConfigs.length - 1)];
            return {
              id: typeof b.id === "string" && b.id.trim() !== "" ? b.id : def.id,
              name: typeof b.name === "string" && b.name.trim() !== "" ? b.name : `BHA ${i + 1}`,
              bitLeadM: Number.isFinite(b.bitLeadM) ? Number(b.bitLeadM) : def.bitLeadM,
              gammaLeadM: Number.isFinite(b.gammaLeadM) ? Number(b.gammaLeadM) : def.gammaLeadM,
              motorBendDeg:
                b.motorBendDeg === null || b.motorBendDeg === undefined
                  ? def.motorBendDeg ?? null
                  : Number.isFinite(b.motorBendDeg)
                    ? Number(b.motorBendDeg)
                    : null,
              toolMode:
                b.toolMode === "flow-off" || b.toolMode === "em" || b.toolMode === "flow-on" ? b.toolMode : def.toolMode,
              sensorOrientation: {
                ...defaultSettings.sensorOrientation,
                ...(b.sensorOrientation ?? {})
              },
              startMode: b.startMode === "sidetrack" ? "sidetrack" : "datetime",
              startDateTime: typeof b.startDateTime === "string" ? b.startDateTime : undefined,
              startSidetrackNumber: Number.isFinite(b.startSidetrackNumber) ? Number(b.startSidetrackNumber) : def.startSidetrackNumber
            };
          })
        : [{ ...defaultSettings.bhaConfigs[0], bitLeadM: legacyBitLead, sensorOrientation: { ...legacySo } }];

    const parsedSurveyDepth = parsed.surveyDepth as Partial<SurveyDepthSettings> | undefined;
    const parsedProjection = parsed.projection as Partial<ProjectionPolicySettings> | undefined;
    const parsedDer = parsedProjection?.derivation as Partial<DerivationPolicySettings> | undefined;
    const mergedDerivation: DerivationPolicySettings = {
      ...defaultDerivationPolicy,
      ...(parsedDer ?? {}),
      minStableSlideSamples: Number.isFinite(parsedDer?.minStableSlideSamples)
        ? Math.max(2, Math.floor(Number(parsedDer!.minStableSlideSamples)))
        : defaultDerivationPolicy.minStableSlideSamples,
      minStableSlideDurationMs: Number.isFinite(parsedDer?.minStableSlideDurationMs)
        ? Number(parsedDer!.minStableSlideDurationMs)
        : defaultDerivationPolicy.minStableSlideDurationMs,
      minStableSlideAdvanceM: Number.isFinite(parsedDer?.minStableSlideAdvanceM)
        ? Number(parsedDer!.minStableSlideAdvanceM)
        : defaultDerivationPolicy.minStableSlideAdvanceM,
      tfStabilityToleranceDeg: Number.isFinite(parsedDer?.tfStabilityToleranceDeg)
        ? Number(parsedDer!.tfStabilityToleranceDeg)
        : defaultDerivationPolicy.tfStabilityToleranceDeg,
      maxAllowedSampleGapMs: Number.isFinite(parsedDer?.maxAllowedSampleGapMs)
        ? Number(parsedDer!.maxAllowedSampleGapMs)
        : defaultDerivationPolicy.maxAllowedSampleGapMs,
      slideDeltaStartTrimSamples: Number.isFinite(parsedDer?.slideDeltaStartTrimSamples)
        ? Math.max(0, Math.floor(Number(parsedDer!.slideDeltaStartTrimSamples)))
        : defaultDerivationPolicy.slideDeltaStartTrimSamples,
      slideDeltaEndTrimSamples: Number.isFinite(parsedDer?.slideDeltaEndTrimSamples)
        ? Math.max(0, Math.floor(Number(parsedDer!.slideDeltaEndTrimSamples)))
        : defaultDerivationPolicy.slideDeltaEndTrimSamples,
      compensationMode:
        parsedDer?.compensationMode === "NONE" ||
        parsedDer?.compensationMode === "PASS_THROUGH_FLAGGED" ||
        parsedDer?.compensationMode === "TF_BEND_HEURISTIC" ||
        parsedDer?.compensationMode === "EMPIRICAL_RESPONSE_MODEL"
          ? parsedDer.compensationMode
          : defaultDerivationPolicy.compensationMode
    };
    const mergedProjection: ProjectionPolicySettings = {
      ...defaultProjectionPolicy,
      ...(parsedProjection ?? {}),
      derivation: mergedDerivation,
      maxAdvanceM: Number.isFinite(parsedProjection?.maxAdvanceM)
        ? Number(parsedProjection!.maxAdvanceM)
        : defaultProjectionPolicy.maxAdvanceM,
      staleSignalThresholdMs: Number.isFinite(parsedProjection?.staleSignalThresholdMs)
        ? Number(parsedProjection!.staleSignalThresholdMs)
        : defaultProjectionPolicy.staleSignalThresholdMs,
      maxRealtimeWindowRows: Number.isFinite(parsedProjection?.maxRealtimeWindowRows)
        ? Math.max(10, Math.floor(Number(parsedProjection!.maxRealtimeWindowRows)))
        : defaultProjectionPolicy.maxRealtimeWindowRows,
      trendMinRecentSurveys: Number.isFinite(parsedProjection?.trendMinRecentSurveys)
        ? Math.max(2, Math.floor(Number(parsedProjection!.trendMinRecentSurveys)))
        : defaultProjectionPolicy.trendMinRecentSurveys,
      trendMaxAziSpanDeg: Number.isFinite(parsedProjection?.trendMaxAziSpanDeg)
        ? Number(parsedProjection!.trendMaxAziSpanDeg)
        : defaultProjectionPolicy.trendMaxAziSpanDeg,
      inc2dBlendWeight: Number.isFinite(parsedProjection?.inc2dBlendWeight)
        ? Number(parsedProjection!.inc2dBlendWeight)
        : defaultProjectionPolicy.inc2dBlendWeight,
      slideMaxRpmForSlide: Number.isFinite(parsedProjection?.slideMaxRpmForSlide)
        ? Number(parsedProjection!.slideMaxRpmForSlide)
        : defaultProjectionPolicy.slideMaxRpmForSlide,
      slideMinRpmForRotate: Number.isFinite(parsedProjection?.slideMinRpmForRotate)
        ? Number(parsedProjection!.slideMinRpmForRotate)
        : defaultProjectionPolicy.slideMinRpmForRotate,
      minRopMPerHrForDrilling: Number.isFinite(parsedProjection?.minRopMPerHrForDrilling)
        ? Number(parsedProjection!.minRopMPerHrForDrilling)
        : defaultProjectionPolicy.minRopMPerHrForDrilling,
      incNearBitCompKb: Number.isFinite(parsedProjection?.incNearBitCompKb)
        ? Number(parsedProjection!.incNearBitCompKb)
        : defaultProjectionPolicy.incNearBitCompKb
    };

    const mergedSurveyDepth: SurveyDepthSettings = {
      ...defaultSettings.surveyDepth,
      ...(parsedSurveyDepth ?? {}),
      maxFlowOffLookbackMinutes: Number.isFinite(parsedSurveyDepth?.maxFlowOffLookbackMinutes)
        ? Number(parsedSurveyDepth!.maxFlowOffLookbackMinutes)
        : defaultSettings.surveyDepth.maxFlowOffLookbackMinutes,
      pumpOnLpm: Number.isFinite(parsedSurveyDepth?.pumpOnLpm)
        ? Number(parsedSurveyDepth!.pumpOnLpm)
        : defaultSettings.surveyDepth.pumpOnLpm,
      pumpOffLpm: Number.isFinite(parsedSurveyDepth?.pumpOffLpm)
        ? Number(parsedSurveyDepth!.pumpOffLpm)
        : defaultSettings.surveyDepth.pumpOffLpm
    };

    const merged: AppSettings = {
      ...defaultSettings,
      ...parsed,
      anchor: { ...defaultSettings.anchor, ...(parsed.anchor ?? {}) },
      geomagnetic: {
        ...defaultSettings.geomagnetic,
        ...(parsed.geomagnetic ?? {}),
        sucopGate: {
          ...defaultSettings.geomagnetic.sucopGate,
          ...(parsed.geomagnetic?.sucopGate ?? {})
        }
      },
      sensorOrientation: { ...defaultSettings.sensorOrientation, ...(parsed.sensorOrientation ?? {}) },
      bhaConfigs: mergedBha,
      projection: mergedProjection,
      surveyDepth: mergedSurveyDepth,
      qc: { ...defaultSettings.qc, ...(parsed.qc ?? {}) },
      csvMapping: { ...defaultSettings.csvMapping, ...(parsed.csvMapping ?? {}) },
      witsMappings: mergedWitsMappings,
      witsMerge: {
        ...defaultSettings.witsMerge,
        ...(parsed.witsMerge ?? {}),
        fieldRules: Array.isArray(parsed.witsMerge?.fieldRules) && parsed.witsMerge?.fieldRules.length > 0
          ? parsed.witsMerge.fieldRules.map((rule, idx) => ({
              internalField: typeof rule?.internalField === "string" && rule.internalField.trim() !== ""
                ? rule.internalField
                : defaultSettings.witsMerge.fieldRules[Math.min(idx, defaultSettings.witsMerge.fieldRules.length - 1)]
                    .internalField,
              maxWaitSec: Number.isFinite(rule?.maxWaitSec) ? Number(rule.maxWaitSec) : 12
            }))
          : defaultSettings.witsMerge.fieldRules
      }
    };
    // Migration: legacy builds stored expected gravity in mGal.
    // QC now uses milli-g only, so convert obvious legacy values.
    if (merged.qc.expectedGravMg > 10000) {
      merged.qc.expectedGravMg = merged.qc.expectedGravMg / 980.665;
      merged.qc.gravToleranceMg = Math.max(0.5, merged.qc.gravToleranceMg / 980.665);
    }
    const firstBha = merged.bhaConfigs[0];
    if (firstBha) {
      merged.bitLeadM = firstBha.bitLeadM;
      merged.sensorOrientation = { ...firstBha.sensorOrientation };
    }
    return merged;
  } catch {
    return defaultSettings;
  }
}

export function saveSettings(settings: AppSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}
