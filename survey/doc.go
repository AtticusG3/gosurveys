// Package survey implements wellbore survey geometry used by the Suslik service (from curated docs).
//
// Calculations covered:
//
//   - Minimum curvature: dogleg, ratio factor, TVD/NS/EW increments, DLS (deg/30 m).
//   - Vertical-section plan miss: HD (crossline) and VD; optional legacy VD sign matching decompiled JS.
//   - VSec increment: projection of horizontal displacement onto section azimuth (corrected vs Suslik chord*cos(vsa-azi)).
//   - H offset, total horizontal length, closure azimuth, build/turn rates (deg per 30 m or per 100 ft).
//   - MWD vector path: gravity toolface (SUCTLF), inclination (SUCINC), magnetic azimuth (SUCAZI), declination/grid delta, axial Bz search (Suslik axial()).
//   - Dogleg / inter-station toolface: industry upper-station form plus LegacySuslik for parity with getToolface.
//   - Dead reckoning: ROP-based MD steps, PDP-style slide dogleg (TF + DLS/CL) vs rotate build/turn rates,
//     RPM-threshold auto mode, near-bit inc/TF injection, and slide/rotate segment trend aggregation.
//
// Angles are radians unless a name includes Deg.
package survey
