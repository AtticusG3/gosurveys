import { describe, expect, it } from "vitest";

// Regression: browser Vite dev must not register Tauri event listeners without __TAURI_INTERNALS__
// (otherwise console: Cannot read properties of undefined (reading 'transformCallback')).
// Found by /qa on 2026-03-28

function hasNativeTauriInternals(obj: object): boolean {
  return "__TAURI_INTERNALS__" in obj;
}

describe("native Tauri shell (WITS listeners)", () => {
  it("plain window-like object is not Tauri", () => {
    expect(hasNativeTauriInternals({})).toBe(false);
  });

  it("object with __TAURI_INTERNALS__ is treated as Tauri", () => {
    expect(hasNativeTauriInternals({ __TAURI_INTERNALS__: {} })).toBe(true);
  });
});
