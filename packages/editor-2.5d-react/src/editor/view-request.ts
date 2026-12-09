/**
 * A view a host asks for (holodeck#354): which mode (iso / 2D / 3D), the
 * camera's direction around the look-at point and, in 3D, its distance.
 * Used two ways by `ProcessEditor`:
 *
 * - the `homeView` prop: the direction fit, "reset view" and document
 *   switches treat as home (the studio's `/render` route, so MCP
 *   `scene_render` can look at a document from another side);
 * - `exportImage({ view })`: the export is drawn from that view, fitted,
 *   and the user's own view comes back afterwards (MCP
 *   `playground_screenshot`).
 *
 * Angles are radians in the editor's own convention (IsoPose / OrbitPose
 * `yaw`: 0 = camera on +X, pi/2 = on +Z; the home iso view is pi/4).
 * Agent-facing degrees relative to the home view live in the MCP server.
 * Pure (no React / three), unit-tested in view-request.test.ts.
 */
import { toggleTopDown, type IsoPose } from '../iso/pose';
import { clampElevation, isViewMode, MAX_ELEVATION, MIN_ELEVATION, orbitFromPose, type OrbitPose, type ViewMode } from '../iso/view-mode';

export interface EditorViewRequest {
  /** View mode. `homeView`: the mode is the `viewMode` prop's job, this is ignored. `exportImage`: default = the current mode. */
  mode?: ViewMode;
  /** Camera direction around the look-at point, radians (0 = camera on +X, pi/2 = on +Z; home iso = pi/4). Default: the home direction. */
  yaw?: number;
  /** 3D only: radians above the ground, clamped to [MIN_ELEVATION, MAX_ELEVATION]. Default: the iso elevation. */
  elevation?: number;
  /** 3D only: camera distance from the look-at point in world units. Default: fitted to the scene. */
  distance?: number;
}

/** Largest `distance` a request may ask for (world units); far past any plant, short of the camera's far plane. */
export const MAX_VIEW_DISTANCE = 2000;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Every problem with `raw` as an `EditorViewRequest` (empty = valid). `elevation` / `distance` need mode 3d when `requireMode3d`. */
export function viewRequestProblems(raw: unknown, { requireMode3d = false }: { requireMode3d?: boolean } = {}): string[] {
  if (raw === undefined) return [];
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return ['view: must be an object'];
  const r = raw as Record<string, unknown>;
  const problems: string[] = [];
  for (const key of Object.keys(r)) {
    if (!['mode', 'yaw', 'elevation', 'distance'].includes(key)) problems.push(`view.${key}: unknown field`);
  }
  if (r.mode !== undefined && !isViewMode(r.mode)) problems.push('view.mode: must be "iso", "2d" or "3d"');
  if (r.yaw !== undefined && !finite(r.yaw)) problems.push('view.yaw: must be a finite number (radians)');
  if (r.elevation !== undefined && (!finite(r.elevation) || r.elevation < MIN_ELEVATION - 1e-9 || r.elevation > MAX_ELEVATION + 1e-9)) {
    problems.push(`view.elevation: must be radians in [${MIN_ELEVATION.toFixed(4)}, ${MAX_ELEVATION.toFixed(4)}] (5 to 89 degrees)`);
  }
  if (r.distance !== undefined && (!finite(r.distance) || r.distance <= 0 || r.distance > MAX_VIEW_DISTANCE)) {
    problems.push(`view.distance: must be a number in (0, ${MAX_VIEW_DISTANCE}] world units`);
  }
  if (requireMode3d && r.mode !== '3d') {
    if (r.elevation !== undefined) problems.push('view.elevation: only for mode "3d" (iso and 2D have a fixed elevation)');
    if (r.distance !== undefined) problems.push('view.distance: only for mode "3d" (iso and 2D are orthographic: no camera distance)');
  }
  return problems;
}

/** The iso home pose with the request's yaw (2D derives from it through `toggleTopDown`, as Q/E and the 2D toggle do). */
export function requestHomePose(home: IsoPose, request: EditorViewRequest | undefined): IsoPose {
  return request?.yaw === undefined ? home : { ...home, yaw: request.yaw };
}

/** The home pose for `mode` (2D = top-down of the iso home, as ProcessEditor's fit does). */
export function requestPoseForMode(home: IsoPose, request: EditorViewRequest | undefined, mode: ViewMode): IsoPose {
  const pose = requestHomePose(home, request);
  return mode === '2d' ? toggleTopDown(pose, pose.radius) : pose;
}

/** The 3D home orbit: the request's yaw / elevation over the iso home direction. */
export function requestOrbit(home: IsoPose, request: EditorViewRequest | undefined): OrbitPose {
  const base = orbitFromPose(requestHomePose(home, request));
  return { yaw: base.yaw, elevation: request?.elevation === undefined ? base.elevation : clampElevation(request.elevation) };
}

/** Same request (field by field); `undefined` equals `undefined`. For effect keys. */
export function sameViewRequest(a: EditorViewRequest | undefined, b: EditorViewRequest | undefined): boolean {
  if (!a || !b) return a === b;
  return a.mode === b.mode && a.yaw === b.yaw && a.elevation === b.elevation && a.distance === b.distance;
}
