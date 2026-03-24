import type { AppSettings, BHAConfig, SurveyDepthSettings } from "../data/types";
import { defaultSettings } from "./defaults";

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
      },
      nearBitProjection: {
        ...defaultSettings.nearBitProjection,
        ...(parsed.nearBitProjection ?? {}),
        enabled:
          typeof parsed.nearBitProjection?.enabled === "boolean"
            ? parsed.nearBitProjection.enabled
            : defaultSettings.nearBitProjection.enabled,
        toolfaceSwitchToGtfIncDeg: Number.isFinite(parsed.nearBitProjection?.toolfaceSwitchToGtfIncDeg)
          ? Math.max(0, Number(parsed.nearBitProjection!.toolfaceSwitchToGtfIncDeg))
          : Number.isFinite((parsed.nearBitProjection as { toolfaceSwitchIncDeg?: number } | undefined)?.toolfaceSwitchIncDeg)
            ? Math.max(0, Number((parsed.nearBitProjection as { toolfaceSwitchIncDeg?: number }).toolfaceSwitchIncDeg))
            : defaultSettings.nearBitProjection.toolfaceSwitchToGtfIncDeg,
        toolfaceSwitchToMtfIncDeg: Number.isFinite(parsed.nearBitProjection?.toolfaceSwitchToMtfIncDeg)
          ? Math.max(0, Number(parsed.nearBitProjection!.toolfaceSwitchToMtfIncDeg))
          : Number.isFinite((parsed.nearBitProjection as { toolfaceSwitchIncDeg?: number } | undefined)?.toolfaceSwitchIncDeg)
            ? Math.max(0, Number((parsed.nearBitProjection as { toolfaceSwitchIncDeg?: number }).toolfaceSwitchIncDeg))
            : defaultSettings.nearBitProjection.toolfaceSwitchToMtfIncDeg,
        defaultSlideDlsDegPer30m: Number.isFinite(parsed.nearBitProjection?.defaultSlideDlsDegPer30m)
          ? Math.max(0, Number(parsed.nearBitProjection!.defaultSlideDlsDegPer30m))
          : defaultSettings.nearBitProjection.defaultSlideDlsDegPer30m,
        maxRotaryBuildDegPer30m: Number.isFinite(parsed.nearBitProjection?.maxRotaryBuildDegPer30m)
          ? Math.max(0, Number(parsed.nearBitProjection!.maxRotaryBuildDegPer30m))
          : defaultSettings.nearBitProjection.maxRotaryBuildDegPer30m,
        maxRotaryTurnDegPer30m: Number.isFinite(parsed.nearBitProjection?.maxRotaryTurnDegPer30m)
          ? Math.max(0, Number(parsed.nearBitProjection!.maxRotaryTurnDegPer30m))
          : defaultSettings.nearBitProjection.maxRotaryTurnDegPer30m,
        maxNearBitIncRateDegPer30m: Number.isFinite(parsed.nearBitProjection?.maxNearBitIncRateDegPer30m)
          ? Math.max(0, Number(parsed.nearBitProjection!.maxNearBitIncRateDegPer30m))
          : defaultSettings.nearBitProjection.maxNearBitIncRateDegPer30m,
        maxNearBitToBitM: Number.isFinite(parsed.nearBitProjection?.maxNearBitToBitM)
          ? Math.max(0, Number(parsed.nearBitProjection!.maxNearBitToBitM))
          : defaultSettings.nearBitProjection.maxNearBitToBitM
      }
    };
    if (merged.nearBitProjection.toolfaceSwitchToMtfIncDeg > merged.nearBitProjection.toolfaceSwitchToGtfIncDeg) {
      merged.nearBitProjection.toolfaceSwitchToMtfIncDeg = merged.nearBitProjection.toolfaceSwitchToGtfIncDeg;
    }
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
