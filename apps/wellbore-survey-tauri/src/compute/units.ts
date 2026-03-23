export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;

export function degToRad(v: number): number {
  return v * DEG_TO_RAD;
}

export function radToDeg(v: number): number {
  return v * RAD_TO_DEG;
}
