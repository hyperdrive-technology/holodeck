/**
 * Vessel cutaways face the camera (Des, 2026-12-06).
 *
 * Every vessel built on `Tank` (all tank presets, the mixer) has a cut-away
 * window in its wall that shows the liquid. It was cut at a fixed wall angle
 * (`windowYawDeg`, 45 deg = towards the home iso camera), so after a Q/E turn
 * or a 3D orbit it pointed away from the viewer. `Tank` now turns the windowed
 * shell (wall, liner, dome / cone lid, rings and outline lines) about the
 * vessel's vertical axis every frame so the window keeps the same relation to
 * the camera that it has in the home iso view. Everything else (legs, skirt,
 * bottom closure, nozzle, agitator, the liquid body, ports, pipes, labels)
 * stays fixed in the world.
 *
 * ANGLES: "wall angle" theta as in vessel-ports.ts and three's
 * CylinderGeometry: a wall point is (x, z) = (r sin theta, r cos theta), and a
 * rotation of phi about +Y turns theta into theta + phi. The turn returned
 * here is a world-space rotation about +Y; 0 = the window exactly where it is
 * cut today. The home iso camera sits at wall angle
 * `HOME_CAMERA_WALL_ANGLE` (pi/4), so
 *
 *     turn = (wall angle of the direction to the camera) - pi/4 + topDownOffset
 *
 * DIRECTION TO THE CAMERA:
 * - Orthographic camera (iso, 2D): one direction for the whole scene, the
 *   ground projection of the camera's backward axis.
 * - Perspective camera (3D): each vessel's own direction, camera position
 *   minus vessel position on the floor, so vessels left and right of the
 *   screen centre both show their window. While the 3D camera is still nearly
 *   orthographic (the iso <-> 3D / 2D <-> 3D "dolly zoom", fov animating from
 *   FLAT_FOV_DEG) the per-vessel direction is blended with the global one by
 *   `perspectiveWeight`, so the switch from the orthographic camera never pops.
 *
 * TOP-DOWN (2D): the 2D view is the iso pose turned by pi/4 and tipped to
 * straight down (pose.ts `toggleTopDown`). Facing the camera there would turn
 * every window by -pi/4 in the home 2D view, which must stay pixel-identical.
 * So, for the orthographic camera, the turn gets `topDownOffset` = pi/4 * u,
 * where u = 1 - cot(elevation) * tan(ISO_ELEVATION) is 0 at the iso elevation
 * and 1 straight down. The orthographic iso <-> 2D tween keeps the camera
 * height and lerps the yaw by pi/4 and the ground radius to 0, so u is exactly
 * the tween's t and the two terms cancel: the window does not move at all
 * while the view tips over, and 2D after a Q/E turn shows the same window as
 * the iso view it came from. The perspective camera uses the same offset
 * scaled by how flat it still is (1 at FLAT_FOV_DEG, 0 at ORBIT_FOV_DEG), so
 * 2D <-> 3D is continuous too, and in a settled 3D view the window faces the
 * camera exactly at every elevation.
 *
 * Pure maths (no React; three only for reading a camera), unit-tested in
 * cutaway-facing.test.ts.
 */
import { Vector3, type Camera, type PerspectiveCamera } from 'three';
import { initialIsoPose } from '../../src/iso/pose';
import { FLAT_FOV_DEG, ISO_ELEVATION, ORBIT_FOV_DEG } from '../../src/iso/view-mode';

/** Wall angle of the home iso camera (pose yaw pi/4 => camera on +X+Z => theta pi/4). */
export const HOME_CAMERA_WALL_ANGLE = yawToWallAngle(initialIsoPose().yaw);

/** Below this horizontal length a direction is treated as vertical (no azimuth). */
const EPS = 1e-9;
const TAN_ISO = Math.tan(ISO_ELEVATION);

type Vec3 = { x: number; y: number; z: number };

/** What the facing needs from a camera (CameraFacingInput.fromCamera reads a three camera). */
export interface CameraFacingInput {
  /** Camera position, world. */
  position: Vec3;
  /** Camera's backward axis (+Z column of its world matrix: from the target towards the camera), unit length. */
  back: Vec3;
  /** Camera's up axis (+Y column of its world matrix), unit length. */
  up: Vec3;
  /** Perspective (3D) vs orthographic (iso / 2D). */
  perspective: boolean;
  /** Vertical field of view in degrees (perspective only). */
  fovDeg: number;
}

/**
 * Fill `out` from a three camera, in WORLD space (vessel positions are world,
 * so a camera under a rotated parent rig must not be read in local space).
 * `updateMatrixWorld()` refreshes the camera and its parents (the rigs set
 * position + quaternion and do not always refresh `matrixWorld` before the
 * frame renders); position is matrixWorld elements 12-14, the backward axis
 * is column 2 (8-10) and the up axis column 1 (4-6), both normalised.
 * Allocation-free once `out` holds Vector3s.
 */
export function readCameraFacing(camera: Camera, out: CameraFacingInput): CameraFacingInput {
  const persp = (camera as PerspectiveCamera).isPerspectiveCamera === true;
  camera.updateMatrixWorld();
  const e = camera.matrixWorld.elements;
  out.position = (out.position instanceof Vector3 ? out.position : new Vector3()).set(e[12]!, e[13]!, e[14]!);
  out.back = (out.back instanceof Vector3 ? out.back : new Vector3()).set(e[8]!, e[9]!, e[10]!).normalize();
  out.up = (out.up instanceof Vector3 ? out.up : new Vector3()).set(e[4]!, e[5]!, e[6]!).normalize();
  out.perspective = persp;
  out.fovDeg = persp ? (camera as PerspectiveCamera).fov : 0;
  return out;
}

/** A reusable `CameraFacingInput` for `readCameraFacing` (no allocation per frame). */
export function createCameraFacingInput(): CameraFacingInput {
  return { position: new Vector3(), back: new Vector3(), up: new Vector3(), perspective: false, fovDeg: 0 };
}

/** IsoPose / OrbitPose yaw (0 = camera on +X, pi/2 = on +Z) to a wall angle. */
export function yawToWallAngle(yaw: number): number {
  return Math.PI / 2 - yaw;
}

/** Wrap an angle to (-pi, pi]. */
export function wrapAngle(a: number): number {
  const r = (a + Math.PI) % (2 * Math.PI);
  const w = (r <= 0 ? r + 2 * Math.PI : r) - Math.PI;
  return w + 0; // + 0 turns -0 into 0
}

/**
 * How much of the per-vessel direction a camera uses: 0 for an orthographic
 * camera and a perspective one at FLAT_FOV_DEG, 1 at ORBIT_FOV_DEG and wider.
 */
export function perspectiveWeight(cam: Pick<CameraFacingInput, 'perspective' | 'fovDeg'>): number {
  if (!cam.perspective) return 0;
  const w = (cam.fovDeg - FLAT_FOV_DEG) / (ORBIT_FOV_DEG - FLAT_FOV_DEG);
  return Math.min(1, Math.max(0, w));
}

/**
 * 0 at or below the iso elevation, 1 straight down (see the header: linear in
 * the orthographic iso <-> 2D tween). `sinElevation` is the camera's
 * backward-axis Y.
 */
export function topDownAmount(sinElevation: number): number {
  const s = Math.min(1, Math.max(-1, sinElevation));
  if (s <= 0) return 0;
  const cos = Math.sqrt(Math.max(0, 1 - s * s));
  const u = 1 - (cos / s) * TAN_ISO;
  return Math.min(1, Math.max(0, u));
}

/**
 * Global direction to the camera on the floor, as a wall angle: the camera's
 * backward axis projected on the floor; straight down (no horizontal part)
 * falls back to minus the screen-up axis, which is the same direction an
 * instant before reaching vertical.
 */
export function globalCameraWallAngle(cam: Pick<CameraFacingInput, 'back' | 'up'>): number {
  const bx = cam.back.x;
  const bz = cam.back.z;
  if (bx * bx + bz * bz > EPS * EPS) return Math.atan2(bx, bz);
  return Math.atan2(-cam.up.x, -cam.up.z);
}

/**
 * World turn (radians about +Y) for the windowed shell of a vessel whose axis
 * stands at world (vesselX, vesselZ). 0 = as cut (home iso view). Wrapped to
 * (-pi, pi].
 */
export function cutawayWorldTurn(cam: CameraFacingInput, vesselX: number, vesselZ: number): number {
  const global = globalCameraWallAngle(cam);
  const w = perspectiveWeight(cam);
  let facing = global;
  if (w > 0) {
    let dx = cam.position.x - vesselX;
    let dz = cam.position.z - vesselZ;
    const len = Math.hypot(dx, dz);
    if (len > EPS) {
      // Blend unit vectors (not angles): an angle lerp has to pick a way round and
      // jumps when the difference crosses 180 deg; a vector blend only swings fast
      // through the (measure-zero) case where the two exactly cancel.
      dx = (dx / len) * w + Math.sin(global) * (1 - w);
      dz = (dz / len) * w + Math.cos(global) * (1 - w);
      if (Math.hypot(dx, dz) > EPS) facing = Math.atan2(dx, dz);
    }
  }
  const topDown = (Math.PI / 4) * topDownAmount(cam.back.y) * (1 - w);
  return wrapAngle(facing - HOME_CAMERA_WALL_ANGLE + topDown);
}

/**
 * The same turn in the vessel's own frame: a parent whose +Z axis points at
 * world wall angle `parentYaw` (a placement rotated by `parentYaw` about +Y)
 * already turns the window by that much, so it is taken off. The result is
 * what goes on the shell group's `rotation.y`.
 */
export function cutawayLocalTurn(worldTurn: number, parentYaw: number): number {
  return wrapAngle(worldTurn - parentYaw);
}

/**
 * Wall angle that a parent world matrix (three's column-major `elements`)
 * turns its local +Z axis to. Identity = 0.
 */
export function parentWallYaw(elements: ArrayLike<number>): number {
  const zx = elements[8]!;
  const zz = elements[10]!;
  if (zx * zx + zz * zz < EPS * EPS) return 0;
  return Math.atan2(zx, zz);
}
