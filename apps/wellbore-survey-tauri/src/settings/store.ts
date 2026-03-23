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
    return {
      ...defaultSettings,
      ...parsed,
      anchor: { ...defaultSettings.anchor, ...(parsed.anchor ?? {}) },
      geomagnetic: { ...defaultSettings.geomagnetic, ...(parsed.geomagnetic ?? {}) },
      sensorOrientation: { ...defaultSettings.sensorOrientation, ...(parsed.sensorOrientation ?? {}) },
      csvMapping: { ...defaultSettings.csvMapping, ...(parsed.csvMapping ?? {}) }
    };
  } catch {
    return defaultSettings;
  }
}

export function saveSettings(settings: AppSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}
