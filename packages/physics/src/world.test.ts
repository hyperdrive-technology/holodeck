import { afterEach, describe, expect, it } from 'vitest';
import { FIXED_DT } from './clock';
import { poseFingerprint, runHeadless } from './harness';
import { POSE_STRIDE, SimWorld, type SimWorldOptions } from './world';

const live: SimWorld[] = [];
async function make(options: SimWorldOptions = {}): Promise<SimWorld> {
  const world = await SimWorld.create(options);
  live.push(world);
  return world;
}
afterEach(() => {
  for (const w of live.splice(0)) w.dispose();
});

const CARTON = { x: 0.4, y: 0.3, z: 0.3 };

/** Three cartons dropped at different heights and yaws onto the floor, plus a static plinth. */
const pileSetup: SimWorldOptions['setup'] = (world) => {
  world.addStaticBox({ id: 'plinth', size: { x: 1, y: 0.5, z: 1 }, position: { x: 3, y: 0.25, z: 0 } });
  world.spawnCargo({ size: CARTON, position: { x: 0, y: 1, z: 0 } });
  world.spawnCargo({ size: CARTON, position: { x: 0.05, y: 1.6, z: 0.02 }, yaw: 0.4 });
  world.spawnCargo({ size: CARTON, position: { x: 3, y: 1.2, z: 0 }, yaw: -0.2, color: '#ff0000' });
};

describe('SimWorld: a box on a floor', () => {
  it('a dropped carton comes to rest on the floor at half its height', async () => {
    const run = await runHeadless({
      ticks: 180,
      setup: (w) => void w.spawnCargo({ size: CARTON, position: { x: 1, y: 2, z: -1 } }),
    });
    const [c] = run.cargo;
    expect(c!.position.y).toBeCloseTo(CARTON.y / 2, 2);
    // A flat drop barely moves sideways (the rounded-edge manifold lands with a small slide).
    expect(Math.abs(c!.position.x - 1)).toBeLessThan(0.02);
    expect(Math.abs(c!.position.z + 1)).toBeLessThan(0.02);
    expect(Math.hypot(c!.linvel.x, c!.linvel.y, c!.linvel.z)).toBeLessThan(1e-3);
    expect(run.tick).toBe(180);
    expect(run.simTime).toBeCloseTo(3, 12);
  });

  it('free fall matches g for the first ticks (before contact)', async () => {
    const run = await runHeadless({
      ticks: 30,
      floor: false,
      setup: (w) => void w.spawnCargo({ size: CARTON, position: { x: 0, y: 100, z: 0 } }),
    });
    // v_n = n·g·dt exactly. Rapier's position integration sits between explicit
    // (n(n-1)/2) and semi-implicit Euler (n(n+1)/2) — measured 2026-12-02, Rapier 0.21.
    const n = 30;
    const drop = (k: number) => 100 - 9.81 * FIXED_DT * FIXED_DT * k;
    expect(run.cargo[0]!.linvel.y).toBeCloseTo(-9.81 * FIXED_DT * n, 3);
    expect(run.cargo[0]!.position.y).toBeLessThan(drop((n * (n - 1)) / 2));
    expect(run.cargo[0]!.position.y).toBeGreaterThan(drop((n * (n + 1)) / 2));
  });

  it('a carton lands on a static box (plinth) and rests on its top', async () => {
    const run = await runHeadless({ ticks: 240, setup: pileSetup });
    expect(run.cargo[2]!.position.y).toBeCloseTo(0.5 + CARTON.y / 2, 2);
  });

  it('cargo that falls off the world is culled', async () => {
    const run = await runHeadless({
      ticks: 120,
      floor: false,
      cullY: -1,
      setup: (w) => void w.spawnCargo({ size: CARTON, position: { x: 0, y: 0, z: 0 } }),
    });
    expect(run.cargo).toHaveLength(0);
  });
});

describe('SimWorld: determinism', () => {
  it('two worlds with the same setup are bit-identical after 300 ticks', async () => {
    const a = await runHeadless({ ticks: 300, setup: pileSetup });
    const b = await runHeadless({ ticks: 300, setup: pileSetup });
    expect(poseFingerprint(a.cargo)).toBe(poseFingerprint(b.cargo));
  });

  it('reset replays bit-identically', async () => {
    const world = await make({ setup: pileSetup });
    world.stepN(300);
    const first = poseFingerprint(world.cargo());
    world.reset();
    expect(world.tick).toBe(0);
    world.stepN(300);
    expect(poseFingerprint(world.cargo())).toBe(first);
  });

  it('frame rate does not change results: 300 ticks via 144 Hz frames == 300 direct ticks', async () => {
    const direct = await runHeadless({ ticks: 300, setup: pileSetup });
    const framed = await make({ setup: pileSetup });
    while (framed.tick < 300) framed.advance(Math.min(1 / 144, (300 - framed.tick) * FIXED_DT));
    expect(framed.tick).toBe(300);
    expect(poseFingerprint(framed.cargo())).toBe(poseFingerprint(direct.cargo));
  });

  it('fingerprints differ when the scene differs', async () => {
    const a = await runHeadless({ ticks: 60, setup: pileSetup });
    const b = await runHeadless({
      ticks: 60,
      setup: (w) => {
        pileSetup(w);
        w.spawnCargo({ size: CARTON, position: { x: -3, y: 1, z: 0 } });
      },
    });
    // Same three cartons, but the fourth one landing nearby changes nothing about them in 60 ticks,
    // so compare whole scenes: different cargo lists, different fingerprints (holodeck#336).
    expect(poseFingerprint(b.cargo)).not.toBe(poseFingerprint(a.cargo));
  });
});

describe('SimWorld: pause, step, reset', () => {
  it('advance does nothing while paused; stepOnce runs exactly one tick', async () => {
    const world = await make({ setup: pileSetup });
    world.pause();
    expect(world.advance(1)).toBe(0);
    expect(world.tick).toBe(0);
    world.stepOnce();
    expect(world.tick).toBe(1);
    expect(world.paused).toBe(true);
    world.resume();
    expect(world.advance(FIXED_DT)).toBe(1);
    expect(world.tick).toBe(2);
  });

  it('stepOnce on a running world pauses it first', async () => {
    const world = await make();
    world.stepOnce();
    expect(world.paused).toBe(true);
  });

  it('resume does not burst through the time spent paused', async () => {
    const world = await make();
    world.advance(FIXED_DT * 0.9); // bank most of a tick
    world.pause();
    world.resume();
    expect(world.advance(FIXED_DT * 0.5)).toBe(0);
  });

  it('each paused stepOnce gives subscribers a new status snapshot (useSyncExternalStore re-renders)', async () => {
    const world = await make();
    world.pause();
    const a = world.getStatus();
    world.stepOnce();
    const b = world.getStatus();
    world.stepOnce();
    const c = world.getStatus();
    expect(b).not.toBe(a);
    expect(c).not.toBe(b);
    expect([a.manualSteps, b.manualSteps, c.manualSteps]).toEqual([0, 1, 2]);
  });

  it('a hook that unsubscribes itself does not make the next hook miss the tick', async () => {
    const world = await make();
    const ran: string[] = [];
    const offA = world.onBeforeStep(() => {
      ran.push('a');
      offA();
    });
    world.onBeforeStep(() => ran.push('b'));
    const offC = world.onAfterStep(() => {
      ran.push('c');
      offC();
    });
    world.onAfterStep(() => ran.push('d'));
    world.step();
    world.step();
    expect(ran).toEqual(['a', 'b', 'c', 'd', 'b', 'd']);
  });

  it('a setup that throws frees the half-built world (create rejects; a failed reset disposes)', async () => {
    const rapier = (await make()).rapier;
    const freed: number[] = [];
    const original = rapier.World.prototype.free;
    rapier.World.prototype.free = function free(this: InstanceType<typeof rapier.World>) {
      freed.push(1);
      return original.call(this);
    };
    try {
      await expect(SimWorld.create({ setup: () => { throw new Error('bad scene'); } })).rejects.toThrow('bad scene');
      expect(freed).toHaveLength(1);
      let fail = false;
      const world = new SimWorld(rapier, { setup: () => { if (fail) throw new Error('bad edit'); } });
      fail = true;
      expect(() => world.reset()).toThrow('bad edit');
      expect(world.isDisposed).toBe(true);
      expect(freed.length).toBeGreaterThanOrEqual(3); // create's world, the reset's old and new worlds
      world.dispose(); // idempotent after a failed reset
    } finally {
      rapier.World.prototype.free = original;
    }
  });

  it('notifies subscribers on pause / resume / stepOnce / reset only', async () => {
    const world = await make({ setup: pileSetup });
    const seen: string[] = [];
    const off = world.subscribe(() => seen.push(`${world.getStatus().paused}:${world.getStatus().generation}`));
    world.stepN(10); // no notifications per tick
    world.pause();
    world.pause(); // no change, no notification
    world.stepOnce();
    world.reset();
    world.resume();
    off();
    world.pause();
    expect(seen).toEqual(['true:0', 'true:0', 'true:1', 'false:1']); // pause, stepOnce, reset, resume
  });

  it('reset rebuilds the scene and clears hooks, keeping the paused state', async () => {
    let hookRuns = 0;
    const world = await make({
      setup: (w) => {
        w.spawnCargo({ size: CARTON, position: { x: 0, y: 1, z: 0 } });
        w.onBeforeStep(() => (hookRuns += 1));
      },
    });
    world.spawnCargo({ size: CARTON, position: { x: 2, y: 1, z: 0 } }); // added after setup: gone after reset
    world.stepN(5);
    expect(hookRuns).toBe(5);
    world.pause();
    world.reset();
    expect(world.cargoIds()).toEqual(['c1']);
    expect(world.paused).toBe(true);
    world.stepN(2);
    expect(hookRuns).toBe(7); // the hook was re-added by setup once, not twice
  });

  it('runs before/after hooks around the Rapier step in order, and unsubscribes', async () => {
    const world = await make();
    const order: string[] = [];
    world.onBeforeStep((w) => order.push(`before:${w.tick}`));
    const off = world.onAfterStep((w) => order.push(`after:${w.tick}`));
    world.step();
    off();
    world.step();
    expect(order).toEqual(['before:0', 'after:1', 'before:1']);
  });

  it('refuses to step from inside setup', async () => {
    await expect(SimWorld.create({ setup: (w) => w.step() })).rejects.toThrow(/inside setup/);
  });

  it('dispose is idempotent and later use throws', async () => {
    const world = await SimWorld.create();
    world.dispose();
    world.dispose();
    expect(world.isDisposed).toBe(true);
    expect(() => world.step()).toThrow(/after dispose/);
    expect(world.advance(1)).toBe(0);
  });
});

describe('SimWorld: static boxes and cargo bookkeeping', () => {
  it('a disabled static box lets cargo fall through; enabling it again blocks', async () => {
    const world = await make({
      floor: false,
      setup: (w) => {
        w.addStaticBox({ id: 'shelf', size: { x: 2, y: 0.1, z: 2 }, position: { x: 0, y: 0, z: 0 } });
        w.spawnCargo({ size: CARTON, position: { x: 0, y: 0.5, z: 0 } });
      },
    });
    world.stepN(60);
    expect(world.getCargo('c1')!.position.y).toBeCloseTo(0.05 + CARTON.y / 2, 2);
    expect(world.isStaticEnabled('shelf')).toBe(true);
    world.setStaticEnabled('shelf', false); // also wakes the sleeping carton
    world.stepN(30);
    expect(world.getCargo('c1')!.position.y).toBeLessThan(-0.5);
  });

  it('a box created disabled starts disabled', async () => {
    const world = await make({
      setup: (w) => w.addStaticBox({ id: 'blade', size: { x: 0.1, y: 0.1, z: 0.1 }, position: { x: 0, y: 1, z: 0 }, enabled: false }),
    });
    expect(world.isStaticEnabled('blade')).toBe(false);
    expect(world.staticIds()).toEqual(['$floor', 'blade']);
    expect(world.staticCollider('blade')).toBeDefined();
  });

  it('rejects duplicate ids, bad sizes and bad masses', async () => {
    const world = await make();
    world.addStaticBox({ id: 'a', size: { x: 1, y: 1, z: 1 }, position: { x: 0, y: 0, z: 0 } });
    expect(() => world.addStaticBox({ id: 'a', size: { x: 1, y: 1, z: 1 }, position: { x: 0, y: 0, z: 0 } })).toThrow(/duplicate/);
    expect(() => world.addStaticBox({ id: 'b', size: { x: 0, y: 1, z: 1 }, position: { x: 0, y: 0, z: 0 } })).toThrow(RangeError);
    expect(() => world.spawnCargo({ size: CARTON, position: { x: Number.NaN, y: 0, z: 0 } })).toThrow(RangeError);
    expect(() => world.spawnCargo({ size: CARTON, position: { x: 0, y: 1, z: 0 }, mass: 0 })).toThrow(RangeError);
    expect(() => world.setStaticEnabled('nope', true)).toThrow(/no static box/);
    expect(() => world.stepN(-1)).toThrow(RangeError);
    expect(() => new SimWorld(world.rapier, { dt: 0 })).toThrow(RangeError);
  });

  it('cargo ids count up per build, removal works, colours and tags are kept', async () => {
    const world = await make({ setup: pileSetup });
    expect(world.cargoIds()).toEqual(['c1', 'c2', 'c3']);
    expect(world.cargoColors()).toEqual([undefined, undefined, '#ff0000']);
    const id = world.spawnCargo({ size: CARTON, position: { x: 5, y: 1, z: 0 }, tag: 'spawner1', mass: 4 });
    expect(id).toBe('c4');
    const state = world.getCargo(id)!;
    expect(state).toMatchObject({ tag: 'spawner1', mass: 4, spawnTick: 0, size: CARTON });
    expect(world.cargoBody(id)!.mass()).toBeCloseTo(4, 6);
    expect(world.cargoByColliderHandle(world.cargoCollider(id)!.handle)?.id).toBe(id);
    expect(world.removeCargo(id)).toBe(true);
    expect(world.removeCargo(id)).toBe(false);
    expect(world.cargoCount).toBe(3);
    expect(world.getCargo(id)).toBeUndefined();
  });

  it('writePoses fills POSE_STRIDE floats per carton and stops when the buffer is full', async () => {
    const world = await make({ setup: pileSetup });
    const out = new Float32Array(POSE_STRIDE * 2);
    expect(world.writePoses(out)).toBe(2);
    expect(Array.from(out.slice(0, 3))).toEqual([0, 1, 0]);
    expect(Array.from(out.slice(7, 10)).map((n) => +n.toFixed(5))).toEqual([0.4, 0.3, 0.3]);
    expect(out[6]).toBeCloseTo(1, 6); // identity quaternion w
  });
});
