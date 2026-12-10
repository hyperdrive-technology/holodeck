import { describe, expect, it } from 'vitest';
import { initialIsoPose } from '../iso/pose';
import type { IsoPlacement } from '../iso/scene';
import type { IsoPartDefinition } from '../registry/types';
import { PerspectiveCamera, Vector3, type Vector3Tuple } from 'three';
import { MAX_ZOOM_3D, orbitCameraPosition, orbitDistance, orbitFromPose, ORBIT_FOV_DEG, perspectiveClip, type OrbitPose } from '../iso/view-mode';
import { fitPerspectiveView, fitView, MIN_ZOOM, sceneWorldBox, type WorldBox } from './fit';

const home = initialIsoPose(18);
const at = (id: string, object: string, x: number, y: number, extra: Partial<IsoPlacement> = {}): IsoPlacement => ({
  id, object, x, y, ...extra,
});
const part = (footprint: { w: number; h: number }, extra: Partial<IsoPartDefinition> = {}) =>
  ({ id: 'p', label: 'p', footprint, params: {}, component: () => null, ...extra }) as IsoPartDefinition;

describe('sceneWorldBox', () => {
  it('is a unit box for an empty scene', () => {
    expect(sceneWorldBox({ objects: [] })).toEqual({ min: [0, 0, 0], max: [1, 1, 1] });
  });

  it('covers footprints, pipe ends and area pads', () => {
    const parts: Record<string, IsoPartDefinition> = { tank: part({ w: 2, h: 2 }) };
    const box = sceneWorldBox(
      { objects: [at('t', 'tank', 2, 2), at('p', 'pipe', 4, 2, { toX: 8, toY: 2 }), at('a', 'area', 5, 2, { width: 12, height: 4 })] },
      (id) => parts[id],
    );
    // area spans grid x -1..11 -> world +0.5; tank/pipe lie inside it.
    expect(box.min[0]).toBeCloseTo(-0.5);
    expect(box.max[0]).toBeCloseTo(11.5);
    expect(box.min[2]).toBeCloseTo(0.5);
    expect(box.max[2]).toBeCloseTo(4.5);
  });

  it('swaps the footprint for a quarter-turn rotation', () => {
    const box = sceneWorldBox({ objects: [at('t', 'tank', 0, 0, { rotation: Math.PI / 2 })] }, () => part({ w: 4, h: 2 }));
    expect(box.max[0] - box.min[0]).toBeCloseTo(2);
    expect(box.max[2] - box.min[2]).toBeCloseTo(4);
  });

  it('frames installed vessels by their footprint and only uses endpoints for runs', () => {
    const vessel = at('v', 'custom', 0, 0);
    const endpoints = { toX: 100, toY: 0 };
    const def = part({ w: 2, h: 2 });
    expect(sceneWorldBox({ objects: [{ ...vessel, ...endpoints }] }, () => def))
      .toEqual(sceneWorldBox({ objects: [vessel] }, () => def));
    for (const getPart of [() => ({ ...def, draw: 'run' as const }), () => undefined]) {
      expect(sceneWorldBox({ objects: [{ ...vessel, ...endpoints }] }, getPart).max[0]).toBeCloseTo(100.65);
    }
  });

  it('uses the explicit height, and scale for GLB parts', () => {
    expect(sceneWorldBox({ objects: [at('t', 'tank', 0, 0, { height: 5 })] }).max[1]).toBe(5);
    const glb = part({ w: 1, h: 1 }, { model: 'x.glb', scale: 1.5, defaults: { height: 2 } });
    expect(sceneWorldBox({ objects: [at('g', 'glb', 0, 0)] }, () => glb).max[1]).toBeCloseTo(3);
  });
});

describe('fitView', () => {
  const box = { min: [0, 0, 0] as [number, number, number], max: [10, 3, 4] as [number, number, number] };

  it('targets the box centre', () => {
    expect(fitView(box, home, 1000, 800).target).toEqual([5, 1.5, 2]);
  });

  it('zooms in for a smaller box and out for a bigger one', () => {
    const small = fitView({ min: [0, 0, 0], max: [4, 2, 4] }, home, 1000, 800).zoom;
    const big = fitView({ min: [0, 0, 0], max: [20, 2, 20] }, home, 1000, 800).zoom;
    expect(small).toBeGreaterThan(big);
  });

  it('scales zoom with the viewport and keeps the margin', () => {
    const box = { min: [0, 0, 0] as [number, number, number], max: [40, 3, 20] as [number, number, number] };
    const a = fitView(box, home, 1000, 1000, { margin: 0 }).zoom;
    const b = fitView(box, home, 2000, 2000, { margin: 0 }).zoom;
    expect(b / a).toBeCloseTo(2, 5);
    expect(fitView(box, home, 1000, 1000, { margin: 0.1 }).zoom).toBeCloseTo(a * 0.8, 5);
  });

  it('puts the projected extents inside the viewport', () => {
    // A flat 10x10 floor square under the iso camera projects to width 10*sqrt(2), height 10*sqrt(2)*sin(35.26 deg).
    const sq = fitView({ min: [0, 0, 0], max: [10, 0, 10] }, home, 1000, 1000, { margin: 0 });
    expect(sq.zoom).toBeCloseTo(1000 / (10 * Math.SQRT2), 4);
  });

  it('clamps to the wheel range and survives degenerate input', () => {
    expect(fitView({ min: [0, 0, 0], max: [0.1, 0, 0.1] }, home, 1000, 800).zoom).toBe(80);
    expect(fitView({ min: [0, 0, 0], max: [1000, 0, 1000] }, home, 1000, 800).zoom).toBe(8);
    expect(fitView({ min: [1, 1, 1], max: [1, 1, 1] }, home, 1000, 800).zoom).toBe(20);
  });

  it('works top-down', () => {
    const top = { ...home, radius: 0 };
    expect(Number.isFinite(fitView(box, top, 1000, 800).zoom)).toBe(true);
  });
});

/** holodeck#238: fit-to-scene must frame a tank at the size its radius draws it (footprintOf). */
describe('sceneWorldBox follows footprintOf', () => {
  it('a radius-3 tank (6x6) widens the box beyond the static 2x2 footprint', async () => {
    const { createIsoRegistryWithBuiltins } = await import('../registry/default');
    const reg = createIsoRegistryWithBuiltins();
    const getPart = (id: string) => reg.get<import('../registry/types').IsoPartDefinition>('holodeck.iso.part', id);
    const box = (params: Record<string, unknown>) =>
      sceneWorldBox({ objects: [{ id: 't', object: 'tank', x: 0, y: 0, params }] }, getPart);
    const small = box({});
    const big = box({ radius: 3 });
    expect(big.max[0] - big.min[0]).toBeCloseTo(6);
    expect(big.max[2] - big.min[2]).toBeCloseTo(6);
    expect(small.max[0] - small.min[0]).toBeCloseTo(2);
  });
});

describe('sceneWorldBox: parts sized by a height param', () => {
  it('frames the param height and the top resize handle, not the default part height', () => {
    const column = part({ w: 2, h: 2 }, {
      params: { h: { type: 'number', label: 'Height', default: 3, min: 0.5, max: 40, step: 0.01 } },
      resize: { height: 'h' },
    });
    expect(sceneWorldBox({ objects: [at('c', 'column', 0, 0, { params: { h: 12 } })] }, () => column).max[1]).toBeCloseTo(12.4);
    expect(sceneWorldBox({ objects: [at('c', 'column', 0, 0)] }, () => column).max[1]).toBeCloseTo(3.4);
    const custom = { ...column, resize: { height: 'h', topY: () => 20 } };
    expect(sceneWorldBox({ objects: [at('c', 'column', 0, 0, { params: { h: 12 } })] }, () => custom).max[1]).toBe(20);
  });
});

describe('fitPerspectiveView (3D fit, holodeck#356)', () => {
  /** NDC of every box corner for the camera the 3D rig builds from the fit (same maths as OrbitRig.place). */
  function cornersNdc(box: WorldBox, orbit: OrbitPose, w: number, h: number, fit: { zoom: number; target: Vector3Tuple }) {
    const distance = orbitDistance(fit.zoom, h);
    const cam = new PerspectiveCamera(ORBIT_FOV_DEG, w / h, perspectiveClip(distance).near, perspectiveClip(distance).far);
    cam.position.set(...orbitCameraPosition(fit.target, orbit, distance));
    cam.lookAt(...fit.target);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    const out: Vector3[] = [];
    for (const x of [box.min[0], box.max[0]]) {
      for (const y of [box.min[1], box.max[1]]) {
        for (const z of [box.min[2], box.max[2]]) out.push(new Vector3(x, y, z).project(cam));
      }
    }
    return out;
  }
  const extent = (ndc: Vector3[]) => ({
    minX: Math.min(...ndc.map((p) => p.x)),
    maxX: Math.max(...ndc.map((p) => p.x)),
    minY: Math.min(...ndc.map((p) => p.y)),
    maxY: Math.max(...ndc.map((p) => p.y)),
  });
  const homeOrbit = orbitFromPose(home);

  it('the review case: a large flat scene in 1200 x 600 keeps every corner inside the margin (the 0.8 factor put one at y = -1.099)', () => {
    const box: WorldBox = { min: [-10, 0, -10], max: [10, 0.1, 10] };
    const fit = fitPerspectiveView(box, homeOrbit, 1200, 600);
    const e = extent(cornersNdc(box, homeOrbit, 1200, 600, fit));
    // Inside the frustum, with the 6% margin (NDC 0.88) on every side.
    expect(e.minX).toBeGreaterThanOrEqual(-0.88 - 1e-6);
    expect(e.maxX).toBeLessThanOrEqual(0.88 + 1e-6);
    expect(e.minY).toBeGreaterThanOrEqual(-0.88 - 1e-6);
    expect(e.maxY).toBeLessThanOrEqual(0.88 + 1e-6);
    // Tight: one axis touches the margin (it is a fit, not just "far enough").
    expect(Math.max(-e.minX, e.maxX, -e.minY, e.maxY)).toBeCloseTo(0.88, 3);
    // The target (and orbit pivot) is the box centre, so turning the view keeps the plant around it.
    expect(fit.target).toEqual([0, 0.05, 0]);
    // A 180-degree turn frames the same (the box is symmetric about its centre).
    const behind = { ...homeOrbit, yaw: homeOrbit.yaw + Math.PI };
    const b = extent(cornersNdc(box, behind, 1200, 600, fit));
    expect(b.minY).toBeCloseTo(e.minY, 6);
    expect(b.maxY).toBeCloseTo(e.maxY, 6);
  });

  it.each([
    ['tall narrow view', 400, 900, { min: [-3, 0, -3], max: [3, 6, 3] }],
    ['wide view, long row', 1600, 500, { min: [-20, 0, -2], max: [20, 3.2, 2] }],
    ['deep scene from a low orbit', 1000, 700, { min: [-4, 0, -40], max: [4, 2, 40] }],
  ] as const)('%s: every corner inside the frustum', (_name, w, h, b) => {
    const box: WorldBox = { min: [...b.min], max: [...b.max] };
    for (const orbit of [homeOrbit, { yaw: 2.1, elevation: 0.2 }, { yaw: -0.4, elevation: 1.4 }]) {
      const fit = fitPerspectiveView(box, orbit, w, h);
      expect(fit.zoom).toBeGreaterThan(MIN_ZOOM); // not clamped: the guarantee only holds inside the zoom range
      const e = extent(cornersNdc(box, orbit, w, h, fit));
      for (const v of [e.minX, e.minY]) expect(v).toBeGreaterThanOrEqual(-0.88 - 1e-6);
      for (const v of [e.maxX, e.maxY]) expect(v).toBeLessThanOrEqual(0.88 + 1e-6);
    }
  });

  it('a tiny scene clamps to the 3D zoom range instead of filling the view with one valve', () => {
    const fit = fitPerspectiveView({ min: [0, 0, 0], max: [0.1, 0.1, 0.1] }, homeOrbit, 800, 600);
    expect(fit.zoom).toBe(MAX_ZOOM_3D);
  });

  it('the old fit (ortho fit x 0.8) clipped this scene, so the case above is a real regression test', () => {
    const box: WorldBox = { min: [-10, 0, -10], max: [10, 0.1, 10] };
    const old = fitView(box, home, 1200, 600).zoom * 0.8;
    const e = extent(cornersNdc(box, homeOrbit, 1200, 600, { zoom: old, target: [0, 0.05, 0] }));
    expect(e.minY).toBeLessThan(-1); // the bug: the near corner fell off the bottom
  });
});
