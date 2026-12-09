import { afterEach, describe, expect, it } from 'vitest';
import {
  PHYSICS_PART_KIND,
  PHYSICS_PART_KIND_DEF,
  PhysicsScene,
  bool,
  definePhysicsPart,
  isPhysicsPartDefinition,
  num,
  physicsSceneKey,
  placementOrigin,
  seededRandom,
  worldEnds,
  type OutputChange,
  type PhysicsPartDefinition,
  type PhysicsPlacement,
} from './parts';
import { SimWorld } from './world';

const live: SimWorld[] = [];
afterEach(() => {
  for (const w of live.splice(0)) w.dispose();
});

/** Toy belt: a deck `length` long, speed from the live `speed` input; ends at both tips. */
const belt = definePhysicsPart({
  id: 'toy:belt',
  label: 'Belt',
  inputs: ['speed'],
  ends: (p) => ({
    in: { at: { x: -num(p, 'length', 2) / 2, y: 0.75, z: 0 }, heading: Math.PI },
    out: { at: { x: num(p, 'length', 2) / 2, y: 0.75, z: 0 }, heading: 0 },
  }),
  build(ctx) {
    const length = num(ctx.params, 'length', 2);
    ctx.addBox('deck', { size: { x: length, y: 0.05, z: 0.6 }, center: { x: 0, y: 0.725, z: 0 }, conveys: {} });
    return { step: (s) => s.setSurfaceSpeed('deck', num(s.params, 'speed', 0)) };
  },
});

/** Toy sensor: beam across local Z at deck height; counts rising edges. */
const eye = definePhysicsPart({
  id: 'toy:eye',
  label: 'Eye',
  outputs: { blocked: { type: 'boolean', label: 'Blocked' }, count: { type: 'number', label: 'Count' } },
  build() {
    let count = 0;
    let was = false;
    return {
      step(s) {
        const blocked = s.sense({ from: { x: 0, y: 0.9, z: -0.5 }, to: { x: 0, y: 0.9, z: 0.5 } }).hit;
        if (blocked && !was) count += 1;
        was = blocked;
        s.output('blocked', blocked);
        s.output('count', count);
      },
    };
  },
});

/** Toy spawner: one carton every `every` ticks if the space is clear. */
const spawner = definePhysicsPart({
  id: 'toy:spawner',
  label: 'Spawner',
  inputs: ['enabled'],
  outputs: { spawned: { type: 'number', label: 'Spawned' } },
  build() {
    let n = 0;
    return {
      step(s) {
        if (!bool(s.params, 'enabled', true) || s.tick % num(s.params, 'every', 60) !== 0) return;
        if (s.spawn({ size: { x: 0.4, y: 0.3, z: 0.3 }, center: { x: 0, y: 0.91, z: 0 } })) s.output('spawned', (n += 1));
      },
    };
  },
});

const PARTS: Record<string, PhysicsPartDefinition> = { [belt.id]: belt, [eye.id]: eye, [spawner.id]: spawner };
const part = (id: string) => PARTS[id];

function scene(placements: PhysicsPlacement[], live: Record<string, Record<string, unknown>> = {}) {
  return new PhysicsScene({ placements, part, params: (p) => ({ ...p.params, ...live[p.id] }) });
}

async function run(s: PhysicsScene): Promise<SimWorld> {
  const world = await SimWorld.create({ setup: s.setup });
  live.push(world);
  return world;
}

const LINE: PhysicsPlacement[] = [
  // Grid x = 1.5 -> world centre 2.0, so the 4 m belt spans world x 0..4.
  { id: 'belt1', object: 'toy:belt', x: 1.5, y: 0, params: { length: 4, speed: 0.5 } },
  { id: 'src', object: 'toy:spawner', x: 0, y: 0, params: { every: 90 } },
  { id: 'pe1', object: 'toy:eye', x: 2.5, y: 0 },
  { id: 'note', object: 'not-a-physics-part', x: 0, y: 0 },
];

describe('PhysicsScene', () => {
  it('builds parts in id order, conveys spawned cartons past a sensor and publishes outputs', async () => {
    const s = scene(LINE);
    const changes: OutputChange[] = [];
    s.subscribe((c) => changes.push(...c));
    const world = await run(s);
    expect(s.partIds).toEqual(['belt1', 'pe1', 'src']);
    expect(world.staticIds()).toContain('belt1/deck');
    world.stepN(600);
    expect(s.outputsOf('src')!.spawned).toBeGreaterThanOrEqual(6);
    expect(s.outputsOf('pe1')!.count).toBeGreaterThanOrEqual(4);
    expect(s.read('pe1.count')).toBe(s.outputsOf('pe1')!.count);
    expect(changes.some((c) => c.placementId === 'pe1' && c.name === 'blocked' && c.value === true)).toBe(true);
    expect(changes.some((c) => c.placementId === 'pe1' && c.name === 'blocked' && c.value === false)).toBe(true);
    // Cartons leave the end of the belt and land on the floor.
    expect(world.cargo().some((c) => c.position.x > 4 && c.position.y < 0.5)).toBe(true);
  });

  it('reads live inputs every tick without a rebuild: speed 0 holds, enabled=false stops spawning', async () => {
    const liveParams: Record<string, Record<string, unknown>> = {};
    const s = scene(LINE, liveParams);
    const world = await run(s);
    world.stepN(120);
    const x = world.getCargo('c1')!.position.x;
    liveParams.belt1 = { speed: 0 };
    liveParams.src = { enabled: false };
    s.setParams((p) => ({ ...p.params, ...liveParams[p.id] }));
    world.stepN(200);
    expect(world.getCargo('c1')!.position.x).toBeCloseTo(x + 0.5 / 60, 1);
    expect(world.cargoCount).toBe(2);
  });

  it('a spawn into an occupied space is refused (no stacking), and the carton is tagged with the spawner', async () => {
    const s = scene([{ id: 'src', object: 'toy:spawner', x: 0, y: 0, params: { every: 1 } }]);
    const world = await run(s);
    world.stepN(5);
    expect(world.cargoCount).toBe(1);
    expect(world.getCargo('c1')!.tag).toBe('src');
  });

  it('reset rebuilds identically and re-announces reset outputs', async () => {
    const s = scene(LINE);
    const world = await run(s);
    world.stepN(400);
    const first = JSON.stringify(world.cargo().map((c) => c.position));
    const seen: OutputChange[][] = [];
    s.subscribe((c) => seen.push([...c]));
    world.reset();
    await Promise.resolve(); // reset announcements are queued as a microtask
    expect(seen.flat().some((c) => c.placementId === 'src' && c.name === 'spawned' && c.value === 0)).toBe(true);
    world.stepN(400);
    expect(JSON.stringify(world.cargo().map((c) => c.position))).toBe(first);
  });

  it('refuses undeclared outputs and unknown boxes with the part named', async () => {
    const bad = definePhysicsPart({ id: 'toy:bad', label: 'Bad', build: () => ({ step: (s) => s.output('nope', 1) }) });
    const s = new PhysicsScene({ placements: [{ id: 'b', object: 'toy:bad', x: 0, y: 0 }], part: () => bad, params: () => ({}) });
    const world = await run(s);
    expect(() => world.step()).toThrow(/toy:bad.*no output "nope"/);
    const noBox = definePhysicsPart({ id: 'toy:nobox', label: 'No box', build: () => ({ step: (st) => st.setEnabled('ghost', true) }) });
    const w2 = await run(new PhysicsScene({ placements: [{ id: 'n', object: 'toy:nobox', x: 0, y: 0 }], part: () => noBox, params: () => ({}) }));
    expect(() => w2.step()).toThrow(/no box "ghost"/);
    const twice = definePhysicsPart({
      id: 'toy:twice',
      label: 'Twice',
      build(ctx) {
        ctx.addBox('a', { size: { x: 1, y: 1, z: 1 }, center: { x: 0, y: 0.5, z: 0 } });
        ctx.addBox('a', { size: { x: 1, y: 1, z: 1 }, center: { x: 0, y: 0.5, z: 0 } });
      },
    });
    await expect(SimWorld.create({ setup: new PhysicsScene({ placements: [{ id: 't', object: 'toy:twice', x: 0, y: 0 }], part: () => twice, params: () => ({}) }).setup })).rejects.toThrow(/declares box "a" twice/);
  });

  it('sources() lists declared outputs; read() answers undefined for unknown sources', async () => {
    const s = scene(LINE);
    await run(s);
    expect(s.sources().map((x) => x.source)).toEqual(['pe1.blocked', 'pe1.count', 'src.spawned']);
    expect(s.read('pe1.nope')).toBeUndefined();
    expect(s.read('ghost.blocked')).toBeUndefined();
    expect(s.read('noseparator')).toBeUndefined();
    expect(s.read('pe1.blocked')).toBe(false);
  });

  it('a turned part conveys along its own +X (yaw 90° = world -Z)', async () => {
    const s = scene([{ id: 'b', object: 'toy:belt', x: 0, y: 0, rotation: Math.PI / 2, params: { length: 4, speed: 0.5 } }]);
    const world = await run(s);
    world.spawnCargo({ size: { x: 0.3, y: 0.3, z: 0.4 }, position: { x: 0.5, y: 0.902, z: 0.5 } });
    world.stepN(120);
    const c = world.getCargo('c1')!;
    expect(c.linvel.z).toBeCloseTo(-0.5, 2);
    expect(Math.abs(c.linvel.x)).toBeLessThan(0.01);
  });
});

describe('scene helpers', () => {
  it('placementOrigin mirrors the editor gridToWorld (cell centre, grid y -> world z)', () => {
    expect(placementOrigin({ x: 0, y: 0 })).toEqual({ x: 0.5, y: 0, z: 0.5 });
    expect(placementOrigin({ x: 3, y: -2 })).toEqual({ x: 3.5, y: 0, z: -1.5 });
  });

  it('worldEnds turns local ends with the placement', () => {
    const ends = worldEnds({ id: 'b', object: 'toy:belt', x: 0, y: 0, rotation: Math.PI / 2 }, belt, { length: 4 });
    expect(ends.out!.at.x).toBeCloseTo(0.5, 9);
    expect(ends.out!.at.z).toBeCloseTo(0.5 - 2, 9);
    expect(ends.out!.heading).toBeCloseTo(Math.PI / 2, 9);
    expect(worldEnds({ id: 'e', object: 'toy:eye', x: 0, y: 0 }, eye, {})).toEqual({});
  });

  it('physicsSceneKey ignores live inputs and non-physics placements, and sees shape changes', () => {
    const params = (p: PhysicsPlacement) => ({ ...p.params });
    const base = physicsSceneKey(LINE, part, params);
    const faster = LINE.map((p) => (p.id === 'belt1' ? { ...p, params: { ...p.params, speed: 2 } } : p));
    expect(physicsSceneKey(faster, part, params)).toBe(base);
    const longer = LINE.map((p) => (p.id === 'belt1' ? { ...p, params: { ...p.params, length: 6 } } : p));
    expect(physicsSceneKey(longer, part, params)).not.toBe(base);
    const moved = LINE.map((p) => (p.id === 'pe1' ? { ...p, x: 3 } : p));
    expect(physicsSceneKey(moved, part, params)).not.toBe(base);
    const reordered = [...LINE].reverse();
    expect(physicsSceneKey(reordered, part, params)).toBe(base);
    const noteMoved = LINE.map((p) => (p.id === 'note' ? { ...p, x: 9 } : p));
    expect(physicsSceneKey(noteMoved, part, params)).toBe(base);
  });

  it('seededRandom is deterministic per key and in [0, 1)', () => {
    const a = seededRandom('pe1');
    const b = seededRandom('pe1');
    const c = seededRandom('pe2');
    const xs = Array.from({ length: 100 }, () => a());
    expect(xs).toEqual(Array.from({ length: 100 }, () => b()));
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(c()).not.toBe(xs[0]);
  });

  it('num / bool only accept real values', () => {
    expect(num({ a: 2 }, 'a', 1)).toBe(2);
    expect(num({ a: Number.NaN }, 'a', 1)).toBe(1);
    expect(num({ a: '2' }, 'a', 1)).toBe(1);
    expect(bool({ a: false }, 'a', true)).toBe(false);
    expect(bool({ a: 'false' }, 'a', true)).toBe(true);
  });

  it('the kind validates physics parts', () => {
    expect(PHYSICS_PART_KIND_DEF.kind).toBe(PHYSICS_PART_KIND);
    for (const def of Object.values(PARTS)) expect(isPhysicsPartDefinition(def)).toBe(true);
    expect(isPhysicsPartDefinition({ id: 'x', label: 'X' })).toBe(false);
    expect(isPhysicsPartDefinition({ id: 'x', label: 'X', build() {}, outputs: { a: { type: 'date', label: 'A' } } })).toBe(false);
    expect(isPhysicsPartDefinition({ id: 'x', label: 'X', build() {}, inputs: [1] })).toBe(false);
    expect(isPhysicsPartDefinition(null)).toBe(false);
  });
});
