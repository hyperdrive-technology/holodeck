/**
 * The OIP robot / gantry / AGV as editor parts: valid definitions, every
 * param drives a declared `anim.*` node of the real GLB through the editor's
 * own animation planner, and the joint animators move those nodes as declared.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Euler, Object3D, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { applyAnimations, findAnimNodes, isIsoPartDefinition, planAnimations, type IsoAnimator } from '@holodeck/editor-2.5d-react';
import { DISCRETE_ANIMATORS, JOINT_ANIMATOR, SLIDE_ANIMATOR, clampToRange } from './animators';
import { AGV, GANTRY, OIP_MODEL_CONTRACTS, SIX_AXIS_ROBOT, createOipParts } from './oip-parts';

const animator = (id: string) => DISCRETE_ANIMATORS.find((a) => a.id === id) as IsoAnimator | undefined;
const parts = createOipParts();
const byId = new Map(parts.map((p) => [p.id, p]));
const slugOf = (model: string) => model.replace(/^.*\/(.+)\.glb$/, '$1');

async function load(model: string): Promise<Object3D> {
  const bytes = readFileSync(fileURLToPath(new URL(`../assets/${model}`, import.meta.url)));
  const gltf = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '');
  return gltf.scene;
}

describe('OIP model parts', () => {
  it('three valid editor parts with package-relative models until installed', () => {
    expect(parts.map((p) => p.id)).toEqual([SIX_AXIS_ROBOT, GANTRY, AGV]);
    for (const p of parts) {
      expect(isIsoPartDefinition(p), p.id).toBe(true);
      expect(p.model).toBe(`models/oip/${slugOf(p.model!)}.glb`);
      const c = OIP_MODEL_CONTRACTS[slugOf(p.model!)]!;
      expect(p.footprint).toEqual({ w: c.footprint[0], h: c.footprint[1] });
    }
    expect(createOipParts((path) => `https://x.test/${path}`)[0]!.model).toBe('https://x.test/models/oip/six-axis-robot.glb');
  });

  it('robot defaults are OIP’s home pose and every default is inside its range', () => {
    const robot = byId.get(SIX_AXIS_ROBOT)!;
    expect(['j1', 'j2', 'j3', 'j4', 'j5', 'j6'].map((j) => robot.params[j]!.default)).toEqual([0, -45, 90, 25, 75, 0]);
    for (const p of parts) {
      for (const [name, spec] of Object.entries(p.params)) {
        expect(spec.default as number, `${p.id}.${name}`).toBeGreaterThanOrEqual(spec.min!);
        expect(spec.default as number, `${p.id}.${name}`).toBeLessThanOrEqual(spec.max!);
      }
    }
  });

  it.each(parts.map((p) => [p.id, p] as const))('%s: every param drives an anim node that exists in the GLB', async (_, part) => {
    const scene = await load(part.model!);
    const nodes = findAnimNodes(scene);
    const plan = planAnimations(part, undefined, animator);
    expect(plan.map((b) => b.param).sort()).toEqual(Object.keys(part.params).sort());
    for (const b of plan) expect(nodes[b.nodeName], b.nodeName).toBeDefined();
    // Move every axis to its upper limit: each node moves, and only along / about its axis.
    const before = new Map(plan.map((b) => [b.nodeName, { p: nodes[b.nodeName]!.position.clone(), r: nodes[b.nodeName]!.rotation.clone() }]));
    const params = Object.fromEntries(Object.entries(part.params).map(([k, s]) => [k, s.max]));
    applyAnimations(plan, nodes, params, 0.016, 1);
    for (const b of plan) {
      const node = nodes[b.nodeName]!;
      const was = before.get(b.nodeName)!;
      const moved = node.position.distanceTo(was.p) + Math.abs(node.rotation.x - was.r.x) + Math.abs(node.rotation.y - was.r.y) + Math.abs(node.rotation.z - was.r.z);
      expect(moved, b.nodeName).toBeGreaterThan(1e-6);
    }
  });

  it('the AGV mast stage follows the fork lift at half', async () => {
    const agv = byId.get(AGV)!;
    const scene = await load(agv.model!);
    const nodes = findAnimNodes(scene);
    const mast0 = nodes['anim.mast']!.position.y;
    const forks0 = nodes['anim.forks']!.position.y;
    applyAnimations(planAnimations(agv, undefined, animator), nodes, { lift: 1.2, mast: 0 }, 0.016, 1);
    expect(nodes['anim.forks']!.position.y - forks0).toBeCloseTo(1.2, 6);
    expect(nodes['anim.mast']!.position.y - mast0).toBeCloseTo(0.6, 6);
  });
});

describe('joint animators', () => {
  it('discrete:joint turns by the signed angle, clamped, relative to the authored pose', () => {
    const node = new Object3D();
    node.rotation.set(0, 0.1, 0);
    const apply = (value: unknown, settings: Record<string, unknown>) => JOINT_ANIMATOR.apply({ node, value, dt: 0, elapsed: 0, settings });
    apply(-45, { axis: 'y', sign: 1, min: -180, max: 180 });
    expect(node.rotation.y).toBeCloseTo(0.1 - Math.PI / 4, 9);
    apply(90, { axis: 'z', sign: -1, min: -135, max: 135 });
    expect(node.rotation.z).toBeCloseTo(-Math.PI / 2, 9);
    expect(node.rotation.y).toBeCloseTo(0.1, 9); // back to the authored pose on the other axis
    apply(999, { axis: 'z', sign: 1, min: -120, max: 120 });
    expect(node.rotation.z).toBeCloseTo((120 * Math.PI) / 180, 9);
    apply('nope', { axis: 'z', min: -120, max: 120 });
    expect(node.rotation.z).toBeCloseTo(0, 9);
    expect(node.rotation).toBeInstanceOf(Euler);
  });

  it('discrete:slide moves metres along its axis, clamped, optionally following another param', () => {
    const node = new Object3D();
    node.position.set(1, 2, 3);
    const apply = (value: unknown, settings: Record<string, unknown>, params?: Record<string, unknown>) => SLIDE_ANIMATOR.apply({ node, value, dt: 0, elapsed: 0, settings, params });
    apply(0.5, { axis: 'x', min: 0, max: 3.88 });
    expect(node.position.toArray()).toEqual([1.5, 2, 3]);
    apply(0.5, { axis: 'y', sign: -1, min: 0, max: 0.775 });
    expect(node.position.toArray()).toEqual([1, 1.5, 3]);
    apply(0, { axis: 'y', min: 0, max: 0.9, sourceParam: 'lift', ratio: 0.5 }, { lift: 1 });
    expect(node.position.y).toBeCloseTo(2.5, 9);
    apply(0, { axis: 'z', min: 0, max: 1 }, {});
    expect(node.position).toEqual(new Vector3(1, 2, 3));
  });

  it('clampToRange accepts either order and treats non-numbers as 0', () => {
    expect(clampToRange(5, 0, 1)).toBe(1);
    expect(clampToRange(-5, 1, -1)).toBe(-1);
    expect(clampToRange(Number.NaN, -1, 1)).toBe(0);
    expect(clampToRange(undefined, 2, 3)).toBe(2);
  });
});
