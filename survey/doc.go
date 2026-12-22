// Package survey implements wellbore survey geometry used by this service (from curated docs).
//
// Calculations covered:
//
//   - Minimum curvature: dogleg, ratio factor, TVD/NS/EW increments, DLS (deg/30 m).
//   - Vertical-section plan miss: HD (crossline) and VD; optional legacy VD sign matching decompiled JS.
//   - VSec increment: projection of horizontal displacement onto section azimuth (corrected vs legacy chord*cos(vsa-azi)).
//   - H offset, total horizontal length, closure azimuth, build/turn rates (deg per 30 m or per 100 ft).
//   - MWD vector path: gravity toolface (SUCTLF), inclination (SUCINC), magnetic azimuth (SUCAZI), declination/grid delta, axial Bz search (legacy axial()).
//   - Dogleg / inter-station toolface: industry upper-station form plus LegacyToolface for parity with getToolface.
//   - Dead reckoning: ROP-based MD steps, PDP-style slide dogleg (TF + DLS/CL) vs rotate build/turn rates,
//     RPM-threshold auto mode, near-bit inc/TF injection, and slide/rotate segment trend aggregation.
//   - Multi-method real-time project-ahead (RunProjectionEngine): tangent, trend_n, inc_near_bit_comp_2d,
//     and slide_3d all run; the pick is the first in selectionOrder, which the backtest justifies.
//
// Angles are radians unless a name includes Deg.
package survey
