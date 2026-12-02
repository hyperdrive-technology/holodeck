/**
 * Contract for the imported Open Industry Project models (assets/models/oip/*.glb, written by
 * scripts/import-oip-models.mjs together with src/oip-models.json): self-contained, untextured,
 * uncompressed glTF with only the hd.white / hd.shaded / hd.accent finishes, inside the byte and
 * triangle budgets, floor-standing at the origin, the declared footprint / size / height, and the
 * declared `anim.*` pivots placed where the JSON says, each driving the right part of the model.
 * three only: no editor import (the parent package wires the animators).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Box3, Mesh, Object3D, Vector3 } from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { beforeAll, describe, expect, it } from 'vitest';
import OIP_MODELS from './oip-models.json';

type Axis = 'x' | 'y' | 'z';
type AnimEntry = {
  kind: 'turn' | 'travel' | 'spin';
  axis: Axis;
  label: string;
  unit: string;
  min: number;
  max: number;
  default: number;
  at: [number, number, number];
  settings: Record<string, number | string>;
  valueOffset?: number;
};
type ModelContract = {
  label: string;
  source: string;
  footprint: [number, number];
  size: [number, number];
  height: number;
  anim: Record<string, AnimEntry>;
};

const MODELS = OIP_MODELS as unknown as Record<string, ModelContract>;
const dir = fileURLToPath(new URL('../assets/models/oip/', import.meta.url));
/** Brief budget (docs/DISCRETE_SIM.md section 5): 400 KB and 20 000 triangles per GLB. */
const MAX_BYTES = 400 * 1024;
const MAX_TRIANGLES = 20_000;
const FINISHES = ['hd.white', 'hd.shaded', 'hd.accent'];
const TOL = 0.05; // 5 cm
const authoredName = (node: Object3D) => (node.userData.name as string | undefined) ?? node.name;
/** The built-in animators' value -> 0..1 mapping (editor-2.5d-react src/anim/animators.ts fractionOf). */
const fraction = (value: number, scale: number) => Math.min(1, Math.max(0, value / (scale > 0 ? scale : 1)));

type Json = {
  asset: { version: string };
  buffers: Array<{ uri?: string }>;
  images?: unknown[];
  textures?: unknown[];
  samplers?: unknown[];
  extensionsUsed?: string[];
  extensionsRequired?: string[];
  materials: Array<{ name: string; doubleSided?: boolean }>;
  meshes: Array<{ primitives: Array<{ indices?: number; attributes: Record<string, number>; material?: number }> }>;
  nodes: Array<{ name?: string; mesh?: number }>;
  accessors: Array<{ count: number }>;
};

function parseGlb(bytes: Buffer): Json {
  expect(bytes.readUInt32LE(0)).toBe(0x46546c67); // 'glTF'
  expect(bytes.readUInt32LE(4)).toBe(2);
  expect(bytes.readUInt32LE(8)).toBe(bytes.length);
  expect(bytes.readUInt32LE(16)).toBe(0x4e4f534a); // 'JSON'
  return JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString()) as Json;
}

const load = async (slug: string): Promise<GLTF> => {
  const bytes = readFileSync(join(dir, `${slug}.glb`));
  const gltf = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '');
  gltf.scene.updateMatrixWorld(true);
  return gltf;
};
const animNodes = (root: Object3D) => {
  const found: Record<string, Object3D> = {};
  root.traverse((node) => { if (authoredName(node).startsWith('anim.')) found[authoredName(node)] = node; });
  return found;
};
const named = (root: Object3D, name: string) => {
  let hit: Object3D | undefined;
  root.traverse((node) => { if (authoredName(node) === name) hit = node; });
  if (!hit) throw new Error(`no node ${name}`);
  return hit;
};
const centre = (node: Object3D) => new Box3().setFromObject(node, true).getCenter(new Vector3());

describe('catalogue guard', () => {
  it('every GLB in assets/models/oip has exactly one contract, and vice versa', () => {
    const onDisk = readdirSync(dir).filter((n: string) => n.endsWith(".glb")).map((n: string) => n.slice(0, -4)).sort();
    expect(Object.keys(MODELS).sort()).toEqual(onDisk);
    expect(onDisk).toEqual(['agv', 'gantry', 'six-axis-robot']);
  });
});

describe.each(Object.entries(MODELS))('%s GLB', (slug, contract) => {
  let bytes: Buffer;
  let json: Json;
  let gltf: GLTF;
  let bounds: Box3;

  beforeAll(async () => {
    bytes = readFileSync(join(dir, `${slug}.glb`));
    json = parseGlb(bytes);
    gltf = await load(slug);
    bounds = new Box3().setFromObject(gltf.scene, true);
  });

  it('is self-contained, untextured and uncompressed', () => {
    expect(json.asset.version).toBe('2.0');
    expect(json.buffers).toHaveLength(1);
    expect(json.buffers[0]!.uri).toBeUndefined();
    expect(json.images ?? []).toEqual([]);
    expect(json.textures ?? []).toEqual([]);
    expect(json.samplers ?? []).toEqual([]);
    // No KHR_draco_mesh_compression / EXT_meshopt_compression / KHR_mesh_quantization (or anything else).
    expect(json.extensionsUsed ?? []).toEqual([]);
    expect(json.extensionsRequired ?? []).toEqual([]);
    expect(gltf.animations).toEqual([]);
    expect(gltf.cameras).toEqual([]);
    let meshes = 0;
    gltf.scene.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      meshes += 1;
      expect(Object.keys(node.geometry.attributes).sort(), authoredName(node)).toEqual(['normal', 'position']);
      for (const value of node.geometry.attributes.position!.array) expect(Number.isFinite(value)).toBe(true);
    });
    expect(meshes).toBeGreaterThan(3);
  });

  it(`stays inside the budget: <= ${MAX_BYTES} bytes and <= ${MAX_TRIANGLES} triangles drawn`, () => {
    expect(bytes.length).toBeLessThanOrEqual(MAX_BYTES);
    const perMesh = json.meshes.map((m) => m.primitives.reduce((n, p) => n + json.accessors[p.indices ?? p.attributes.POSITION!]!.count / 3, 0));
    const drawn = json.nodes.reduce((sum, node) => sum + (node.mesh === undefined ? 0 : perMesh[node.mesh]!), 0);
    expect(drawn).toBeGreaterThan(1000);
    expect(drawn).toBeLessThanOrEqual(MAX_TRIANGLES);
  });

  it('uses only the single-sided hd.white / hd.shaded / hd.accent finishes', () => {
    expect(json.materials.map((m) => m.name).sort()).toEqual([...FINISHES].sort());
    for (const material of json.materials) expect(material.doubleSided ?? false, material.name).toBe(false);
    for (const mesh of json.meshes) for (const prim of mesh.primitives) expect(prim.material).toBeDefined();
  });

  it('stands on the floor at the origin and matches its declared footprint, size and height', () => {
    expect(bounds.min.y).toBeCloseTo(0, 3);
    const [sx, sz] = contract.size;
    expect(Math.abs(bounds.max.x - bounds.min.x - sx)).toBeLessThan(TOL);
    expect(Math.abs(bounds.max.z - bounds.min.z - sz)).toBeLessThan(TOL);
    expect(Math.abs(bounds.max.y - bounds.min.y - contract.height)).toBeLessThan(TOL);
    // Centred on the footprint, which is the size rounded up to whole cells (1 cell = 1 m).
    expect(Math.abs(bounds.min.x + bounds.max.x)).toBeLessThan(TOL);
    expect(Math.abs(bounds.min.z + bounds.max.z)).toBeLessThan(TOL);
    expect(contract.footprint).toEqual([Math.ceil(sx), Math.ceil(sz)]);
    expect(bounds.max.x).toBeLessThanOrEqual(contract.footprint[0] / 2 + 1e-4);
    expect(bounds.max.z).toBeLessThanOrEqual(contract.footprint[1] / 2 + 1e-4);
  });

  it('has exactly the declared anim.* pivots: unrotated empties with meshes beneath, where the JSON says', () => {
    const found = animNodes(gltf.scene);
    expect(Object.keys(found).sort()).toEqual(Object.keys(contract.anim).sort());
    for (const [name, entry] of Object.entries(contract.anim)) {
      const node = found[name]!;
      expect(node, name).not.toBeInstanceOf(Mesh);
      // The animators add to rotation[axis] / position[axis]: the node must carry no rotation or scale of its own.
      expect(node.quaternion.angleTo(new Object3D().quaternion), name).toBeLessThan(1e-6);
      expect(node.scale.toArray(), name).toEqual([1, 1, 1]);
      expect(node.getWorldPosition(new Vector3()).distanceTo(new Vector3(...entry.at)), name).toBeLessThan(1e-3);
      let moving = 0;
      node.traverse((child) => { if (child instanceof Mesh) moving += 1; });
      expect(moving, name).toBeGreaterThan(0);
      // Every ancestor is unrotated too, so `axis` is a part-frame axis.
      for (let p = node.parent; p && p !== gltf.scene; p = p.parent) expect(p.quaternion.angleTo(new Object3D().quaternion), `${name} parent ${p.name}`).toBeLessThan(1e-6);
    }
  });

  it('declares animator settings that reproduce the semantic range', () => {
    for (const [name, entry] of Object.entries(contract.anim)) {
      expect(['x', 'y', 'z'], name).toContain(entry.axis);
      expect(entry.settings.axis, name).toBe(entry.axis);
      expect(entry.min, name).toBeLessThan(entry.max);
      expect(entry.default, name).toBeGreaterThanOrEqual(entry.min);
      expect(entry.default, name).toBeLessThanOrEqual(entry.max);
      if (entry.kind === 'turn') {
        // turn: deg = fromDeg + (toDeg - fromDeg) * fraction(value + valueOffset, scale), with value in [min, max].
        const { fromDeg, toDeg, scale } = entry.settings as { fromDeg: number; toDeg: number; scale: number };
        const deg = (v: number) => fromDeg + (toDeg - fromDeg) * fraction(v + entry.valueOffset!, scale);
        const sign = Math.sign(toDeg - fromDeg);
        for (const v of [entry.min, 0, entry.max, entry.default]) expect(deg(v), `${name} at ${v}`).toBeCloseTo(sign * v, 9);
      } else if (entry.kind === 'travel') {
        // travel: offset = distance * fraction(value, scale) from the authored pose, which is value 0.
        expect(entry.min, name).toBe(0);
        const { distance, scale } = entry.settings as { distance: number; scale: number };
        expect(Math.abs(distance * fraction(entry.max, scale)), name).toBeCloseTo(entry.max, 9);
        expect(distance * fraction(0, scale), name).toBeCloseTo(0, 12);
      } else {
        expect(entry.kind, name).toBe('spin');
        expect(Math.abs(entry.settings.rpmScale as number), name).toBe(1);
      }
    }
  });
});

describe('poses (the anim nodes move the right parts, the right way)', () => {
  const pose = (nodes: Record<string, Object3D>, contract: ModelContract, values: Record<string, number>) => {
    for (const [name, value] of Object.entries(values)) {
      const entry = contract.anim[name]!;
      const node = nodes[name]!;
      if (entry.kind === 'turn') {
        const { fromDeg, toDeg, scale } = entry.settings as { fromDeg: number; toDeg: number; scale: number };
        node.rotation[entry.axis] = ((fromDeg + (toDeg - fromDeg) * fraction(value + entry.valueOffset!, scale)) * Math.PI) / 180;
      } else if (entry.kind === 'travel') {
        const { distance, scale } = entry.settings as { distance: number; scale: number };
        node.position[entry.axis] += distance * fraction(value, scale);
      }
    }
  };

  it('six-axis robot: zero pose stands upright; the home pose reaches toward +X; J1 swings the reach about Y', async () => {
    const contract = MODELS['six-axis-robot']!;
    const gltf = await load('six-axis-robot');
    const nodes = animNodes(gltf.scene);
    const j1 = nodes['anim.j1']!.getWorldPosition(new Vector3());
    const tool = () => { gltf.scene.updateMatrixWorld(true); return centre(named(gltf.scene, 'toolSuction')); };
    const up = tool();
    expect(up.y).toBeGreaterThan(3); // the flange tops the 3.3 m column at joint zero (OIP's rest pose)
    // Turning J2 moves everything outboard of it: re-parenting kept the chain intact.
    const home = Object.fromEntries(Object.entries(contract.anim).map(([n, e]) => [n, e.default]));
    pose(nodes, contract, home);
    const reach = tool();
    expect(reach.y).toBeLessThan(up.y - 0.5);
    expect(reach.x - j1.x).toBeGreaterThan(0.5);
    expect(Math.abs(reach.z - j1.z)).toBeLessThan(0.2);
    pose(nodes, contract, { 'anim.j1': 90 });
    const swung = tool();
    expect(Math.abs(swung.x - j1.x)).toBeLessThan(0.2);
    expect(Math.hypot(swung.x - j1.x, swung.z - j1.z)).toBeCloseTo(Math.hypot(reach.x - j1.x, reach.z - j1.z), 3);
  });

  it('gantry: authored at the -X / -Z home corner, raised; full travel crosses the frame and lowers the tool', async () => {
    const contract = MODELS.gantry!;
    const gltf = await load('gantry');
    const nodes = animNodes(gltf.scene);
    const tool = () => { gltf.scene.updateMatrixWorld(true); return centre(named(gltf.scene, 'tool')); };
    const home = tool();
    expect(home.x).toBeLessThan(-1.5);
    expect(home.z).toBeLessThan(-0.7);
    pose(nodes, contract, { 'anim.x': contract.anim['anim.x']!.max, 'anim.y': contract.anim['anim.y']!.max, 'anim.z': contract.anim['anim.z']!.max });
    const far = tool();
    expect(far.x - home.x).toBeCloseTo(contract.anim['anim.x']!.max, 6);
    expect(far.z - home.z).toBeCloseTo(contract.anim['anim.y']!.max, 6);
    expect(home.y - far.y).toBeCloseTo(contract.anim['anim.z']!.max, 6);
    expect(far.y).toBeGreaterThan(0); // fully lowered, the head stays above the floor
  });

  it('agv: forks point to +X and rise with anim.forks; the wheels sit on the floor on axles along Z', async () => {
    const contract = MODELS.agv!;
    const gltf = await load('agv');
    const nodes = animNodes(gltf.scene);
    const blade = () => { gltf.scene.updateMatrixWorld(true); return new Box3().setFromObject(named(gltf.scene, 'bladeL'), true); };
    const body = new Box3().setFromObject(named(gltf.scene, 'body'), true);
    const down = blade();
    expect(down.max.x).toBeGreaterThan(body.max.x + 0.5);
    expect(down.min.y).toBeCloseTo(0, 2);
    pose(nodes, contract, { 'anim.forks': contract.anim['anim.forks']!.max });
    expect(blade().min.y - down.min.y).toBeCloseTo(contract.anim['anim.forks']!.max, 6);
    for (const wheel of ['wheel_lf', 'wheel_lr', 'wheel_rf', 'wheel_rr']) {
      const entry = contract.anim[`anim.${wheel}`]!;
      expect(entry.axis, wheel).toBe('z');
      const box = new Box3().setFromObject(nodes[`anim.${wheel}`]!, true);
      expect(box.min.y, wheel).toBeCloseTo(0, 2);
      expect(box.getCenter(new Vector3()).y, wheel).toBeCloseTo(entry.at[1], 2);
    }
  });
});
