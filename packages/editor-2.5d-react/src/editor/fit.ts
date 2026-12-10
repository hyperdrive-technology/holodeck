import type { Vector3Tuple } from 'three';
import { gridToWorld } from '../iso/grid';
import { cameraBasis, clampZoom } from '../iso/pan';
import type { IsoPose } from '../iso/pose';
import { clampZoomFor, orbitDirection, orbitDistance, ORBIT_FOV_DEG, zoomForDistance } from '../iso/view-mode';
import type { IsoPlacement, IsoSceneFile } from '../iso/scene';
import { partScale } from '../registry/part-scale';
import type { IsoPartDefinition } from '../registry/types';
import { isRunPlacement } from '../registry/geometry';

/** Same bounds the wheel / pinch / toolbar zoom clamps to (defined with the pan math). */
export { MAX_ZOOM, MIN_ZOOM } from '../iso/pan';

export interface WorldBox {
  min: Vector3Tuple;
  max: Vector3Tuple;
}

/** Tallest thing we assume for a placement with no explicit height (tank-like parts). */
const DEFAULT_PART_HEIGHT = 3.2;
/** Fixed rough heights for the flat / low built-ins. */
const FLAT_HEIGHT: Record<string, number> = { area: 0, label: 0.1, pipe: 0.3, elbow: 0.3, 'end-cap': 0.3, valve: 1 };

/** Rough vertical extent of one placement; only used to frame the camera, not to draw. */
function placementHeight(p: IsoPlacement, def: IsoPartDefinition | undefined): number {
  if (p.height !== undefined && p.object !== 'area') return p.height;
  // A part sized by a height param (resize handles): its height, up to the top handle.
  const param = def?.resize?.height;
  if (def && param) {
    const v = p.params?.[param] ?? def.params[param]?.default;
    if (typeof v === 'number' && Number.isFinite(v)) return Math.max(v, def.resize?.topY?.(p) ?? v + 0.4);
  }
  const flat = FLAT_HEIGHT[p.object];
  if (flat !== undefined) return flat;
  return (def?.defaults?.height ?? DEFAULT_PART_HEIGHT) * (def?.model ? partScale(def) : 1);
}

/**
 * World-space box around everything in the scene: placement cells (footprint,
 * rotated by 90 degree steps), both pipe ends, area pads and an approximate
 * height. Empty scene -> a unit box at the origin.
 */
export function sceneWorldBox(
  scene: Pick<IsoSceneFile, 'objects'>,
  getPart: (id: string) => IsoPartDefinition | undefined = () => undefined,
): WorldBox {
  const min: Vector3Tuple = [Infinity, 0, Infinity];
  const max: Vector3Tuple = [-Infinity, 0, -Infinity];
  const add = (gx: number, gy: number, halfW: number, halfH: number) => {
    const [wx, , wz] = gridToWorld(gx, gy);
    min[0] = Math.min(min[0], wx - halfW);
    max[0] = Math.max(max[0], wx + halfW);
    min[2] = Math.min(min[2], wz - halfH);
    max[2] = Math.max(max[2], wz + halfH);
  };
  for (const p of scene.objects) {
    const def = getPart(p.object);
    if (p.object === 'area') {
      add(p.x, p.y, (p.width ?? 1) / 2, (p.height ?? 1) / 2);
    } else {
      // Per-placement footprint (a tank sized by its radius / preset), as routing and the halo use (holodeck#238).
      const fp = def?.footprintOf?.(p) ?? def?.footprint;
      let w = fp?.w ?? 1;
      let h = fp?.h ?? 1;
      if (Math.abs(Math.sin(p.rotation ?? 0)) > 0.7) [w, h] = [h, w];
      add(p.x, p.y, w / 2, h / 2);
      if (isRunPlacement(p, def) && typeof p.toX === 'number' && typeof p.toY === 'number') {
        add(p.toX, p.toY, 0.15, 0.15);
      }
    }
    const extent = def?.extent?.(p);
    if (extent) {
      add(extent.minX, extent.minY, 0, 0);
      add(extent.maxX, extent.maxY, 0, 0);
    }
    max[1] = Math.max(max[1], placementHeight(p, def));
  }
  if (!Number.isFinite(min[0])) return { min: [0, 0, 0], max: [1, 1, 1] };
  max[1] = Math.max(max[1], 0.1);
  return { min, max };
}

export interface FitOptions {
  /** Fraction of each viewport dimension kept empty on every side. */
  margin?: number;
}

/**
 * Zoom and look-at that frame `box` in a `viewW` x `viewH` viewport for the
 * orthographic camera at `pose`. Ortho zoom is pixels per world unit, so the
 * zoom is the viewport size over the box's projected size on the camera's
 * right/up axes. The look-at is the box centre (a box projects symmetrically
 * about its centre). Zoom is clamped to MIN_ZOOM..MAX_ZOOM.
 */
export function fitView(
  box: WorldBox,
  pose: IsoPose,
  viewW: number,
  viewH: number,
  { margin = 0.06 }: FitOptions = {},
): { zoom: number; target: Vector3Tuple } {
  const center: Vector3Tuple = [
    (box.min[0] + box.max[0]) / 2,
    (box.min[1] + box.max[1]) / 2,
    (box.min[2] + box.max[2]) / 2,
  ];
  // Camera axes; shared with the pan math so fit and pan agree on screen-right / screen-up.
  const { right: r, up: u } = cameraBasis(pose);
  let maxR = 0;
  let maxU = 0;
  for (const x of [box.min[0], box.max[0]]) {
    for (const y of [box.min[1], box.max[1]]) {
      for (const z of [box.min[2], box.max[2]]) {
        const d: Vector3Tuple = [x - center[0], y - center[1], z - center[2]];
        maxR = Math.max(maxR, Math.abs(d[0] * r[0] + d[1] * r[1] + d[2] * r[2]));
        maxU = Math.max(maxU, Math.abs(d[0] * u[0] + d[1] * u[1] + d[2] * u[2]));
      }
    }
  }
  const usable = 1 - 2 * margin;
  const zoomX = maxR > 0 ? (viewW * usable) / (2 * maxR) : Infinity;
  const zoomY = maxU > 0 ? (viewH * usable) / (2 * maxU) : Infinity;
  const raw = Math.min(zoomX, zoomY);
  const zoom = Number.isFinite(raw) ? clampZoom(raw) : 20;
  return { zoom, target: center };
}

export interface PerspectiveFitOptions extends FitOptions {
  /** Vertical field of view (degrees) of the 3D camera. Default `ORBIT_FOV_DEG`. */
  fovDeg?: number;
}

/**
 * Zoom and look-at that frame `box` for the 3D (perspective) camera looking
 * from `orbit` (holodeck#356). Unlike `fitView` x a fudge factor, every one of
 * the box's eight corners is guaranteed inside the frustum with `margin` to
 * spare on each side.
 *
 * How: in the camera frame (right `r`, up `u`, `dir` = target -> camera) a
 * corner at offset `p` from the target sits at depth `d - p.dir` and at
 * `p.r`, `p.u` sideways. It is inside the (margin-shrunk) frustum when
 * `|p.r| <= tanH * depth` and `|p.u| <= tanV * depth`, i.e. when
 * `d >= |p.r| / tanH + p.dir` (same with `u`). The smallest `d` that holds for
 * all eight corners is the exact fit for that target.
 *
 * The target stays the box centre, as in `fitView`. It is also the orbit
 * pivot: centring the projected corners instead (it fills the frame a little
 * better, the near half of a flat plant comes out bigger) moved the pivot
 * towards the near edge, and a Q / E turn or an orbit drag then swung the plant
 * out of frame. Around the box centre a 180-degree turn frames the same.
 *
 * Zoom is `zoomForDistance(d)` clamped to the 3D range, so a scene too big
 * for `MIN_ZOOM` can still overflow (the same limit as the orthographic fit).
 */
export function fitPerspectiveView(
  box: WorldBox,
  orbit: { yaw: number; elevation: number },
  viewW: number,
  viewH: number,
  { margin = 0.06, fovDeg = ORBIT_FOV_DEG }: PerspectiveFitOptions = {},
): { zoom: number; target: Vector3Tuple; distance: number } {
  const dir = orbitDirection(orbit);
  // Camera basis as `lookAt` builds it with up = +Y: r = normalize(Y x dir), u = dir x r.
  const rl = Math.hypot(dir[2], dir[0]) || 1;
  const r: Vector3Tuple = [dir[2] / rl, 0, -dir[0] / rl];
  const u: Vector3Tuple = [dir[1] * r[2] - dir[2] * r[1], dir[2] * r[0] - dir[0] * r[2], dir[0] * r[1] - dir[1] * r[0]];
  const usable = 1 - 2 * margin;
  const tanV = Math.tan((fovDeg * Math.PI) / 360) * usable;
  const tanH = tanV * (viewW / Math.max(1, viewH));
  const target: Vector3Tuple = [
    (box.min[0] + box.max[0]) / 2,
    (box.min[1] + box.max[1]) / 2,
    (box.min[2] + box.max[2]) / 2,
  ];
  let distance = 0;
  for (const x of [box.min[0], box.max[0]]) {
    for (const y of [box.min[1], box.max[1]]) {
      for (const z of [box.min[2], box.max[2]]) {
        const o: Vector3Tuple = [x - target[0], y - target[1], z - target[2]];
        const along = o[0] * dir[0] + o[1] * dir[1] + o[2] * dir[2];
        const side = Math.abs(o[0] * r[0] + o[1] * r[1] + o[2] * r[2]);
        const up = Math.abs(o[0] * u[0] + o[1] * u[1] + o[2] * u[2]);
        distance = Math.max(distance, side / tanH + along, up / tanV + along);
      }
    }
  }
  if (!(distance > 0) || !Number.isFinite(distance)) return { zoom: 20, target, distance: orbitDistance(20, viewH, fovDeg) };
  const zoom = clampZoomFor('3d', zoomForDistance(distance, viewH, fovDeg));
  return { zoom, target, distance: orbitDistance(zoom, viewH, fovDeg) };
}
