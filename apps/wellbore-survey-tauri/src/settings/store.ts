import type { AppSettings } from "../data/types";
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
    return merged;
  } catch {
    return defaultSettings;
  }
}

export function saveSettings(settings: AppSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}
