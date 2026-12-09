/**
 * The brief's behaviour tests, headless and deterministic: a carton travels at
 * belt speed, stops at a raised blade, cartons back up behind it, the
 * photo-eye toggles; plus spawner, despawner, roller and seam behaviour.
 *
 * Layout (grid y = 0 row; one cell = 1 m; a conveyor is centred on its placement):
 *   belt1 length 4 at x = 1.5  -> world x 0..4
 *   belt2 length 4 at x = 5.5  -> world x 4..8   (butted to belt1)
 *   spawner at x = 0            -> world x 0.5 (over belt1)
 *   pe1 at x = 3               -> world x 3.5
 *   stop1 at x = 6             -> world x 6.5
 *   out (despawner) at x = 8    -> world x 8.5 (its 1 m bin catches what falls off belt2's end)
 */
import { afterEach, describe, expect, it } from 'vitest';
import { poseFingerprint, SimWorld, type PhysicsPlacement, type PhysicsScene } from '@holodeck/physics';
import { createDiscreteScene, discreteParams } from './scene';
import { BELT_CONVEYOR, BLADE_STOP, BOX_SPAWNER, DESPAWNER, PHOTO_EYE, ROLLER_CONVEYOR } from './physics-parts';
import { DECK_HEIGHT } from './dims';

const live: SimWorld[] = [];
afterEach(() => {
  for (const w of live.splice(0)) w.dispose();
});

async function start(scene: PhysicsScene): Promise<SimWorld> {
  const world = await SimWorld.create({ setup: scene.setup });
  live.push(world);
  return world;
}

const LINE: PhysicsPlacement[] = [
  { id: 'belt1', object: BELT_CONVEYOR, x: 1.5, y: 0, params: { length: 4 } },
  { id: 'belt2', object: BELT_CONVEYOR, x: 5.5, y: 0, params: { length: 4 } },
  { id: 'spawner', object: BOX_SPAWNER, x: 0, y: 0, params: { interval: 1.5 } },
  { id: 'pe1', object: PHOTO_EYE, x: 3, y: 0 },
  { id: 'stop1', object: BLADE_STOP, x: 6, y: 0 },
  { id: 'out', object: DESPAWNER, x: 8, y: 0 },
];

const CARTON_HALF = 0.2;
const STOP_X = 6.5;
const restY = DECK_HEIGHT + 0.15;

describe('packaging line (headless)', () => {
  it('a carton travels at belt speed (0.5 m/s default)', async () => {
    const scene = createDiscreteScene(LINE);
    const world = await start(scene);
    world.stepN(90); // spawn at tick 1, settle and ramp up
    const x0 = world.getCargo('c1')!.position.x;
    world.stepN(120);
    const c = world.getCargo('c1')!;
    expect((c.position.x - x0) / 2).toBeCloseTo(0.5, 2);
    expect(c.position.y).toBeCloseTo(restY, 2);
    expect(scene.read('belt1.surfaceSpeed')).toBeCloseTo(0.5, 9);
  });

  it('stops at the raised blade, cartons back up behind it, and the photo-eye toggles', async () => {
    const scene = createDiscreteScene(LINE);
    const blocked: boolean[] = [];
    scene.subscribe((changes) => {
      for (const c of changes) if (c.placementId === 'pe1' && c.name === 'blocked') blocked.push(c.value as boolean);
    });
    const world = await start(scene);
    world.stepN(60 * 25); // 25 s: ~16 cartons spawned, the queue reaches back past the eye
    const onBelt2 = world.cargo().filter((c) => c.position.x > 4 && c.position.x < STOP_X).sort((a, b) => b.position.x - a.position.x);
    const face = STOP_X - 0.02 - CARTON_HALF;
    expect(onBelt2[0]!.position.x).toBeCloseTo(face, 2);
    // Each next carton rests against the previous one: a queue with no gaps.
    for (let i = 1; i < onBelt2.length; i += 1) expect(onBelt2[i - 1]!.position.x - onBelt2[i]!.position.x).toBeCloseTo(0.4, 1);
    expect(onBelt2.length).toBeGreaterThanOrEqual(5);
    expect(scene.read('stop1.bladeUp')).toBe(true);
    expect(scene.read('stop1.holding')).toBe(true);
    // The eye saw cartons pass (toggled on and off) before the queue reached it;
    // the first value is the build's initial `false`.
    expect(blocked.slice(0, 5)).toEqual([false, true, false, true, false]);
    expect(scene.read('pe1.count')).toBeGreaterThanOrEqual(3);
    // Nothing got past the blade.
    expect(world.cargo().every((c) => c.position.x < STOP_X)).toBe(true);
    expect(scene.read('out.count')).toBe(0);
  });

  it('lowering the blade releases the queue into the despawner, which counts and removes them', async () => {
    const liveParams: Record<string, Record<string, unknown>> = {};
    const scene = createDiscreteScene(LINE, liveParams);
    const world = await start(scene);
    world.stepN(60 * 15);
    const queued = world.cargoCount;
    liveParams.stop1 = { raised: false };
    liveParams.spawner = { enabled: false };
    world.stepN(60 * 20); // the last carton, under the spawner, has 8 m to go at 0.5 m/s
    expect(scene.read('stop1.bladeUp')).toBe(false);
    expect(scene.read('out.count')).toBe(queued);
    expect(world.cargoCount).toBe(0);
  });

  it('the blade does not rise into a carton standing over it, then rises once clear', async () => {
    const liveParams: Record<string, Record<string, unknown>> = { stop1: { raised: false } };
    const scene = createDiscreteScene(LINE, liveParams);
    const world = await start(scene);
    // Run until the first carton straddles the blade slot (x ≈ 6.5).
    world.step(); // the spawner drops c1 on the first tick
    let ticks = 0;
    while (Math.abs(world.getCargo('c1')!.position.x - STOP_X) > 0.05 && ticks < 2000) {
      world.step();
      ticks += 1;
    }
    liveParams.stop1 = { raised: true };
    world.step();
    expect(scene.read('stop1.bladeUp')).toBe(false);
    expect(world.getCargo('c1')!.position.y).toBeCloseTo(restY, 2); // not launched
    world.stepN(60);
    expect(scene.read('stop1.bladeUp')).toBe(true);
    expect(world.getCargo('c1')!.position.x).toBeGreaterThan(STOP_X);
  });

  it('the spawner keeps its interval and holds (no burst) while its drop space is taken', async () => {
    const liveParams: Record<string, Record<string, unknown>> = { belt1: { running: false } };
    const scene = createDiscreteScene(LINE, liveParams);
    const world = await start(scene);
    world.stepN(60 * 6);
    expect(scene.read('spawner.count')).toBe(1); // the first carton sits under the spawner
    liveParams.belt1 = { running: true };
    world.stepN(60 * 3);
    // Released: one immediately once clear, then every 1.5 s — not a burst of the 4 missed.
    const n = scene.read('spawner.count') as number;
    expect(n).toBeGreaterThanOrEqual(2);
    expect(n).toBeLessThanOrEqual(4);
  });

  it('running=false stops the belt with a ramp, and the carton stays put', async () => {
    const liveParams: Record<string, Record<string, unknown>> = {};
    const scene = createDiscreteScene(LINE, liveParams);
    const world = await start(scene);
    world.stepN(120);
    liveParams.belt1 = { running: false };
    world.step();
    const ramping = scene.read('belt1.surfaceSpeed') as number;
    expect(ramping).toBeGreaterThan(0);
    expect(ramping).toBeLessThan(0.5);
    world.stepN(60);
    expect(scene.read('belt1.surfaceSpeed')).toBe(0);
    const x = world.getCargo('c1')!.position.x;
    world.stepN(60);
    expect(world.getCargo('c1')!.position.x).toBeCloseTo(x, 3);
  });

  // Regression (found while building PR 2): with square deck edges the carton stalled with its
  // nose on the seam (internal-edge ghost contact); DECK_ROUNDING fixes it.
  it('a carton crosses from a belt onto a butted roller conveyor and keeps going', async () => {
    const scene = createDiscreteScene([
      { id: 'a', object: BELT_CONVEYOR, x: 1.5, y: 0, params: { length: 4 } },
      { id: 'b', object: ROLLER_CONVEYOR, x: 5.5, y: 0, params: { length: 4 } },
      { id: 'spawner', object: BOX_SPAWNER, x: 0, y: 0, params: { interval: 60 } },
    ]);
    const world = await start(scene);
    world.stepN(60 * 12);
    const c = world.getCargo('c1')!;
    expect(c.position.x).toBeGreaterThan(5.5);
    expect(c.linvel.x).toBeCloseTo(0.5, 1);
    expect(c.position.y).toBeCloseTo(restY, 2);
  });

  it('a turned line (yaw 90°) conveys along world -Z', async () => {
    const scene = createDiscreteScene([
      { id: 'belt', object: BELT_CONVEYOR, x: 0, y: 0, rotation: Math.PI / 2, params: { length: 6 } },
      { id: 'spawner', object: BOX_SPAWNER, x: 0, y: 2, rotation: Math.PI / 2 },
    ]);
    const world = await start(scene);
    world.stepN(180);
    const c = world.getCargo('c1')!;
    expect(c.linvel.z).toBeCloseTo(-0.5, 2);
    expect(Math.abs(c.position.x - 0.5)).toBeLessThan(0.01);
  });

  it('the whole line is deterministic (two runs, identical bits)', async () => {
    const a = await start(createDiscreteScene(LINE));
    const b = await start(createDiscreteScene(LINE));
    a.stepN(60 * 20);
    b.stepN(60 * 20);
    expect(a.cargoCount).toBeGreaterThan(8);
    expect(poseFingerprint(a.cargo())).toBe(poseFingerprint(b.cargo()));
  });

  it('discreteParams resolves defaults < placement params < live values', () => {
    const p = discreteParams({ id: 'b', object: BELT_CONVEYOR, x: 0, y: 0, params: { length: 6, speed: 1 } }, { speed: 2 });
    expect(p).toMatchObject({ length: 6, speed: 2, width: 0.6, running: true, height: DECK_HEIGHT });
    expect(discreteParams({ id: 'u', object: 'other', x: 0, y: 0, params: { a: 1 } }, { b: 2 })).toEqual({ a: 1, b: 2 });
  });
});
