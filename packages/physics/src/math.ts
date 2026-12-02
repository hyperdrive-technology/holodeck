/**
 * Small plain-data vector helpers. The simulation exchanges plain objects (no
 * three.js types) so it can run in Node tests and, later, in a Worker.
 *
 * Frame: metres, Y up, gravity along -Y. A part's local +X is its working
 * direction (a conveyor's travel direction, as in OIP's technical overview).
 * Yaw is radians about +Y, the same convention as `IsoPlacement.rotation` and
 * three's `rotation.y`: yaw +90° turns local +X onto world -Z.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Unit quaternion (x, y, z, w). */
export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export const vec3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });

export const ZERO: Readonly<Vec3> = Object.freeze(vec3());

/** Quaternion for a rotation of `yaw` radians about +Y. */
export function yawQuat(yaw = 0): Quat {
  const h = yaw / 2;
  return { x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) };
}

/** Rotate `v` by `yaw` radians about +Y (same sense as three's `rotation.y`). */
export function rotateYaw(v: Vec3, yaw = 0): Vec3 {
  if (yaw === 0) return { x: v.x, y: v.y, z: v.z };
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { x: c * v.x + s * v.z + 0, y: v.y, z: -s * v.x + c * v.z + 0 };
}

/** World point of a part-local point, for a part at `origin` turned by `yaw`. */
export function localToWorld(origin: Vec3, yaw: number, local: Vec3): Vec3 {
  const r = rotateYaw(local, yaw);
  return { x: origin.x + r.x, y: origin.y + r.y, z: origin.z + r.z };
}

export function isFiniteVec3(v: unknown): v is Vec3 {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return [o.x, o.y, o.z].every((n) => typeof n === 'number' && Number.isFinite(n));
}

/** Move `current` toward `target` by at most `maxDelta` (OIP part-sdk `approach`). */
export function approach(current: number, target: number, maxDelta: number): number {
  if (!(maxDelta >= 0)) return current;
  if (current < target) return Math.min(target, current + maxDelta);
  return Math.max(target, current - maxDelta);
}
