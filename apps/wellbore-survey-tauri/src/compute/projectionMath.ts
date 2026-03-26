/**
 * Pure math for bit projection (NED: North, East, TVD down). Internal angles in radians.
 * Aligned with survey.MinimumCurvature / canonical_trajectory_projection_definitions.txt sec 5.
 */

import { degToRad } from "./units";

const VERT_SIN_I_EPS = Math.sin(degToRad(2));

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

function hypot3(x: number, y: number, z: number): number {
  return Math.hypot(Math.hypot(x, y), z);
}

function normalize3(x: number, y: number, z: number): Vec3 {
  const n = hypot3(x, y, z);
  if (n < 1e-15) return { x: 0, y: 0, z: 0 };
  return { x: x / n, y: y / n, z: z / n };
}

function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/** Unit tangent (North, East, Down) from IncSurvey and AziSurvey in radians. */
export function tangentNEDFromIncAzi(incRad: number, aziRad: number): Vec3 {
  const si = Math.sin(incRad);
  return {
    x: si * Math.cos(aziRad),
    y: si * Math.sin(aziRad),
    z: Math.cos(incRad)
  };
}

/** Inc and azi (rad) from unit NED tangent. */
export function incAziFromTangentNED(t: Vec3): { incRad: number; aziRad: number } {
  const incRad = Math.acos(Math.max(-1, Math.min(1, t.z)));
  const h = Math.hypot(t.x, t.y);
  const aziRad = h < 1e-15 ? 0 : Math.atan2(t.y, t.x);
  return { incRad, aziRad };
}

export interface ProjectionFrame {
  t: Vec3;
  h: Vec3;
  c: Vec3;
  blendWeight: number;
  usedFallback: boolean;
}

function highSideGravity(t: Vec3): Vec3 {
  const gn = -t.x * t.z;
  const ge = -t.y * t.z;
  const gd = 1 - t.z * t.z;
  return normalize3(gn, ge, gd);
}

/** C = T x North, H = C x T, North = (1,0,0). */
function highSideFallback(t: Vec3): Vec3 {
  const cx = 0;
  const cy = t.z;
  const cz = -t.y;
  const c = normalize3(cx, cy, cz);
  if (hypot3(c.x, c.y, c.z) < 1e-15) return { x: 0, y: 0, z: 0 };
  const hx = c.y * t.z - c.z * t.y;
  const hy = c.z * t.x - c.x * t.z;
  const hz = c.x * t.y - c.y * t.x;
  return normalize3(hx, hy, hz);
}

export function buildProjectionFrame(incRad: number, aziRad: number): ProjectionFrame | null {
  const t = tangentNEDFromIncAzi(incRad, aziRad);
  const si = Math.sin(incRad);
  const w = Math.max(0, Math.min(1, VERT_SIN_I_EPS > 0 ? si / VERT_SIN_I_EPS : 1));

  const hg = highSideGravity(t);
  const hgLen = hypot3(hg.x, hg.y, hg.z);
  let usedFallback = false;
  let h: Vec3;
  if (hgLen < 1e-15) {
    usedFallback = true;
    h = highSideFallback(t);
  } else {
    const hf = highSideFallback(t);
    const hfLen = hypot3(hf.x, hf.y, hf.z);
    if (hfLen < 1e-15) {
      h = hg;
    } else {
      const bn = w * hg.x + (1 - w) * hf.x;
      const be = w * hg.y + (1 - w) * hf.y;
      const bd = w * hg.z + (1 - w) * hf.z;
      h = normalize3(bn, be, bd);
      if (w < 1) usedFallback = true;
    }
  }
  const hl = hypot3(h.x, h.y, h.z);
  if (hl < 1e-15) return null;

  const cx = t.y * h.z - t.z * h.y;
  const cy = t.z * h.x - t.x * h.z;
  const cz = t.x * h.y - t.y * h.x;
  const c = normalize3(cx, cy, cz);
  if (hypot3(c.x, c.y, c.z) < 1e-15) return null;

  return { t, h, c, blendWeight: w, usedFallback };
}

export function toolfaceDirection(frame: ProjectionFrame, toolfaceRad: number): Vec3 {
  const co = Math.cos(toolfaceRad);
  const si = Math.sin(toolfaceRad);
  return normalize3(co * frame.h.x + si * frame.c.x, co * frame.h.y + si * frame.c.y, co * frame.h.z + si * frame.c.z);
}

/** CurvatureObserved deg/30m to rad/m for arc stepping. */
export function curvatureDegPer30mToRadPerM(curvDegPer30m: number): number {
  return degToRad(curvDegPer30m) / 30;
}

export function integrateConstantCurvatureNED(
  startNorth: number,
  startEast: number,
  startTvd: number,
  inc0Rad: number,
  azi0Rad: number,
  advanceM: number,
  curvatureRadPerM: number,
  toolfaceRad: number,
  stepM = 0.5
): { north: number; east: number; tvd: number; incRad: number; aziRad: number } {
  let n = startNorth;
  let e = startEast;
  let d = startTvd;
  let inc = inc0Rad;
  let azi = azi0Rad;
  if (advanceM <= 0) {
    return { north: n, east: e, tvd: d, incRad: inc, aziRad: azi };
  }
  const nSteps = Math.max(1, Math.ceil(advanceM / stepM));
  const ds = advanceM / nSteps;
  const k = curvatureRadPerM;

  for (let s = 0; s < nSteps; s += 1) {
    const frame = buildProjectionFrame(inc, azi);
    if (!frame) break;
    const dir = toolfaceDirection(frame, toolfaceRad);
    let t = tangentNEDFromIncAzi(inc, azi);
    const tx = t.x + k * dir.x * ds;
    const ty = t.y + k * dir.y * ds;
    const tz = t.z + k * dir.z * ds;
    t = normalize3(tx, ty, tz);
    n += t.x * ds;
    e += t.y * ds;
    d += t.z * ds;
    const ia = incAziFromTangentNED(t);
    inc = ia.incRad;
    azi = ia.aziRad;
  }
  return { north: n, east: e, tvd: d, incRad: inc, aziRad: azi };
}

export function linearSlopeIncOverMd(
  md: number[],
  incDeg: number[]
): number | null {
  if (md.length !== incDeg.length || md.length < 2) return null;
  const n = md.length;
  let sumW = 0;
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumXY = 0;
  for (let i = 0; i < n; i += 1) {
    const x = md[i];
    const y = incDeg[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    sumW += 1;
    sumX += x;
    sumY += y;
    sumXX += x * x;
    sumXY += x * y;
  }
  const denom = sumW * sumXX - sumX * sumX;
  if (Math.abs(denom) < 1e-18) return null;
  return (sumW * sumXY - sumX * sumY) / denom;
}

export function wrapAziDeg(deg: number): number {
  let o = deg % 360;
  if (o < 0) o += 360;
  return o;
}

export function vsecIncrementM(dNs: number, dEw: number, vsaDeg: number): number {
  const vsa = degToRad(vsaDeg);
  return dNs * Math.cos(vsa) + dEw * Math.sin(vsa);
}

export function frameOrthogonalityMaxDot(frame: ProjectionFrame): number {
  return Math.max(Math.abs(dot3(frame.t, frame.h)), Math.abs(dot3(frame.t, frame.c)), Math.abs(dot3(frame.h, frame.c)));
}
