import { degToRad, radToDeg } from "./units";

/** Matches survey.minimum_curvature.mcSmallDogleg */
const MC_SMALL_DOGLEG = 0.02;

function clamp(x: number, lo: number, hi: number): number {
  if (x <= lo) return lo;
  if (x >= hi) return hi;
  return x;
}

/** RF = (2/beta)*tan(beta/2) with stable small-angle expansion. */
export function ratioFactor(beta: number): number {
  if (beta < MC_SMALL_DOGLEG) {
    const b2 = beta * beta;
    return 1 + b2 / 12 + (b2 * b2) / 120;
  }
  const h = beta * 0.5;
  return (2 * Math.tan(h)) / beta;
}

/** Minimum-curvature dogleg between (I1,A1) and (I2,A2), radians. */
export function doglegAngleRad(inc1: number, azi1: number, inc2: number, azi2: number): number {
  const dI = (inc2 - inc1) * 0.5;
  const dA = (azi2 - azi1) * 0.5;
  let s = Math.sin(dI) * Math.sin(dI) + Math.sin(inc1) * Math.sin(inc2) * Math.sin(dA) * Math.sin(dA);
  s = clamp(s, 0, 1);
  return 2 * Math.asin(Math.sqrt(s));
}

export interface McSegment {
  deltaMd: number;
  doglegRad: number;
  rf: number;
  dTvd: number;
  dns: number;
  dew: number;
}

/** Minimum curvature increments between two drill points (angles in radians). */
export function minimumCurvature(
  md1: number,
  inc1: number,
  azi1: number,
  md2: number,
  inc2: number,
  azi2: number
): McSegment {
  let dmd = md2 - md1;
  if (dmd <= 0) {
    dmd = 1e-5;
  }
  const beta = doglegAngleRad(inc1, azi1, inc2, azi2);
  const rf = ratioFactor(beta);
  const half = dmd * 0.5 * rf;
  return {
    deltaMd: md2 - md1,
    doglegRad: beta,
    rf,
    dTvd: half * (Math.cos(inc1) + Math.cos(inc2)),
    dns: half * (Math.sin(inc1) * Math.cos(azi1) + Math.sin(inc2) * Math.cos(azi2)),
    dew: half * (Math.sin(inc1) * Math.sin(azi1) + Math.sin(inc2) * Math.sin(azi2))
  };
}

/** Unit direction (north, east, down TVD) from inclination and azimuth, radians. */
function dirVecFromIncAzi(inc: number, azi: number): { x: number; y: number; z: number } {
  const si = Math.sin(inc);
  return {
    x: si * Math.cos(azi),
    y: si * Math.sin(azi),
    z: Math.cos(inc)
  };
}

/** Inclination [0, pi] and azimuth [0, 2*pi) from a unit direction vector (N,E,TVD down). */
function incAziFromDirVec(v: { x: number; y: number; z: number }): { inc: number; azi: number } {
  const inc = Math.acos(clamp(v.z, -1, 1));
  let azi = Math.atan2(v.y, v.x);
  if (azi < 0) azi += 2 * Math.PI;
  return { inc, azi };
}

/**
 * Direction at fraction t along the minimum-curvature great-circle arc from dir1 to dir2.
 * t in [0, 1] is fraction of measured depth: (md - md1) / (md2 - md1).
 */
export function slerpIncAziRad(
  inc1: number,
  azi1: number,
  inc2: number,
  azi2: number,
  t: number
): { inc: number; azi: number } {
  if (t <= 0) return { inc: inc1, azi: azi1 };
  if (t >= 1) return { inc: inc2, azi: azi2 };

  const v1 = dirVecFromIncAzi(inc1, azi1);
  const v2 = dirVecFromIncAzi(inc2, azi2);
  const dot = clamp(v1.x * v2.x + v1.y * v2.y + v1.z * v2.z, -1, 1);
  const beta = Math.acos(dot);

  if (beta < 1e-14) {
    return { inc: inc1, azi: azi1 };
  }

  const w1 = Math.sin((1 - t) * beta) / Math.sin(beta);
  const w2 = Math.sin(t * beta) / Math.sin(beta);
  const vx = w1 * v1.x + w2 * v2.x;
  const vy = w1 * v1.y + w2 * v2.y;
  const vz = w1 * v1.z + w2 * v2.z;
  const len = Math.hypot(vx, vy, vz);
  if (len < 1e-15) {
    return { inc: inc1, azi: azi1 };
  }
  return incAziFromDirVec({ x: vx / len, y: vy / len, z: vz / len });
}

export interface SolvedStationDeg {
  md: number;
  incDeg: number;
  aziDeg: number;
  tvd: number;
  ns: number;
  ew: number;
  vsec: number;
}

/**
 * Position and attitude at MD between two solved stations using the same minimum-curvature
 * arc as the surveyed chain (constant toolface between stations). Falls back to caller if not applicable.
 */
export function projectMinimumCurvatureBetween(
  base: SolvedStationDeg,
  md: number,
  next: SolvedStationDeg,
  vsaDeg: number
): { tvd: number; ns: number; ew: number; vsec: number; incDeg: number; aziDeg: number } | null {
  const span = next.md - base.md;
  if (!(span > 0) || !(md > base.md) || !(md < next.md)) {
    return null;
  }

  const i1 = degToRad(base.incDeg);
  const a1 = degToRad(base.aziDeg);
  const i2 = degToRad(next.incDeg);
  const a2 = degToRad(next.aziDeg);

  const t = (md - base.md) / span;
  const { inc: iMid, azi: aMid } = slerpIncAziRad(i1, a1, i2, a2, t);
  const mc = minimumCurvature(base.md, i1, a1, md, iMid, aMid);

  const vsa = degToRad(vsaDeg);
  const dns = mc.dns;
  const dew = mc.dew;
  const dVsec = dns * Math.cos(vsa) + dew * Math.sin(vsa);

  return {
    tvd: base.tvd + mc.dTvd,
    ns: base.ns + dns,
    ew: base.ew + dew,
    vsec: base.vsec + dVsec,
    incDeg: radToDeg(iMid),
    aziDeg: radToDeg(aMid)
  };
}

/** Tangent (constant inc/azi) stepping — legacy projection when no forward station exists. */
export function projectTangentFromSurvey(
  base: SolvedStationDeg,
  md: number,
  vsaDeg: number
): { tvd: number; ns: number; ew: number; vsec: number; incDeg: number; aziDeg: number } {
  const deltaMd = md - base.md;
  if (deltaMd <= 0) {
    return {
      tvd: base.tvd,
      ns: base.ns,
      ew: base.ew,
      vsec: base.vsec,
      incDeg: base.incDeg,
      aziDeg: base.aziDeg
    };
  }

  const inc = degToRad(base.incDeg);
  const azi = degToRad(base.aziDeg);
  const vsa = degToRad(vsaDeg);

  const dTvd = deltaMd * Math.cos(inc);
  const dNs = deltaMd * Math.sin(inc) * Math.cos(azi);
  const dEw = deltaMd * Math.sin(inc) * Math.sin(azi);
  const dVsec = dNs * Math.cos(vsa) + dEw * Math.sin(vsa);

  return {
    tvd: base.tvd + dTvd,
    ns: base.ns + dNs,
    ew: base.ew + dEw,
    vsec: base.vsec + dVsec,
    incDeg: base.incDeg,
    aziDeg: base.aziDeg
  };
}
