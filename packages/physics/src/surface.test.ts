import { afterEach, describe, expect, it } from 'vitest';
import { poseFingerprint } from './harness';
import { BELT_FRICTION, SimWorld, type SimWorldOptions } from './world';

const live: SimWorld[] = [];
async function make(options: SimWorldOptions): Promise<SimWorld> {
  const world = await SimWorld.create(options);
  live.push(world);
  return world;
}
afterEach(() => {
  for (const w of live.splice(0)) w.dispose();
});

const CARTON = { x: 0.4, y: 0.3, z: 0.3 };
const DECK_TOP = 0.75;
const restY = DECK_TOP + CARTON.y / 2;

/** A 6 m deck along +X centred on the origin, top at 0.75 m. */
function belt(w: SimWorld, id = 'deck', x0 = -3, length = 6, speed = 0.5) {
  w.addStaticBox({ id, size: { x: length, y: 0.05, z: 0.6 }, position: { x: x0 + length / 2, y: DECK_TOP - 0.025, z: 0 } });
  w.setSurface(id, { x: speed, y: 0, z: 0 });
}
const drop = (w: SimWorld, x: number) => w.spawnCargo({ size: CARTON, position: { x, y: restY + 0.002, z: 0 } });

describe('conveying surface (OIP surface velocity, ported as a friction drive)', () => {
  it('a carton travels at belt speed', async () => {
    const world = await make({ setup: (w) => { belt(w); drop(w, -2.5); } });
    world.stepN(60);
    const x1 = world.getCargo('c1')!.position.x;
    world.stepN(120);
    const c = world.getCargo('c1')!;
    expect((c.position.x - x1) / 2).toBeCloseTo(0.5, 3); // m/s over 2 s
    expect(c.linvel.x).toBeCloseTo(0.5, 3);
    expect(c.position.y).toBeCloseTo(restY, 2);
    expect(Math.abs(c.position.z)).toBeLessThan(1e-3);
  });

  it('accelerates no faster than friction allows (μ·g), then holds speed', async () => {
    const world = await make({ setup: (w) => { belt(w, 'deck', -3, 6, 3); drop(w, -2.5); } });
    world.stepN(10); // settle onto the deck
    const v0 = world.getCargo('c1')!.linvel.x;
    world.stepN(6);
    const a = (world.getCargo('c1')!.linvel.x - v0) / (6 / 60);
    const mu = Math.sqrt(BELT_FRICTION * 0.5);
    expect(a).toBeLessThanOrEqual(mu * 9.81 * 1.05);
    expect(a).toBeGreaterThan(mu * 9.81 * 0.8);
  });

  it('stops against a blade, backs up behind it, and moves on when it drops', async () => {
    const world = await make({
      setup: (w) => {
        belt(w);
        w.addStaticBox({ id: 'blade', size: { x: 0.04, y: 0.2, z: 0.6 }, position: { x: 2.5, y: DECK_TOP + 0.1, z: 0 } });
        drop(w, -2.5);
      },
    });
    for (let s = 1; s <= 900; s += 1) {
      if (s === 60 || s === 120) drop(world, -2.5);
      world.step();
    }
    const [a, b, c] = world.cargo();
    const face = 2.5 - 0.02 - CARTON.x / 2;
    expect(a!.position.x).toBeCloseTo(face, 2);
    expect(b!.position.x).toBeCloseTo(face - CARTON.x, 2);
    expect(c!.position.x).toBeCloseTo(face - 2 * CARTON.x, 2);
    // Held in place: positions stay put over half a second (the solver's reported
    // velocity of a pressed carton is a few cm/s of residue that moves nothing).
    world.stepN(30);
    for (const carton of [a, b, c]) expect(Math.abs(world.getCargo(carton!.id)!.position.x - carton!.position.x)).toBeLessThan(1e-3);
    world.setStaticEnabled('blade', false);
    world.stepN(60);
    expect(world.getCargo('c1')!.position.x).toBeGreaterThan(face + 0.3);
  });

  it('a stopped belt holds a carton like static friction; a reversed belt carries it back', async () => {
    const world = await make({ setup: (w) => { belt(w, 'deck', -3, 6, 0); drop(w, 0); } });
    world.stepN(120);
    expect(world.getCargo('c1')!.position.x).toBeCloseTo(0, 3);
    world.setSurfaceVelocity('deck', { x: -0.4, y: 0, z: 0 });
    world.stepN(120);
    expect(world.getCargo('c1')!.linvel.x).toBeCloseTo(-0.4, 3);
    expect(world.getSurface('deck')!.velocity.x).toBe(-0.4);
  });

  it('carries a carton across a seam between two butted belts without a hop', async () => {
    const world = await make({
      setup: (w) => {
        belt(w, 'a', -3, 3, 0.5);
        belt(w, 'b', 0, 3, 0.5);
        drop(w, -1.5);
      },
    });
    let maxY = 0;
    for (let s = 0; s < 360; s += 1) {
      world.step();
      maxY = Math.max(maxY, world.getCargo('c1')!.position.y);
    }
    const c = world.getCargo('c1')!;
    expect(c.position.x).toBeGreaterThan(1.3); // crossed x = 0
    expect(c.linvel.x).toBeCloseTo(0.5, 2);
    expect(maxY - restY).toBeLessThan(0.005);
  });

  it('two belts at different speeds under one carton blend by contact share', async () => {
    const world = await make({
      setup: (w) => {
        // Two parallel half-width decks: the carton straddles both.
        w.addStaticBox({ id: 'l', size: { x: 6, y: 0.05, z: 0.3 }, position: { x: 0, y: DECK_TOP - 0.025, z: -0.15 } });
        w.addStaticBox({ id: 'r', size: { x: 6, y: 0.05, z: 0.3 }, position: { x: 0, y: DECK_TOP - 0.025, z: 0.15 } });
        w.setSurface('l', { x: 0.2, y: 0, z: 0 });
        w.setSurface('r', { x: 0.6, y: 0, z: 0 });
        drop(w, -2);
      },
    });
    world.stepN(90);
    const v = world.getCargo('c1')!.linvel.x;
    expect(v).toBeGreaterThan(0.25);
    expect(v).toBeLessThan(0.55);
  });

  it('a carton resting on the floor beside the belt is not conveyed (side contact gated)', async () => {
    const world = await make({
      setup: (w) => {
        w.addStaticBox({ id: 'deck', size: { x: 6, y: 0.3, z: 0.6 }, position: { x: 0, y: 0.15, z: 0 } });
        w.setSurface('deck', { x: 1, y: 0, z: 0 });
        // Touching the deck's side face, standing on the floor.
        w.spawnCargo({ size: CARTON, position: { x: 0, y: CARTON.y / 2, z: 0.3 + CARTON.z / 2 + 0.001 } });
      },
    });
    world.stepN(120);
    expect(Math.abs(world.getCargo('c1')!.position.x)).toBeLessThan(0.01);
  });

  it('conveying is deterministic: two runs, identical bits', async () => {
    const setup: SimWorldOptions['setup'] = (w) => {
      belt(w);
      w.addStaticBox({ id: 'blade', size: { x: 0.04, y: 0.2, z: 0.6 }, position: { x: 2, y: DECK_TOP + 0.1, z: 0 } });
      w.onBeforeStep((x) => {
        if (x.tick % 50 === 0) drop(x, -2.6);
      });
    };
    const a = await make({ setup });
    const b = await make({ setup });
    a.stepN(500);
    b.stepN(500);
    expect(a.cargoCount).toBeGreaterThan(5);
    expect(poseFingerprint(a.cargo())).toBe(poseFingerprint(b.cargo()));
  });

  it('rejects surfaces on unknown boxes and bad values', async () => {
    const world = await make({ setup: (w) => belt(w) });
    expect(() => world.setSurface('nope', { x: 1, y: 0, z: 0 })).toThrow(/no static box/);
    expect(() => world.setSurface('deck', { x: Number.NaN, y: 0, z: 0 })).toThrow(RangeError);
    expect(() => world.setSurface('deck', { x: 1, y: 0, z: 0 }, -1)).toThrow(RangeError);
    world.addStaticBox({ id: 'plain', size: { x: 1, y: 1, z: 1 }, position: { x: 9, y: 0.5, z: 0 } });
    expect(() => world.setSurfaceVelocity('plain', { x: 1, y: 0, z: 0 })).toThrow(/not a surface/);
    expect(world.getSurface('plain')).toBeUndefined();
  });
});

describe('seams and spin', () => {
  it('a rounded deck keeps its outer size (carton rests at the same height)', async () => {
    const world = await make({
      setup: (w) => {
        w.addStaticBox({ id: 'deck', size: { x: 4, y: 0.05, z: 0.6 }, position: { x: 0, y: DECK_TOP - 0.025, z: 0 }, rounding: 0.012 });
        drop(w, 0);
      },
    });
    world.stepN(60);
    expect(world.getCargo('c1')!.position.y).toBeCloseTo(restY, 2);
  });

  it('rounded decks carry a carton over a butted seam', async () => {
    // The square-edged stall needs the full conveyor geometry (guards, spawner drop);
    // library-discrete's belt -> roller seam test pins that case.
    const world = await make({
      setup: (w) => {
        for (const [id, x] of [['a', 2], ['b', 6]] as const) {
          w.addStaticBox({ id, size: { x: 4, y: 0.05, z: 0.6 }, position: { x, y: DECK_TOP - 0.025, z: 0.5 }, rounding: 0.012 });
          w.setSurface(id, { x: 0.5, y: 0, z: 0 });
        }
        w.spawnCargo({ size: CARTON, position: { x: 0.5, y: restY + 0.005, z: 0.5 } });
      },
    });
    world.stepN(600);
    expect(world.getCargo('c1')!.position.x).toBeGreaterThan(5);
    expect(world.getCargo('c1')!.linvel.x).toBeCloseTo(0.5, 2);
  });

  it('a spinning carton on a surface stops turning (torsional friction)', async () => {
    const world = await make({ setup: (w) => { belt(w, 'deck', -3, 6, 0); drop(w, 0); } });
    world.stepN(10);
    world.cargoBody('c1')!.setAngvel({ x: 0, y: 3, z: 0 }, true);
    world.stepN(30);
    expect(Math.abs(world.cargoBody('c1')!.angvel().y)).toBeLessThan(1e-3);
  });
});

describe('beams and zones', () => {
  it('a beam across the belt sees a passing carton, and the distance to it', async () => {
    const world = await make({ setup: (w) => { belt(w); drop(w, 0); } });
    world.stepN(2);
    const from = { x: 0, y: restY, z: -0.5 };
    const dir = { x: 0, y: 0, z: 1 };
    const hit = world.castBeam(from, dir, 1);
    expect(hit.hit).toBe(true);
    expect(hit.cargoId).toBe('c1');
    expect(hit.distance).toBeCloseTo(0.5 - CARTON.z / 2, 2);
    world.stepN(180); // carton moves on past x = 0
    expect(world.castBeam(from, dir, 1)).toEqual({ hit: false, distance: 1 });
  });

  it('beams ignore the frame (static boxes) and report a zero range as clear', async () => {
    const world = await make({ setup: (w) => belt(w) });
    world.step();
    expect(world.castBeam({ x: 0, y: 2, z: 0 }, { x: 0, y: -1, z: 0 }, 5).hit).toBe(false);
    expect(world.castBeam({ x: 0, y: 2, z: 0 }, { x: 0, y: -1, z: 0 }, 0)).toEqual({ hit: false, distance: 0 });
    expect(() => world.castBeam({ x: 0, y: 2, z: 0 }, { x: 0, y: 0, z: 0 }, 1)).toThrow(RangeError);
  });

  it('cargoInBox uses the carton centre in a turned box; isBoxClearOfCargo uses its full shape', async () => {
    const world = await make({ setup: (w) => { w.spawnCargo({ size: CARTON, position: { x: 1, y: 0.15, z: 0 } }); } });
    world.step();
    expect(world.cargoInBox({ x: 1, y: 0.5, z: 0 }, { x: 1, y: 1, z: 1 })).toEqual(['c1']);
    expect(world.cargoInBox({ x: 2, y: 0.5, z: 0 }, { x: 1, y: 1, z: 1 })).toEqual([]);
    // A long thin box along X turned 90° no longer covers x = 1 offsets.
    expect(world.cargoInBox({ x: 0, y: 0.5, z: 0 }, { x: 2.2, y: 1, z: 0.2 })).toEqual(['c1']);
    expect(world.cargoInBox({ x: 0, y: 0.5, z: 0 }, { x: 2.2, y: 1, z: 0.2 }, Math.PI / 2)).toEqual([]);
    // Centre outside but shape overlapping: not clear.
    expect(world.isBoxClearOfCargo({ x: 1.3, y: 0.15, z: 0 }, { x: 0.3, y: 0.3, z: 0.3 })).toBe(false);
    expect(world.isBoxClearOfCargo({ x: 2, y: 0.15, z: 0 }, { x: 0.3, y: 0.3, z: 0.3 })).toBe(true);
  });
});
