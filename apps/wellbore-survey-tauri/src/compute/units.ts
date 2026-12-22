export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;

/** 1 Gauss = 100,000 nanotesla; MWD bridge expects B vectors in Gauss. */
export const NANOTESLA_PER_GAUSS = 100_000;

/** Convert total field from nT to Gauss for the solver (matches Bx,By,Bz after toGauss). */
export function bTotalGaussFromNanotesla(nt: number): number {
  return nt / NANOTESLA_PER_GAUSS;
}

export function degToRad(v: number): number {
  return v * DEG_TO_RAD;
}

export function radToDeg(v: number): number {
  return v * RAD_TO_DEG;
}

/** Horizontal displacement along the vertical-section azimuth. */
export function vsecIncrementM(dNs: number, dEw: number, vsaDeg: number): number {
  const vsa = degToRad(vsaDeg);
  return dNs * Math.cos(vsa) + dEw * Math.sin(vsa);
}
