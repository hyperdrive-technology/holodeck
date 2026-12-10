import { describe, expect, it } from 'vitest';
import { PIPE_RADIUS, pipeWorldY } from '../../assets/process/pipe-math';
import { gridToWorld, worldToGrid } from '../iso/grid';
import type { IsoPlacement } from '../iso/scene';
import { HEADING_VECTOR, rotateHeading, rotateOffset } from '../routing/grid';
import { isIsoPartDefinition, partConnectionProblems } from './kinds';
import {
  DEFAULT_PIPE_SIZE,
  PIPE_SIZES,
  PIPE_SIZE_IDS,
  gridPortOfNozzle,
  isPipeSize,
  nozzleMapProblems,
  nozzleOfGridPort,
  nozzleProblems,
  nozzleWorld,
  partNozzles,
  pipeAxisY,
  pipeSizeOfRadius,
  placementNozzlesWorld,
  portNozzleConflicts,
  type IsoNozzle,
} from './nozzles';
import type { IsoPartDefinition, IsoPartPort } from './types';

const PIPE_Y = pipeWorldY(); // 0.32
const nozzle = (at: [number, number, number], facing: IsoNozzle['facing'], size: IsoNozzle['size'] = 'DN50'): IsoNozzle => ({ at, facing, size });
const place = (over: Partial<IsoPlacement> = {}): IsoPlacement => ({ id: 'p1', object: 'test:part', x: 4, y: 7, ...over });
const QUARTERS = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];

describe('pipe sizes', () => {
  it('DN50 is the pipe the editor always drew, and the default', () => {
    expect(DEFAULT_PIPE_SIZE).toBe('DN50');
    expect(PIPE_SIZES.DN50.radius).toBe(PIPE_RADIUS);
    expect(pipeAxisY('DN50')).toBeCloseTo(PIPE_Y, 9);
  });

  it('grow monotonically, with a wall thinner than the radius', () => {
    for (let i = 1; i < PIPE_SIZE_IDS.length; i++) {
      const a = PIPE_SIZES[PIPE_SIZE_IDS[i - 1]!];
      const b = PIPE_SIZES[PIPE_SIZE_IDS[i]!];
      expect(b.nominalMm).toBeGreaterThan(a.nominalMm);
      expect(b.radius).toBeGreaterThan(a.radius);
    }
    for (const id of PIPE_SIZE_IDS) expect(PIPE_SIZES[id].wall).toBeLessThan(PIPE_SIZES[id].radius / 2);
  });

  it('map a rendered bore radius back to its size, and nothing else', () => {
    expect(pipeSizeOfRadius(0.2)).toBe('DN50');
    expect(pipeSizeOfRadius(0.1)).toBe('DN25');
    expect(pipeSizeOfRadius(0.21)).toBeUndefined();
    expect(isPipeSize('DN80')).toBe(true);
    expect(isPipeSize('DN79')).toBe(false);
    expect(isPipeSize('toString')).toBe(false);
  });
});

describe('nozzle validation', () => {
  it('accepts a full nozzle and a minimal one', () => {
    expect(nozzleProblems({ at: [0.5, 0, 0], facing: '+x', size: 'DN50' })).toEqual([]);
    expect(nozzleProblems({ at: [0, 1.2, 0], facing: '+y', size: 'DN80', mouth: 'round', end: 'clamp', role: 'vent', label: 'Vent' })).toEqual([]);
  });

  it.each([
    [{ at: [0, 0], facing: '+x', size: 'DN50' }, 'at must be'],
    [{ at: [0, Number.NaN, 0], facing: '+x', size: 'DN50' }, 'at must be'],
    [{ at: [0, 0, 65], facing: '+x', size: 'DN50' }, 'at must be'],
    [{ at: [0, 0, 0], facing: 'x', size: 'DN50' }, 'facing must be'],
    [{ at: [0, 0, 0], facing: '+x', size: 'DN51' }, 'size must be'],
    [{ at: [0, 0, 0], facing: '+x', size: 'DN50', mouth: 'oval' }, 'mouth must be'],
    [{ at: [0, 0, 0], facing: '+x', size: 'DN50', end: 'glue' }, 'end must be'],
    [{ at: [0, 0, 0], facing: '+x', size: 'DN50', role: 'exhaust' }, 'role must be'],
    [{ at: [0, 0, 0], facing: '+x', size: 'DN50', label: '' }, 'label must be'],
    [{ at: [0, 0, 0], facing: '+x', size: 'DN50', radius: 0.2 }, 'radius is not a nozzle field'],
    [[1, 2, 3], 'must be an object'],
  ])('rejects %j', (bad, message) => {
    expect(nozzleProblems(bad).join('\n')).toContain(message);
  });

  it('checks a map: an object of valid ids, each a valid nozzle', () => {
    expect(nozzleMapProblems({ in: nozzle([-0.5, 0, 0], '-x'), 'tube-out': nozzle([1, 0.32, 0], '+x') })).toEqual([]);
    expect(nozzleMapProblems([])).toEqual(['nozzles must be an object of named nozzles']);
    expect(nozzleMapProblems({ 'bad id': nozzle([0, 0, 0], '+x') })[0]).toContain('is not a nozzle id');
    expect(nozzleMapProblems({ in: { at: [0, 0, 0] } }).join('\n')).toContain('nozzles.in.facing');
  });
});

describe('grid ports from nozzles (what the floor router can reach)', () => {
  it('an inline valve: faces at +-0.5 on the axis give the coincident centre ports', () => {
    expect(gridPortOfNozzle(nozzle([-0.5, 0, 0], '-x'), 'pipe-axis')).toEqual({ x: 0, y: 0, dir: 'w' });
    expect(gridPortOfNozzle(nozzle([0.5, 0, 0], '+x'), 'pipe-axis')).toEqual({ x: 0, y: 0, dir: 'e' });
  });

  it('a floor nozzle: the node at or behind the face, on its grid line, at pipe height', () => {
    expect(gridPortOfNozzle(nozzle([1, PIPE_Y, 0], '+x'))).toEqual({ x: 1, y: 0, dir: 'e' });
    expect(gridPortOfNozzle(nozzle([0.3, PIPE_Y, 0], '+x'))).toEqual({ x: 0, y: 0, dir: 'e' });
    expect(gridPortOfNozzle(nozzle([-0.3, PIPE_Y, 1], '-x'))).toEqual({ x: 0, y: 1, dir: 'w' });
    expect(gridPortOfNozzle(nozzle([0, PIPE_Y, 0.6], '+z'))).toEqual({ x: 0, y: 0, dir: 's' });
    expect(gridPortOfNozzle(nozzle([2, PIPE_Y, -1.4], '-z'))).toEqual({ x: 2, y: -1, dir: 'n' });
  });

  it('a smaller pipe runs lower, so its floor nozzle sits at its own axis height', () => {
    expect(gridPortOfNozzle(nozzle([0.4, pipeAxisY('DN25'), 0], '+x', 'DN25'))).toEqual({ x: 0, y: 0, dir: 'e' });
    expect(gridPortOfNozzle(nozzle([0.4, PIPE_Y, 0], '+x', 'DN25'))).toBeNull();
  });

  it('none for faces a floor pipe cannot reach: vertical, off the line, or at the wrong height', () => {
    expect(gridPortOfNozzle(nozzle([0, 1.2, 0], '+y'))).toBeNull();
    expect(gridPortOfNozzle(nozzle([0.3, 0.12, 0], '-y'))).toBeNull();
    expect(gridPortOfNozzle(nozzle([0.5, PIPE_Y, 0.25], '+x'))).toBeNull();
    expect(gridPortOfNozzle(nozzle([0.5, 1.5, 0], '+x'))).toBeNull();
  });

  it('a legacy grid port round-trips through its nozzle, for every heading, floor and inline', () => {
    for (const origin of ['floor', 'pipe-axis'] as const) {
      for (const dir of ['n', 'e', 's', 'w'] as const) {
        const port: IsoPartPort = { x: 2, y: -3, dir };
        expect(gridPortOfNozzle(nozzleOfGridPort(port, origin), origin)).toEqual(port);
      }
    }
  });
});

describe('partNozzles', () => {
  const def: Pick<IsoPartDefinition, 'nozzles' | 'nozzlesOf' | 'ports' | 'origin'> = {
    ports: { a: { x: 1, y: 0, dir: 'e' } },
  };

  it('legacy ports become default-size nozzles at pipe height', () => {
    expect(partNozzles(def)).toEqual({ a: { at: [1, PIPE_Y, 0], facing: '+x', size: 'DN50' } });
  });

  it('static nozzles win over ports, and nozzlesOf wins over both', () => {
    const nozzles = { a: nozzle([0, 1, 0], '+y') };
    expect(partNozzles({ ...def, nozzles })).toBe(nozzles);
    const computed = { a: nozzle([0, 2, 0], '+y') };
    expect(partNozzles({ ...def, nozzles, nozzlesOf: () => computed }, place())).toBe(computed);
  });

  // #376: a nozzle map that covers only some ports must not hide the rest from snapping and routing.
  it('ports with no nozzle of the same id stay as legacy nozzles next to declared ones', () => {
    const nozzles = { b: nozzle([0, 1, 0], '+y') };
    expect(partNozzles({ ...def, nozzles })).toEqual({ b: nozzles.b, a: { at: [1, PIPE_Y, 0], facing: '+x', size: 'DN50' } });
    expect(partNozzles({ ...def, nozzles: {} })).toEqual({ a: { at: [1, PIPE_Y, 0], facing: '+x', size: 'DN50' } });
    const computed = { c: nozzle([0, 2, 0], '+y') };
    expect(Object.keys(partNozzles({ ...def, nozzles, nozzlesOf: () => computed }, place()))).toEqual(['c', 'b', 'a']);
  });

  it('no ports and no nozzles is an empty set, not undefined', () => {
    expect(partNozzles({})).toEqual({});
  });

  // #377: port ids are own keys only; `constructor` must not find Object.prototype.constructor.
  it('a port named like an Object.prototype member is still a legacy port', () => {
    const out = partNozzles({ ports: { constructor: { x: 0, y: 0, dir: 'n' as const } }, nozzles: {} });
    expect(out.constructor).toEqual({ at: [0, PIPE_Y, 0], facing: '-z', size: 'DN50' });
    expect(portNozzleConflicts({ ports: { constructor: { x: 0, y: 0, dir: 'n' as const }, toString: { x: 1, y: 0, dir: 'e' as const } }, nozzles: {} })).toEqual([]);
  });

  it('a throwing or invalid nozzlesOf falls back instead of breaking the scene', () => {
    const nozzles = { b: nozzle([0, 1, 0], '+y') };
    expect(partNozzles({ nozzles, nozzlesOf: () => { throw new Error('boom'); } }, place())).toBe(nozzles);
    expect(partNozzles({ nozzles, nozzlesOf: () => ({ c: { at: [0, 0] } as unknown as IsoNozzle }) }, place())).toBe(nozzles);
  });

  // #228 review: a part that sizes its ports per placement (portsOf: the built-in tank's radius / preset)
  // exposes its nozzles where routing attaches, not at the static ports.
  it('legacy nozzles follow portsOf when there is a placement', () => {
    const sized = { ...def, portsOf: () => ({ a: { x: 2, y: 0, dir: 'e' as const } }) };
    expect(partNozzles(sized, place())).toEqual({ a: { at: [2, PIPE_Y, 0], facing: '+x', size: 'DN50' } });
    expect(partNozzles(sized)).toEqual({ a: { at: [1, PIPE_Y, 0], facing: '+x', size: 'DN50' } });
  });

  it('nozzlesOf needs the placement: without one the static set is used', () => {
    const nozzles = { b: nozzle([0, 1, 0], '+y') };
    expect(partNozzles({ nozzles, nozzlesOf: () => ({}) })).toBe(nozzles);
  });
});

describe('ports and nozzles agree', () => {
  it('no conflict when the port is the one the nozzle implies (floor and inline)', () => {
    expect(portNozzleConflicts({ nozzles: { out: nozzle([1, PIPE_Y, 0], '+x') }, ports: { out: { x: 1, y: 0, dir: 'e' } } })).toEqual([]);
    expect(
      portNozzleConflicts({
        origin: 'pipe-axis',
        nozzles: { in: nozzle([-0.5, 0, 0], '-x'), out: nozzle([0.5, 0, 0], '+x') },
        ports: { in: { x: 0, y: 0, dir: 'w' }, out: { x: 0, y: 0, dir: 'e' } },
      }),
    ).toEqual([]);
  });

  it('flags a port in the wrong cell or heading, and a port on an unreachable nozzle', () => {
    expect(portNozzleConflicts({ nozzles: { out: nozzle([1, PIPE_Y, 0], '+x') }, ports: { out: { x: 0, y: 0, dir: 'e' } } })[0]).toContain('implies (1, 0, e)');
    expect(portNozzleConflicts({ nozzles: { out: nozzle([1, PIPE_Y, 0], '+x') }, ports: { out: { x: 1, y: 0, dir: 'n' } } })).toHaveLength(1);
    expect(portNozzleConflicts({ nozzles: { top: nozzle([0, 2, 0], '+y') }, ports: { top: { x: 0, y: 0, dir: 'n' } } })[0]).toContain('cannot be reached by a floor pipe');
  });

  it('ignores ports without a nozzle and nozzles without a port', () => {
    expect(portNozzleConflicts({ nozzles: { top: nozzle([0, 2, 0], '+y') }, ports: { side: { x: 1, y: 0, dir: 'e' } } })).toEqual([]);
  });
});

describe('isIsoPartDefinition with nozzles', () => {
  const base = { id: 'test:pump', label: 'Pump', footprint: { w: 1, h: 1 }, params: {} };

  it('accepts valid nozzles and a function nozzlesOf', () => {
    expect(isIsoPartDefinition({ ...base, nozzles: { out: nozzle([0.5, PIPE_Y, 0], '+x') } })).toBe(true);
    expect(isIsoPartDefinition({ ...base, nozzlesOf: () => ({}) })).toBe(true);
  });

  it('rejects invalid nozzles, a non-function nozzlesOf, and a port that contradicts its nozzle', () => {
    expect(isIsoPartDefinition({ ...base, nozzles: { out: { at: [0, 0, 0], facing: '+x', size: 'big' } } })).toBe(false);
    expect(isIsoPartDefinition({ ...base, nozzlesOf: {} })).toBe(false);
    const conflict = { ...base, nozzles: { out: nozzle([0.5, PIPE_Y, 0], '+x') }, ports: { out: { x: 0, y: 0, dir: 's' } } };
    expect(isIsoPartDefinition(conflict)).toBe(false);
    expect(partConnectionProblems(conflict)[0]).toContain('ports.out');
  });
});

describe('nozzleWorld: the one place a face is resolved', () => {
  const pump: Pick<IsoPartDefinition, 'origin' | 'heightParam' | 'scale'> = {};

  it('unrotated: cell centre plus the model offset', () => {
    const [wx, , wz] = gridToWorld(4, 7);
    const w = nozzleWorld(pump, place(), 'out', nozzle([0.5, PIPE_Y, 0], '+x'));
    expect(w.position).toEqual([wx + 0.5, PIPE_Y, wz]);
    expect(w.direction).toEqual([1, 0, 0]);
    expect(w.size).toBe('DN50');
  });

  it('pipe-axis parts are lifted to the pipe axis, mounted parts by their height param', () => {
    expect(nozzleWorld({ origin: 'pipe-axis' }, place(), 'in', nozzle([-0.5, 0, 0], '-x')).position[1]).toBeCloseTo(PIPE_Y, 9);
    const mounted = { heightParam: 'mountHeight' };
    expect(nozzleWorld(mounted, place(), 'process', nozzle([0, 0, 0], '-y'), { mountHeight: 0.52 }).position[1]).toBeCloseTo(0.52, 9);
    expect(nozzleWorld(mounted, place(), 'process', nozzle([0, 0, 0], '-y'), { mountHeight: Number.NaN }).position[1]).toBe(0);
  });

  it('scales the offset with the model', () => {
    const [wx] = gridToWorld(4, 7);
    expect(nozzleWorld({ scale: 2 }, place(), 'out', nozzle([0.5, 0.1, 0], '+x')).position).toEqual([wx + 1, 0.2, expect.any(Number)]);
  });

  it('yaws position and direction the way the router turns ports (every quarter turn)', () => {
    const def: Pick<IsoPartDefinition, 'nozzles' | 'ports' | 'origin'> = {
      nozzles: { out: nozzle([1, PIPE_Y, 0], '+x'), side: nozzle([0, PIPE_Y, -1.4], '-z') },
    };
    for (const rotation of QUARTERS) {
      for (const [id, n] of Object.entries(def.nozzles!)) {
        const port = gridPortOfNozzle(n)!;
        const w = nozzleWorld({}, place({ rotation }), id, n);
        // Router view: the placement cell + the rotated port offset, then out along the rotated heading.
        const heading = rotateHeading(port.dir, rotation);
        const node = rotateOffset(port.x, port.y, rotation);
        const along = Math.abs(n.at[0] - port.x) + Math.abs(n.at[2] - port.y);
        const g = worldToGrid(w.position[0], w.position[2]);
        expect(g.x).toBeCloseTo(4 + node.x + HEADING_VECTOR[heading].x * along, 9);
        expect(g.y).toBeCloseTo(7 + node.y + HEADING_VECTOR[heading].y * along, 9);
        expect([w.direction[0], w.direction[2]]).toEqual([HEADING_VECTOR[heading].x, HEADING_VECTOR[heading].y]);
        expect(w.direction[1]).toBe(0);
      }
    }
  });

  // #379: the renderer gets spec defaults under the placement's params; the resolver must too.
  it('placementNozzlesWorld uses the height param default when the placement leaves it unset', () => {
    const def = {
      ports: { a: { x: 0, y: 0, dir: 'n' as const } },
      heightParam: 'mountHeight',
      params: { mountHeight: { type: 'number' as const, default: 0.2, label: 'Mount height' } },
    } as Pick<IsoPartDefinition, 'ports' | 'heightParam' | 'params'>;
    expect(placementNozzlesWorld(def, place())[0]!.position[1]).toBeCloseTo(0.2 + PIPE_Y, 9);
    expect(placementNozzlesWorld(def, place({ params: { mountHeight: 1 } }))[0]!.position[1]).toBeCloseTo(1 + PIPE_Y, 9);
    // An explicit params argument (e.g. with live metrics) wins over the default resolution.
    expect(placementNozzlesWorld(def, place(), { mountHeight: 0.5 })[0]!.position[1]).toBeCloseTo(0.5 + PIPE_Y, 9);
  });

  it('placementNozzlesWorld resolves every nozzle, legacy ports included, with placement params', () => {
    const p = place({ params: { mountHeight: 1 } });
    const out = placementNozzlesWorld({ ports: { a: { x: 0, y: 0, dir: 'n' } }, heightParam: 'mountHeight' }, p);
    expect(out).toHaveLength(1);
    expect(out[0]!.position[1]).toBeCloseTo(1 + PIPE_Y, 9);
    expect(out[0]!.direction).toEqual([0, 0, -1]);
  });
});

// #380: ports and pipe heights are world offsets; `at` is model frame, scaled by `def.scale` when drawn.
describe('scaled parts', () => {
  it('a legacy port on a scale-2 part resolves to its own grid node, at pipe height', () => {
    const def = { ports: { out: { x: 1, y: 0, dir: 'e' as const } }, scale: 2 };
    const [w] = placementNozzlesWorld(def, place({ x: 0, y: 0 }));
    const [cx, , cz] = gridToWorld(0, 0);
    expect(w!.position).toEqual([cx + 1, expect.closeTo(PIPE_Y, 9), cz]);
  });

  it('a correctly authored nozzle on a scaled part is not a conflict, a wrong one still is', () => {
    const at: [number, number, number] = [0.5, PIPE_Y / 2, 0]; // drawn at [1, PIPE_Y, 0]
    expect(portNozzleConflicts({ scale: 2, nozzles: { out: nozzle(at, '+x') }, ports: { out: { x: 1, y: 0, dir: 'e' } } })).toEqual([]);
    expect(portNozzleConflicts({ scale: 2, nozzles: { out: nozzle(at, '+x') }, ports: { out: { x: 0, y: 0, dir: 'e' } } })).toHaveLength(1);
    expect(gridPortOfNozzle(nozzle(at, '+x'), 'floor', 2)).toEqual({ x: 1, y: 0, dir: 'e' });
  });

  it('legacy ports round-trip at any scale; a bad scale counts as 1', () => {
    for (const scale of [0.5, 1, 2, 3.25, 0, -1, Number.NaN]) {
      for (const origin of ['floor', 'pipe-axis'] as const) {
        const port: IsoPartPort = { x: 2, y: -3, dir: 'w' };
        expect(gridPortOfNozzle(nozzleOfGridPort(port, origin, scale), origin, scale)).toEqual(port);
      }
    }
  });
});

// #381: validators run on unchecked data and must report, never throw or pass a hole.
describe('validation of malformed input', () => {
  it('an `at` array with holes is invalid', () => {
    expect(nozzleProblems({ at: new Array(3), facing: '+x', size: 'DN50' })).toHaveLength(1);
    // eslint-disable-next-line no-sparse-arrays
    expect(nozzleProblems({ at: [1, , 2], facing: '+x', size: 'DN50' })).toHaveLength(1);
  });

  it('a nozzlesOf returning a holey nozzle falls back to the static set', () => {
    const nozzles = { b: nozzle([0, 1, 0], '+y') };
    const holey = { b: { at: new Array(3), facing: '+x', size: 'DN50' } as unknown as IsoNozzle };
    expect(partNozzles({ nozzles, nozzlesOf: () => holey }, place())).toBe(nozzles);
  });

  it('partConnectionProblems reports a null port instead of throwing', () => {
    const item = { nozzles: { a: nozzle([1, PIPE_Y, 0], '+x') }, ports: { a: null } } as unknown as Record<string, unknown>;
    expect(() => partConnectionProblems(item)).not.toThrow();
    expect(partConnectionProblems(item)).toEqual(['ports.a must be { x, y, dir } with finite x, y and dir n, e, s or w']);
  });
});

// #394: nozzlesOf overrides per id; ids it leaves out keep their authored static nozzle, not a DN50 port.
describe('per-id layering: nozzlesOf, then nozzles, then ports', () => {
  const dn80 = nozzle([1, pipeAxisY('DN80'), 0], '+x', 'DN80');
  const def = { ports: { a: { x: 1, y: 0, dir: 'e' as const } }, nozzles: { a: dn80 } };

  it('an id missing from nozzlesOf keeps its static nozzle', () => {
    expect(partNozzles({ ...def, nozzlesOf: () => ({}) }, place())).toEqual({ a: dn80 });
    const moved = { b: nozzle([0, 2, 0], '+y') };
    expect(partNozzles({ ...def, nozzlesOf: () => moved }, place())).toEqual({ b: moved.b, a: dn80 });
  });

  it('nozzlesOf wins for an id it returns; a single layer comes back by identity', () => {
    const over = { a: nozzle([1, PIPE_Y, 0], '+x') };
    expect(partNozzles({ ...def, nozzlesOf: () => over }, place())).toBe(over);
    expect(partNozzles(def)).toBe(def.nozzles);
  });
});

// #395: `__proto__` is a legal JSON key; it must become an own key, never the result's prototype.
describe('port ids that are Object.prototype names', () => {
  it('a JSON __proto__ port is an own nozzle and leaves the prototype alone', () => {
    const ports = JSON.parse('{"__proto__":{"x":1,"y":0,"dir":"e"},"b":{"x":0,"y":0,"dir":"n"}}') as Record<string, IsoPartPort>;
    const out = partNozzles({ ports, nozzles: {} });
    expect(Object.keys(out)).toEqual(['__proto__', 'b']);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(out, '__proto__')?.value).toEqual({ at: [1, PIPE_Y, 0], facing: '+x', size: 'DN50' });
  });

  it('a JSON __proto__ static nozzle survives layering under nozzlesOf', () => {
    const nozzles = JSON.parse(`{"__proto__":{"at":[0,1,0],"facing":"+y","size":"DN50"}}`) as Record<string, IsoNozzle>;
    const out = partNozzles({ nozzles, nozzlesOf: () => ({ c: nozzle([0, 2, 0], '+y') }) }, place());
    expect(Object.keys(out)).toEqual(['c', '__proto__']);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
  });
});

// #396: one face under two names (a migration that kept the old port id) is rejected, and never surfaces twice.
describe('a legacy port on the face of a nozzle with another id', () => {
  const inlet = nozzle([1, PIPE_Y, 0], '+x');

  it('is a conflict in a static definition', () => {
    const problems = portNozzleConflicts({ nozzles: { inlet }, ports: { in: { x: 1, y: 0, dir: 'e' } } });
    expect(problems).toEqual(['ports.in is on the face of nozzle inlet: give the port the nozzle\'s id, or drop it']);
    const part = { id: 'test:twin', label: 'Twin', footprint: { w: 1, h: 1 }, params: {}, nozzles: { inlet } };
    expect(isIsoPartDefinition(part)).toBe(true);
    expect(isIsoPartDefinition({ ...part, ports: { in: { x: 1, y: 0, dir: 'e' } } })).toBe(false);
  });

  it('a port on another face, or one sharing the nozzle id, is fine', () => {
    expect(portNozzleConflicts({ nozzles: { inlet }, ports: { in: { x: 1, y: 0, dir: 'n' } } })).toEqual([]);
    expect(portNozzleConflicts({ nozzles: { inlet }, ports: { inlet: { x: 1, y: 0, dir: 'e' } } })).toEqual([]);
  });

  it('inline parts compare against their centre ports', () => {
    const out = nozzle([0.5, 0, 0], '+x');
    expect(portNozzleConflicts({ origin: 'pipe-axis', nozzles: { out }, ports: { old: { x: 0, y: 0, dir: 'e' } } })).toHaveLength(1);
    expect(portNozzleConflicts({ origin: 'pipe-axis', nozzles: { out }, ports: { in: { x: 0, y: 0, dir: 'w' } } })).toEqual([]);
  });

  // GPT review of #398: compare faces, not their grid projection.
  it('distinct faces that share a grid projection are both kept and not a conflict', () => {
    const flange = nozzle([0.75, PIPE_Y, 0], '+x'); // projects to node (0, 0) heading e, like the port
    const ports = { in: { x: 0, y: 0, dir: 'e' as const } };
    expect(gridPortOfNozzle(flange)).toEqual(ports.in);
    expect(portNozzleConflicts({ nozzles: { flange }, ports })).toEqual([]);
    expect(Object.keys(partNozzles({ nozzles: { flange }, ports }))).toEqual(['flange', 'in']);
    expect(Object.keys(partNozzles({ ports, nozzlesOf: () => ({ flange }) }, place()))).toEqual(['flange', 'in']);
  });

  it('a nozzle at another pipe height on the same node is a distinct face', () => {
    const small = nozzle([0, pipeAxisY('DN25'), 0], '+x', 'DN25');
    const ports = { in: { x: 0, y: 0, dir: 'e' as const } };
    expect(portNozzleConflicts({ nozzles: { small }, ports })).toEqual([]);
    expect(Object.keys(partNozzles({ nozzles: { small }, ports }))).toEqual(['small', 'in']);
  });

  it('the same face on a scaled part is still one connection', () => {
    const inlet2 = nozzle([0.5, PIPE_Y / 2, 0], '+x'); // drawn at [1, PIPE_Y, 0] at scale 2
    expect(portNozzleConflicts({ scale: 2, nozzles: { inlet2 }, ports: { in: { x: 1, y: 0, dir: 'e' } } })).toHaveLength(1);
  });

  it('is not surfaced twice when a nozzlesOf result puts a nozzle on its face', () => {
    const out = partNozzles({ ports: { in: { x: 1, y: 0, dir: 'e' } }, nozzlesOf: () => ({ inlet }) }, place());
    expect(Object.keys(out)).toEqual(['inlet']);
  });
});

// #400: portNozzleConflicts is exported for unchecked data and must report, never throw.
describe('portNozzleConflicts on malformed nozzles', () => {
  it('a same-id malformed nozzle is a reported problem', () => {
    const def = { nozzles: { a: { facing: '+x' } }, ports: { a: { x: 0, y: 0, dir: 'e' } } } as unknown as Parameters<typeof portNozzleConflicts>[0];
    expect(() => portNozzleConflicts(def)).not.toThrow();
    expect(portNozzleConflicts(def)).toEqual(['ports.a: nozzle a is not a valid nozzle']);
  });

  it('a malformed nozzle with another id is ignored by the twin check', () => {
    const def = { nozzles: { a: { facing: '+x' }, b: null }, ports: { c: { x: 0, y: 0, dir: 'e' } } } as unknown as Parameters<typeof portNozzleConflicts>[0];
    expect(() => portNozzleConflicts(def)).not.toThrow();
    expect(portNozzleConflicts(def)).toEqual([]);
  });
});

// #402: snapping calls partNozzles per pointer move; static results are cached per definition.
describe('partNozzles caching', () => {
  it('a definition without nozzlesOf resolves once and returns the same object after', () => {
    const def = { ports: { a: { x: 1, y: 0, dir: 'e' as const }, b: { x: 0, y: 0, dir: 'n' as const } }, nozzles: { c: nozzle([0, 1, 0], '+y') } };
    const first = partNozzles(def);
    expect(Object.keys(first)).toEqual(['c', 'a', 'b']);
    expect(partNozzles(def)).toBe(first);
    expect(partNozzles(def, place())).toBe(first); // a placement changes nothing without nozzlesOf
  });

  it('nozzlesOf results are not cached: each placement gets its own', () => {
    let r = 1;
    const def = { ports: { a: { x: 1, y: 0, dir: 'e' as const } }, nozzlesOf: () => ({ top: nozzle([0, r, 0], '+y') }) };
    const one = partNozzles(def, place());
    r = 2;
    const two = partNozzles(def, place());
    expect(one.top!.at[1]).toBe(1);
    expect(two.top!.at[1]).toBe(2);
  });

  it('a 20-nozzle, 20-port part resolves its ports in one pass per port', () => {
    const nozzles: Record<string, IsoNozzle> = {};
    const ports: Record<string, IsoPartPort> = {};
    for (let i = 0; i < 20; i++) {
      nozzles[`n${i}`] = nozzle([i, PIPE_Y, 0.5], '+z');
      ports[`p${i}`] = { x: i, y: 5, dir: 's' };
    }
    const out = partNozzles({ nozzles, ports });
    expect(Object.keys(out)).toHaveLength(40);
  });
});

// GPT review of #411: malformed ports must never reach arithmetic or string formatting.
describe('malformed ports in exported validation', () => {
  const hostile = { x: { toString: null }, y: 0, dir: 'e' };

  it('an empty nozzle map with a hostile port returns [] (as on main), never throws', () => {
    const def = { nozzles: {}, ports: { p: hostile } } as unknown as Parameters<typeof portNozzleConflicts>[0];
    expect(() => portNozzleConflicts(def)).not.toThrow();
    expect(portNozzleConflicts(def)).toEqual([]);
    expect(partConnectionProblems(def as unknown as Record<string, unknown>)).toEqual([]);
  });

  it('a hostile port beside another nozzle is skipped by the twin check', () => {
    const def = { nozzles: { n: nozzle([1, PIPE_Y, 0], '+x') }, ports: { p: hostile, q: { x: 2, y: 0, dir: 'up' } } } as unknown as Parameters<typeof portNozzleConflicts>[0];
    expect(() => portNozzleConflicts(def)).not.toThrow();
    expect(portNozzleConflicts(def)).toEqual([]);
  });

  it('a hostile port sharing a nozzle id is reported without formatting it', () => {
    const def = { nozzles: { p: nozzle([1, PIPE_Y, 0], '+x') }, ports: { p: hostile } } as unknown as Parameters<typeof portNozzleConflicts>[0];
    expect(() => portNozzleConflicts(def)).not.toThrow();
    expect(portNozzleConflicts(def)).toEqual(['ports.p must be { x, y, dir } with finite x, y and dir n, e, s or w']);
  });

  // Claude delta review of #411: the heading is a property key, so a hostile `dir` must be type-checked first.
  it('a hostile dir is skipped or reported in every path, never coerced', () => {
    const port = { x: 1, y: 1, dir: { toString: null } };
    const twin = { nozzles: { n: nozzle([1, PIPE_Y, 0], '+x') }, ports: { p: port } } as unknown as Parameters<typeof portNozzleConflicts>[0];
    expect(() => portNozzleConflicts(twin)).not.toThrow();
    expect(portNozzleConflicts(twin)).toEqual([]);
    const sameId = { nozzles: { p: nozzle([1, PIPE_Y, 0], '+x') }, ports: { p: port } } as unknown as Parameters<typeof portNozzleConflicts>[0];
    expect(portNozzleConflicts(sameId)).toEqual(['ports.p must be { x, y, dir } with finite x, y and dir n, e, s or w']);
    const empty = { nozzles: {}, ports: { p: port } } as unknown as Parameters<typeof partNozzles>[0];
    expect(() => partNozzles(empty)).not.toThrow();
    expect(partNozzles(empty)).toEqual({});
    expect(() => partConnectionProblems(sameId as unknown as Record<string, unknown>)).not.toThrow();
  });

  it('partNozzles skips a malformed legacy port instead of throwing', () => {
    const def = { ports: { p: hostile, ok: { x: 0, y: 0, dir: 'n' } }, nozzles: { n: nozzle([1, PIPE_Y, 0], '+x') } } as unknown as Parameters<typeof partNozzles>[0];
    expect(() => partNozzles(def)).not.toThrow();
    expect(Object.keys(partNozzles(def))).toEqual(['n', 'ok']);
  });
});
