# User guide: GoSurveys

This guide is for people who **run the application** to review survey-style data from a file or a live WITS-style TCP feed. It does not describe network ports or APIs; for that, see the [Integration guide](../integration/README.md).

## What this application does

The GoSurveys desktop app (Tauri + React) helps you:

- **Replay CSV files** of MWD-style vectors and related channels, compute inclination, azimuth, and toolface via the backend math service, and build a **minimum-curvature survey chain** (TVD, NS, EW, vertical section).
- Optionally connect to a **WITS-style TCP server** that sends ASCII frames (see [WITS wire format](../../WITS_PROTOCOL.md) for frame structure) and map incoming record IDs to columns the app understands.
- **Playback** the timeline, inspect **plots**, view **sidetrack lineage and summary**, and use **Settings** for geomagnetic parameters, QC, sensor orientation, CSV/WITS mappings, and WITS merge policy.

Angles in the UI are shown in **degrees**; the engine uses radians internally.

## Getting the app running

Install prerequisites and start the RPC service, HTTP bridge, and app as described in:

- [GoSurveys app README](../../apps/wellbore-survey-tauri/README.md)

You can start everything at once with `manage-services.ps1` from the repository root (Windows), or run each component manually. If the bridge or RPC server is not running, survey computation will fail; see [Integration: troubleshooting](../integration/README.md#troubleshooting) for what each piece does.

## Main workflows

### Load and review a CSV

1. Use **Load CSV** to open a file (native file dialog in the Tauri app).
2. Column mapping is configured under **Settings** (header names or `#<index>` for zero-based columns). Sentinels for “missing” values are also set there.
3. The **Surveys + Plots** tab shows accepted survey rows (grouped by sidetrack where applicable), plots, and playback controls.
4. Use the scrubber and **Play** to move through time. “Accepted” rows are those that passed the app’s rule checks; skipped rows may still appear in the timeline with a skip reason.
5. If sidetracks are detected, switch sidetrack subtabs in **Accepted Surveys** and review tie-on context in the **Sidetrack Summary** panel.

### Paste tab-separated rows

On the main survey grid (sidetrack 0), you can **paste** tab-separated lines to append rows (useful for quick tests). Format expectations are documented in the [Developer guide](../developer/README.md) via the CSV pipeline (same underlying row model).

### Realtime WITS

1. Configure **WITS host and port** in **Settings**.
2. Click **Start WITS** to connect (requires the **native Tauri app**; not available in a plain browser dev session).
3. **Stop WITS** disconnects the client.

The wire format is line-based ASCII with `&&` / `!!` frame delimiters and CRLF; details are in [WITS_PROTOCOL.md](../../WITS_PROTOCOL.md). Your WITS server must speak a compatible subset; record-to-field mapping is under Settings.
Frames are merged into row groups based on the configured WITS merge field order/timeouts before the survey pipeline runs.

### Projections tab

The **Projections** tab lists **bit projection** rows derived from replay visibility (ROP/RPM and related channels). Use it to inspect projection-specific columns separately from the main survey grid.

### Settings

**Settings** persist locally. They cover:

- Geomagnetic / correction inputs used when solving MWD vectors (declination, grid convergence, optional axial correction, and similar).
- SUCOP gate rollout mode and thresholds used by the backend solve path.
- Survey QC thresholds and sensor sign orientation.
- **CSV mapping** and **sentinels**.
- **WITS mappings** from four-character record IDs to application fields.
- WITS merge policy (`flush timeout`, `max frames`, and ordered field rules with per-step wait limits).

Changing settings affects **new** processing; reload CSV or reconnect WITS if you need everything recomputed with new parameters.

## Limitations

- Survey solve may be **skipped** if gravity or magnetic vectors are missing/sentinel, or if G/B vectors are unchanged from the last solved row. Skipped behavior is described in the app README: [Wellbore Survey Tauri README](../../apps/wellbore-survey-tauri/README.md).
- WITS and RPC are intended for **local or controlled networks**.

## Where to go next

| Need | Document |
|------|----------|
| Ports, HTTP API, RPC methods, env vars | [Integration guide](../integration/README.md) |
| Build from source, tests, code layout | [Developer guide](../developer/README.md) |
| All documentation indexes | [Documentation hub](../README.md) |
| Repository overview | [Root README](../../README.md) |
