/**
 * View and camera params of `scene_render` / `playground_screenshot`
 * (holodeck#354), in agent-friendly units, and their conversion to the
 * editor's `EditorViewRequest` (editor-2.5d-react src/editor/view-request.ts).
 *
 * - `view`: `iso` | `2d` | `3d`.
 * - `azimuth`: degrees around the vertical axis RELATIVE TO THE HOME VIEW,
 *   counter-clockwise seen from above, the way the Q key turns the view:
 *   0 = the default iso direction, 90 = one Q turn, 180 = from behind,
 *   -90 = one E turn. Any real number; it wraps.
 * - `elevation`: degrees above the ground, 5..89. 3D only (iso is fixed at
 *   35.26 degrees, 2D looks straight down).
 * - `distance`: camera distance from the look-at point in world units. 3D
 *   only (iso / 2D are orthographic). Default: fitted to the scene.
 *
 * Elevation or distance without `view: "3d"` is refused (`invalid_view`)
 * rather than silently ignored.
 */
import type { EditorViewRequest, ViewMode } from '@holodeck/editor-2.5d-react';
import { z } from 'zod';
import { ToolError } from './errors';

/** Yaw of the home iso view (editor-2.5d-react pose.ts `initialIsoPose`: camera on the +X+Z diagonal). */
export const HOME_VIEW_YAW = Math.PI / 4;
const DEG = Math.PI / 180;

/** Zod fields shared by both tools. */
export const viewInputShape = {
  view: z.enum(['iso', '2d', '3d']).optional().describe('View mode: iso (default for scene_render), 2d (top-down) or 3d (perspective). playground_screenshot default: the tab\'s current view'),
  azimuth: z
    .number()
    .min(-3600)
    .max(3600)
    .optional()
    .describe('Degrees the camera turns around the vertical axis from the home view, like pressing Q: 0 = home, 90 = one Q turn, 180 = from behind, -90 = one E turn'),
  elevation: z.number().min(5).max(89).optional().describe('3D only: camera degrees above the ground (5..89; default 35.26, the iso angle)'),
  distance: z.number().positive().max(2000).optional().describe('3D only: camera distance from the look-at point in world units (default: fitted to the scene)'),
};

export interface ViewArgs {
  view?: ViewMode;
  azimuth?: number;
  elevation?: number;
  distance?: number;
}

/** The editor request for `args`, or undefined when no view param was given. Throws `invalid_view`. */
export function viewRequestFromArgs(args: ViewArgs): EditorViewRequest | undefined {
  const { view, azimuth, elevation, distance } = args;
  if (view === undefined && azimuth === undefined && elevation === undefined && distance === undefined) return undefined;
  const problems: string[] = [];
  if (view !== '3d') {
    if (elevation !== undefined) problems.push('elevation: only with view "3d" (iso is fixed at 35.26 degrees, 2d looks straight down)');
    if (distance !== undefined) problems.push('distance: only with view "3d" (iso and 2d are orthographic: no camera distance)');
  }
  if (problems.length) throw new ToolError('invalid view params', [...problems, 'pass view: "3d" to set elevation or distance'], 'invalid_view');
  const request: EditorViewRequest = {};
  if (view !== undefined) request.mode = view;
  if (azimuth !== undefined) request.yaw = HOME_VIEW_YAW + azimuth * DEG;
  if (elevation !== undefined) request.elevation = elevation * DEG;
  if (distance !== undefined) request.distance = distance;
  return request;
}

/** The view params as echoed in a tool result (only the ones given). */
export function viewMeta(args: ViewArgs): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of ['view', 'azimuth', 'elevation', 'distance'] as const) if (args[key] !== undefined) out[key] = args[key];
  return out;
}
