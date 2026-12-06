/**
 * View modes for IsoCanvas: `iso` (orthographic, true isometric), `2d`
 * (orthographic, top-down) and `3d` (perspective camera the user orbits,
 * pans and dollies freely). Pure maths (no three / React), unit-tested in
 * view-mode.test.ts.
 *
 * How the modes relate (extends pose.ts, does not fork it):
 *
 * - `iso` and `2d` are both an `IsoPose` on the orthographic camera; which one
 *   shows is the pose's (radius 0 = top-down), exactly as before.
 * - `3d` adds an `OrbitPose` (azimuth + elevation around the shared look-at
 *   `target`). The iso pose is kept, so leaving 3D lands on a pose again.
 * - `zoom` keeps one meaning in every mode: CSS pixels per world unit AT THE
 *   TARGET. In 3D the camera distance follows from it and the view height
 *   (`orbitDistance`), so the zoom readout, the +/- buttons, fit and the
 *   stored camera all keep working, and switching modes keeps the scale of
 *   whatever is at the look-at point.
 *
 * Switching iso <-> 3D animates the perspective field of view between a
 * near-orthographic `FLAT_FOV_DEG` and `ORBIT_FOV_DEG` while keeping the
 * scale at the target (a "dolly zoom"), so the first frame of 3D looks like
 * the iso view it came from and nothing jumps.
 */
import type { Vector3Tuple } from 'three';
import { clampZoom, MIN_ZOOM, panTarget } from './pan';
import { toggleTopDown, type IsoPose } from './pose';

export type ViewMode = 'iso' | '2d' | '3d';
export const VIEW_MODES: readonly ViewMode[] = ['iso', '2d', '3d'];

export function isViewMode(value: unknown): value is ViewMode {
  return value === 'iso' || value === '2d' || value === '3d';
}

/** Free-camera direction around the look-at point. */
export interface OrbitPose {
  /** Radians around Y, same convention as `IsoPose.yaw` (0 = camera on +X, pi/2 = on +Z). */
  yaw: number;
  /** Radians above the ground plane (0 = level, pi/2 = straight down). */
  elevation: number;
}

const DEG = Math.PI / 180;

/** Vertical field of view of the 3D camera. */
export const ORBIT_FOV_DEG = 40;
/** Field of view a mode switch starts / ends at: close enough to orthographic that the swap does not show. */
export const FLAT_FOV_DEG = 2;
/** Lowest camera elevation: the camera never reaches the floor plane. */
export const MIN_ELEVATION = 5 * DEG;
/** Highest elevation: just short of straight down, where `lookAt` loses the yaw. */
export const MAX_ELEVATION = 89 * DEG;
/** True-isometric elevation, atan(1 / sqrt 2) = 35.26 deg (the home iso pose). */
export const ISO_ELEVATION = Math.atan(Math.SQRT1_2);
/**
 * Largest zoom in 3D. Orthographic views stop at `MAX_ZOOM` (80 px/unit);
 * in 3D zoom is the scale at the target, and 80 still keeps the camera
 * ~9 units away in a 540 px view, too far to look at a robot gripper.
 * Leaving 3D clamps back to the ortho range.
 */
export const MAX_ZOOM_3D = 400;
/** Orbit speed for a pointer drag (rad per CSS px): a 400 px drag turns ~180 deg. */
export const ORBIT_RAD_PER_PX = 0.008;
/** Animation length for a mode switch, shared with the iso pose animation. */
export const VIEW_ANIM_SECONDS = 0.45;

export function clampZoomFor(mode: ViewMode, zoom: number): number {
  if (mode !== '3d') return clampZoom(zoom);
  return Math.min(MAX_ZOOM_3D, Math.max(MIN_ZOOM, zoom));
}

/** `iso` or `2d`, from the pose alone (radius 0 = top-down). */
export function poseViewMode(pose: IsoPose): Exclude<ViewMode, '3d'> {
  return pose.radius < 1e-3 ? '2d' : 'iso';
}

export function clampElevation(elevation: number): number {
  return Math.min(MAX_ELEVATION, Math.max(MIN_ELEVATION, elevation));
}

export function clampOrbit(orbit: OrbitPose): OrbitPose {
  return { yaw: orbit.yaw, elevation: clampElevation(orbit.elevation) };
}

/**
 * The 3D view a switch from `pose` lands on. From iso: the same direction
 * (only the projection changes). From 2D: the same yaw tilted to the iso
 * elevation, so screen-up stays screen-up while the camera tips over.
 */
export function orbitFromPose(pose: IsoPose): OrbitPose {
  if (poseViewMode(pose) === '2d') return { yaw: pose.yaw, elevation: ISO_ELEVATION };
  return clampOrbit({ yaw: pose.yaw, elevation: Math.atan2(pose.height, pose.radius) });
}

/** Elevation the orthographic camera has for `pose` (2D: straight down). */
export function poseElevation(pose: IsoPose): number {
  return poseViewMode(pose) === '2d' ? Math.PI / 2 : Math.atan2(pose.height, pose.radius);
}

/** Nearest iso yaw (pi/4 + k pi/2) to `yaw`. Iso views only exist at those four angles. */
export function snapYawToIso(yaw: number): number {
  return Math.PI / 4 + Math.round((yaw - Math.PI / 4) / (Math.PI / 2)) * (Math.PI / 2);
}

/** Nearest 2D yaw (k pi/2; `toggleTopDown` adds pi/4 to an iso yaw). */
export function snapYawTo2d(yaw: number): number {
  return Math.round(yaw / (Math.PI / 2)) * (Math.PI / 2);
}

/** The orthographic pose leaving 3D lands on: the nearest iso / 2D yaw, the home radius and height. */
export function poseFromOrbit(orbit: OrbitPose, mode: Exclude<ViewMode, '3d'>, home: IsoPose): IsoPose {
  if (mode === '2d') return { yaw: snapYawTo2d(orbit.yaw), radius: 0, height: home.height };
  return { yaw: snapYawToIso(orbit.yaw), radius: home.radius, height: home.height };
}

export interface ViewState {
  mode: ViewMode;
  pose: IsoPose;
  orbit: OrbitPose;
}

/**
 * Every mode switch goes through here (IsoCanvas buttons, ProcessEditor bar
 * and shortcuts). The look-at target and zoom are not touched (the caller
 * clamps zoom with `clampZoomFor`), so the same point stays in view.
 * - iso <-> 2d: `toggleTopDown`, as before.
 * - -> 3d: the orbit starts from the current pose (`orbitFromPose`).
 * - 3d -> iso / 2d: the pose snaps to the nearest iso / 2D yaw of the orbit;
 *   a round trip iso -> 3d -> iso without orbiting returns the same pose.
 */
export function switchViewMode(view: ViewState, next: ViewMode, home: IsoPose): ViewState {
  if (next === view.mode) return view;
  if (next === '3d') return { mode: '3d', pose: view.pose, orbit: orbitFromPose(view.pose) };
  if (view.mode === '3d') return { mode: next, pose: poseFromOrbit(view.orbit, next, home), orbit: view.orbit };
  return { mode: next, pose: toggleTopDown(view.pose, home.radius), orbit: view.orbit };
}

/** What a view-mode switch changes; a field is present only when its value actually changes. */
export interface ViewTransition {
  mode: ViewMode;
  pose?: IsoPose;
  orbit?: OrbitPose;
  zoom?: number;
}

const samePose = (a: IsoPose, b: IsoPose) => a.yaw === b.yaw && a.radius === b.radius && a.height === b.height;
const sameOrbit = (a: OrbitPose, b: OrbitPose) => a.yaw === b.yaw && a.elevation === b.elevation;

/**
 * `switchViewMode` plus the zoom clamp, reduced to the changes. IsoCanvas
 * applies it both for its own buttons and for a controlled `viewMode` prop
 * change (review of holodeck#353: a prop change used to skip the orbit /
 * pose conversion and the zoom clamp). Value comparison keeps it idempotent:
 * a host that already converted (ProcessEditor) gets no callbacks back.
 */
export function viewTransition(view: ViewState, zoom: number, next: ViewMode, home: IsoPose): ViewTransition {
  const after = switchViewMode(view, next, home);
  const out: ViewTransition = { mode: after.mode };
  if (!samePose(after.pose, view.pose)) out.pose = after.pose;
  if (!sameOrbit(after.orbit, view.orbit)) out.orbit = after.orbit;
  const z = clampZoomFor(after.mode, zoom);
  if (z !== zoom) out.zoom = z;
  return out;
}

/** The effective mode: `3d` when asked for, else whatever the pose is. */
export function effectiveViewMode(requested: ViewMode | undefined, pose: IsoPose): ViewMode {
  return requested === '3d' ? '3d' : poseViewMode(pose);
}

/** Orbit by a pointer drag of (`dxPx`, `dyPx`) CSS px: drag right = scene turns right, drag down = look from higher up. */
export function orbitBy(orbit: OrbitPose, dxPx: number, dyPx: number): OrbitPose {
  return clampOrbit({ yaw: orbit.yaw + dxPx * ORBIT_RAD_PER_PX, elevation: orbit.elevation + dyPx * ORBIT_RAD_PER_PX });
}

/** 90-degree turn of the orbit (Q / E in 3D), keeping the elevation. */
export function rotateOrbit(orbit: OrbitPose, direction: 1 | -1): OrbitPose {
  return { ...orbit, yaw: orbit.yaw + direction * (Math.PI / 2) };
}

/**
 * "Reset view" in 3D: back to the direction 3D was entered from (`orbitFromPose`), with the yaw
 * moved by whole turns to the one nearest `current`. Q / E add up unwrapped yaw (four presses =
 * one revolution), and the reset animation interpolates unwrapped yaw, so without this a reset
 * after four Q presses would spin a full circle back to where it already looks (review of
 * holodeck#364).
 */
export function resetOrbit(current: OrbitPose, pose: IsoPose): OrbitPose {
  const home = orbitFromPose(pose);
  const turn = 2 * Math.PI;
  return { ...home, yaw: home.yaw + turn * Math.round((current.yaw - home.yaw) / turn) };
}

/** Unit vector from the target to the camera. */
export function orbitDirection(orbit: { yaw: number; elevation: number }): Vector3Tuple {
  const c = Math.cos(orbit.elevation);
  return [c * Math.cos(orbit.yaw), Math.sin(orbit.elevation), c * Math.sin(orbit.yaw)];
}

/**
 * The orbit as an (orthographic) `IsoPose` with the same view direction.
 * The ortho pan / fit maths (pan.ts, fit.ts) take a pose; at the target's
 * depth a perspective camera has the same screen axes and scale, so they
 * carry over to 3D (to first order away from the target).
 */
export function orbitAsPose(orbit: OrbitPose): IsoPose {
  return { yaw: orbit.yaw, radius: Math.cos(orbit.elevation), height: Math.sin(orbit.elevation) };
}

/** Camera distance that shows `zoom` px per world unit at the target in a `viewHeight` px tall view. */
export function orbitDistance(zoom: number, viewHeight: number, fovDeg = ORBIT_FOV_DEG): number {
  return viewHeight / (2 * zoom * Math.tan((fovDeg * DEG) / 2));
}

/** Inverse of `orbitDistance`. */
export function zoomForDistance(distance: number, viewHeight: number, fovDeg = ORBIT_FOV_DEG): number {
  return viewHeight / (2 * distance * Math.tan((fovDeg * DEG) / 2));
}

/** World camera position for `target`, `orbit` and `distance`. */
export function orbitCameraPosition(target: Vector3Tuple, orbit: { yaw: number; elevation: number }, distance: number): Vector3Tuple {
  const [dx, dy, dz] = orbitDirection(orbit);
  return [target[0] + dx * distance, target[1] + dy * distance, target[2] + dz * distance];
}

/**
 * Near / far planes for a perspective camera `distance` from the target. The
 * near plane grows with distance so the depth buffer keeps its precision
 * during the near-orthographic transition frames (distance ~ 800 units).
 */
export function perspectiveClip(distance: number): { near: number; far: number } {
  return { near: Math.max(0.05, distance / 400), far: distance + 2000 };
}

/**
 * Two-finger scroll / right-drag pan in 3D: moves the target on its own
 * horizontal plane. Sideways it is exact; up / down it changes the target's
 * depth, so it is exact to first order, which is what a drag needs (deltas
 * are flushed once per frame, a few px each).
 */
export function panOrbitTarget(target: Vector3Tuple, orbit: OrbitPose, zoom: number, dxPx: number, dyPx: number): Vector3Tuple {
  return panTarget(target, orbitAsPose(orbit), zoom, dxPx, dyPx);
}

/**
 * Dolly towards the screen point (`offsetX`, `offsetY` CSS px from the view
 * centre, +y down): the point of the target's horizontal plane under the
 * cursor stays under the cursor. Scaling the whole camera rig (camera and
 * target) about that point keeps every ray through it, which is exactly that.
 * When the cursor is above the horizon (no hit in front of the camera) or
 * the hit is very far away, it dollies towards the view centre instead.
 */
export function dollyAtScreenPoint(
  target: Vector3Tuple,
  orbit: OrbitPose,
  zoom: number,
  nextZoom: number,
  offsetX: number,
  offsetY: number,
  viewHeight: number,
): { zoom: number; target: Vector3Tuple } {
  const z = clampZoomFor('3d', nextZoom);
  if (z === zoom) return { zoom, target };
  const distance = orbitDistance(zoom, viewHeight);
  const toCamera = orbitDirection(orbit);
  const camera: Vector3Tuple = [target[0] + toCamera[0] * distance, target[1] + toCamera[1] * distance, target[2] + toCamera[2] * distance];
  // Screen axes; the same frame `lookAt` builds (see pan.ts cameraBasis).
  const f: Vector3Tuple = [-toCamera[0], -toCamera[1], -toCamera[2]];
  const rl = Math.hypot(f[2], f[0]);
  const r: Vector3Tuple = [-f[2] / rl, 0, f[0] / rl];
  const u: Vector3Tuple = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  // At the target depth one CSS px is 1 / zoom world units, so the ray through the
  // pixel is f + (r * ox - u * oy) / (zoom * distance).
  const k = 1 / (zoom * distance);
  const ray: Vector3Tuple = [f[0] + (r[0] * offsetX - u[0] * offsetY) * k, f[1] + (r[1] * offsetX - u[1] * offsetY) * k, f[2] + (r[2] * offsetX - u[2] * offsetY) * k];
  let pivot: Vector3Tuple = target;
  if (ray[1] < -1e-6) {
    const s = (target[1] - camera[1]) / ray[1];
    const len = s * Math.hypot(ray[0], ray[1], ray[2]);
    // Grazing rays hit the plane far behind the scene; a dolly there would fling the target.
    if (s > 0 && len < distance * 8) pivot = [camera[0] + ray[0] * s, target[1], camera[2] + ray[2] * s];
  }
  const scale = zoom / z; // distance is proportional to 1 / zoom
  return {
    zoom: z,
    target: [pivot[0] + (target[0] - pivot[0]) * scale, target[1], pivot[2] + (target[2] - pivot[2]) * scale],
  };
}

/** One frame of the perspective camera: direction and field of view. */
export interface PerspectiveFrame {
  yaw: number;
  elevation: number;
  fovDeg: number;
}

/** The perspective frame that looks like the orthographic `pose` (direction of the pose, near-flat fov). */
export function flatFrameForPose(pose: IsoPose): PerspectiveFrame {
  // Straight down loses the yaw in lookAt; stay a hair off vertical (cf. pan.ts MIN_CAMERA_RADIUS).
  return { yaw: pose.yaw, elevation: Math.min(poseElevation(pose), Math.PI / 2 - 1e-4), fovDeg: FLAT_FOV_DEG };
}

/** The steady 3D frame for `orbit`. */
export function orbitFrame(orbit: OrbitPose): PerspectiveFrame {
  return { yaw: orbit.yaw, elevation: orbit.elevation, fovDeg: ORBIT_FOV_DEG };
}

/**
 * Interpolates a mode-switch animation. Angles are linear (like `lerpPose`),
 * yaw the shortest way round, and at t = 1 the result is exactly `to`;
 * the fov moves linearly in log(tan(fov / 2)), i.e. in log camera distance,
 * so the perspective grows evenly instead of all at the end.
 */
export function lerpFrame(from: PerspectiveFrame, to: PerspectiveFrame, t: number, shortest = true): PerspectiveFrame {
  const u = Math.min(1, Math.max(0, t));
  // Shortest way round: a yaw read back from the camera is in (-pi, pi], a
  // pose yaw grows with every Q / E, so the raw difference can be whole turns.
  // `shortest = false` (an orbit turn, holodeck#355): both ends are orbit yaws
  // in the same unwrapped space, and Q Q Q pressed quickly means 270 degrees
  // one way, not 90 the other.
  const turn = 2 * Math.PI;
  const dyaw = shortest ? ((((to.yaw - from.yaw) % turn) + turn + Math.PI) % turn) - Math.PI : to.yaw - from.yaw;
  const fromYaw = to.yaw - dyaw;
  const a = Math.log(Math.tan((from.fovDeg * DEG) / 2));
  const b = Math.log(Math.tan((to.fovDeg * DEG) / 2));
  return {
    yaw: fromYaw + dyaw * u,
    elevation: from.elevation + (to.elevation - from.elevation) * u,
    fovDeg: (2 * Math.atan(Math.exp(a + (b - a) * u))) / DEG,
  };
}

/**
 * Direction of a camera offset (camera - target) as yaw / elevation. Used to
 * start a switch from wherever the camera is now, mid-animation included.
 */
export function frameFromOffset(offset: Vector3Tuple, fovDeg: number): PerspectiveFrame {
  const [x, y, z] = offset;
  const ground = Math.hypot(x, z);
  return { yaw: Math.atan2(z, x), elevation: Math.atan2(y, ground), fovDeg };
}

/** `prefers-reduced-motion: reduce`: mode switches and view rotations jump instead of animating. */
export function prefersReducedMotion(): boolean {
  try {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}


/** What a pointer press on the canvas turns into once it moves past the drag threshold. */
export type PressGesture = 'pan' | 'orbit' | null;

export interface PressInput {
  mode: ViewMode;
  /** `PointerEvent.button`: 0 left, 1 middle, 2 right. */
  button: number;
  shiftKey: boolean;
  /** Space held: any button pans, even over a part. */
  forcePan: boolean;
  /** A scene handler owns the press (`claimPointer`: object drag, placing, drawing, marquee). */
  claimed: boolean;
  /** The host follows target changes (`onTargetChange`). */
  canPan: boolean;
  /** The canvas follows orbit changes (always, unless a host controls `orbit` without `onOrbitChange`). */
  canOrbit: boolean;
}

/**
 * Pointer mapping, same in every host:
 * - right / middle drag, or any drag with Space held: pan;
 * - left drag on unclaimed canvas: pan in iso / 2D, orbit in 3D;
 * - Shift + left drag on unclaimed canvas in 3D: pan (map-style alternative to right drag);
 * - a press a scene handler claimed: nothing (the handler owns it).
 */
export function pressGesture({ mode, button, shiftKey, forcePan, claimed, canPan, canOrbit }: PressInput): PressGesture {
  if (button === 1 || button === 2 || forcePan) return canPan ? 'pan' : null;
  if (button !== 0 || claimed) return null;
  if (mode === '3d' && !shiftKey && canOrbit) return 'orbit';
  return canPan ? 'pan' : null;
}
