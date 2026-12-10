/**
 * Nozzles: where pipes connect to a part, in 3D, with a size. The connection
 * contract of `holodeck.iso` parts (docs/objects.md "Nozzles"). Phase 1 of the
 * connections work: the contract; phase 2 wires snapping, routing and drawing
 * onto it; later phases add pipe sizes on runs, reducers and a P&ID view.
 *
 * A nozzle is the centre of a mating face in the part's MODEL frame (the GLB
 * frame: three.js units, Y up, origin where the part is authored, i.e. the
 * floor at the footprint centre, or the pipe axis for `origin: 'pipe-axis'`
 * parts), the axis it faces, and a nominal pipe size. Snapping, routing and
 * pipe drawing are to resolve every pipe end through `nozzleWorld` (phase 2 of
 * the plan), so they cannot disagree about where the face is: the cause of
 * pipes that count as attached but stop short of the flange. Until then they
 * use grid ports and their own height rules.
 *
 * Grid ports (`IsoPartDefinition.ports`: a cell, a compass heading) are what
 * the floor router needs. They are derivable from nozzles (`gridPortOfNozzle`)
 * and stay authorable for parts without nozzles; `partNozzles` turns legacy
 * ports into nozzles at pipe height so every part has the same shape.
 *
 * Pure: no React, no three at runtime (this file is re-exported from
 * `contracts.ts`, whose test enforces that).
 */

import { pipeWorldY } from '../../assets/process/pipe-math';
import { gridToWorld } from '../iso/grid';
import { placementPorts, resolveParams } from './params';
import { partOriginY } from './part-pose';
import { partScale } from './part-scale';
import type { IsoPartDefinition, IsoPartPort } from './types';
import type { IsoPlacement } from '../iso/scene';

/**
 * Nominal pipe sizes. `radius` is the RENDERED outer radius in grid cells:
 * stylised for iso readability, not to scale (a DN100 is not twice a DN50 on
 * screen). `wall` is the wall thickness drawn at a cut end. DN50 is the one
 * size the editor drew before sizes existed (`PIPE_RADIUS` = 0.2), so scenes
 * without sizes render unchanged. Add sizes here only: fittings, flanges and
 * routing clearance read this table.
 */
export const PIPE_SIZES = {
  DN15: { nominalMm: 15, radius: 0.07, wall: 0.015 },
  DN25: { nominalMm: 25, radius: 0.1, wall: 0.02 },
  DN40: { nominalMm: 40, radius: 0.15, wall: 0.025 },
  DN50: { nominalMm: 50, radius: 0.2, wall: 0.03 },
  DN80: { nominalMm: 80, radius: 0.26, wall: 0.035 },
  DN100: { nominalMm: 100, radius: 0.32, wall: 0.04 },
  DN150: { nominalMm: 150, radius: 0.4, wall: 0.05 },
} as const satisfies Record<string, { nominalMm: number; radius: number; wall: number }>;

export type PipeSize = keyof typeof PIPE_SIZES;
export const PIPE_SIZE_IDS = Object.keys(PIPE_SIZES) as PipeSize[];
export const DEFAULT_PIPE_SIZE: PipeSize = 'DN50';

export function isPipeSize(v: unknown): v is PipeSize {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(PIPE_SIZES, v);
}

/** The size whose rendered radius is `radius` (within 1e-6), for data authored as a bore radius. */
export function pipeSizeOfRadius(radius: number): PipeSize | undefined {
  return PIPE_SIZE_IDS.find((id) => Math.abs(PIPE_SIZES[id].radius - radius) < 1e-6);
}

/** Axis a nozzle's mating face points along, outward from the part (model frame). */
export type NozzleFacing = '+x' | '-x' | '+y' | '-y' | '+z' | '-z';
export const NOZZLE_FACINGS: readonly NozzleFacing[] = ['+x', '-x', '+y', '-y', '+z', '-z'];

/** How a line joins the nozzle. Drawing and validation use it later; `flange` when absent. */
export type NozzleEnd = 'flange' | 'weld' | 'thread' | 'clamp';
export const NOZZLE_ENDS: readonly NozzleEnd[] = ['flange', 'weld', 'thread', 'clamp'];

/** What the nozzle is for: drives P&ID flow direction and which nozzles snapping offers first. */
export type NozzleRole = 'inlet' | 'outlet' | 'process' | 'drain' | 'vent' | 'instrument';
export const NOZZLE_ROLES: readonly NozzleRole[] = ['inlet', 'outlet', 'process', 'drain', 'vent', 'instrument'];

export interface IsoNozzle {
  /** Mating-face centre in the model frame (three.js units; see the file header). */
  at: readonly [number, number, number];
  facing: NozzleFacing;
  size: PipeSize;
  /** Absent = round. `rect` = a duct mouth (blower discharge, cyclone inlet): no pipe snaps to it yet. */
  mouth?: 'round' | 'rect';
  end?: NozzleEnd;
  role?: NozzleRole;
  /** Display name for snapping hints and the inspector, e.g. "Suction". The record key is the id. */
  label?: string;
}

export type IsoNozzles = Readonly<Record<string, IsoNozzle>>;

const FACING_VECTOR: Record<NozzleFacing, readonly [number, number, number]> = {
  '+x': [1, 0, 0],
  '-x': [-1, 0, 0],
  '+y': [0, 1, 0],
  '-y': [0, -1, 0],
  '+z': [0, 0, 1],
  '-z': [0, 0, -1],
};

export function facingVector(facing: NozzleFacing): readonly [number, number, number] {
  return FACING_VECTOR[facing];
}

/** Grid heading <-> horizontal facing (grid y is three.js z: n = -z, e = +x, s = +z, w = -x). */
const HEADING_FACING: Record<IsoPartPort['dir'], NozzleFacing> = { n: '-z', e: '+x', s: '+z', w: '-x' };
const FACING_HEADING: Partial<Record<NozzleFacing, IsoPartPort['dir']>> = { '-z': 'n', '+x': 'e', '+z': 's', '-x': 'w' };

/** Largest |coordinate| a nozzle may sit from its part's origin: a part, not a landscape. */
export const MAX_NOZZLE_OFFSET = 64;
/** Nozzle ids: like a port name (`in`, `tube-out`, `n2`), so they can be stored in `attach.port`. */
const NOZZLE_ID = /^[a-z0-9][a-z0-9_-]{0,47}$/i;
const NOZZLE_FIELDS = new Set(['at', 'facing', 'size', 'mouth', 'end', 'role', 'label']);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Problems with one nozzle (`[]` = valid). `where` prefixes each message. */
export function nozzleProblems(nozzle: unknown, where = 'nozzle'): string[] {
  if (!isObj(nozzle)) return [`${where} must be an object`];
  const out: string[] = [];
  for (const key of Object.keys(nozzle)) if (!NOZZLE_FIELDS.has(key)) out.push(`${where}.${key.slice(0, 40)} is not a nozzle field`);
  const at = nozzle.at;
  // Index explicitly: `every` skips holes, so `new Array(3)` would pass and resolve to NaN.
  if (!Array.isArray(at) || at.length !== 3 || ![0, 1, 2].every((i) => isFiniteNum(at[i]) && Math.abs(at[i]) <= MAX_NOZZLE_OFFSET)) {
    out.push(`${where}.at must be [x, y, z], finite, within +-${MAX_NOZZLE_OFFSET}`);
  }
  if (!NOZZLE_FACINGS.includes(nozzle.facing as NozzleFacing)) out.push(`${where}.facing must be one of ${NOZZLE_FACINGS.join(', ')}`);
  if (!isPipeSize(nozzle.size)) out.push(`${where}.size must be one of ${PIPE_SIZE_IDS.join(', ')}`);
  if (nozzle.mouth !== undefined && nozzle.mouth !== 'round' && nozzle.mouth !== 'rect') out.push(`${where}.mouth must be round or rect`);
  if (nozzle.end !== undefined && !NOZZLE_ENDS.includes(nozzle.end as NozzleEnd)) out.push(`${where}.end must be one of ${NOZZLE_ENDS.join(', ')}`);
  if (nozzle.role !== undefined && !NOZZLE_ROLES.includes(nozzle.role as NozzleRole)) out.push(`${where}.role must be one of ${NOZZLE_ROLES.join(', ')}`);
  if (nozzle.label !== undefined && (typeof nozzle.label !== 'string' || nozzle.label.length === 0 || nozzle.label.length > 80)) {
    out.push(`${where}.label must be a non-empty string of at most 80 characters`);
  }
  return out;
}

/** Problems with a nozzle map (`IsoPartDefinition.nozzles` or a `nozzlesOf` result). */
export function nozzleMapProblems(nozzles: unknown, where = 'nozzles'): string[] {
  if (!isObj(nozzles)) return [`${where} must be an object of named nozzles`];
  const out: string[] = [];
  for (const [id, nozzle] of Object.entries(nozzles)) {
    if (!NOZZLE_ID.test(id)) out.push(`${where}: "${id.slice(0, 48)}" is not a nozzle id (letters, digits, _ and -, max 48)`);
    out.push(...nozzleProblems(nozzle, `${where}.${id.slice(0, 48)}`));
  }
  return out;
}

/** World-space Y of a pipe axis for a size: pipes rest on the floor gap, so the axis rises with the radius. */
export function pipeAxisY(size: PipeSize = DEFAULT_PIPE_SIZE): number {
  return pipeWorldY(PIPE_SIZES[size].radius);
}

/**
 * The grid port a floor-routed pipe would use to reach this nozzle, or `null`
 * when no floor run can: the face points up or down, sits off a grid line, or
 * is not at the height a pipe of its size runs at (local 0 for a
 * `'pipe-axis'` part, `pipeAxisY(size)` otherwise; `pipeAxisY` of the part's
 * rendered pipe radius is what the router assumes today).
 *
 * The port node is the grid node behind the face: the face lies on the pipe
 * leaving that node in the port's heading, less than one cell out. This is
 * the rule `library-process` checked by hand for every authored port.
 *
 * `scale` is the part's `partScale(def)`: the face is compared where the
 * renderer draws it (`at * scale`), not where it is authored.
 */
export function gridPortOfNozzle(
  nozzle: IsoNozzle,
  origin: IsoPartDefinition['origin'] = 'floor',
  scale = 1,
): IsoPartPort | null {
  const dir = FACING_HEADING[nozzle.facing];
  if (!dir) return null;
  // Ports and pipe heights are world offsets from the part origin; `at` is in the model frame,
  // which the renderer scales uniformly about that origin (`partScale`).
  const s = validScale(scale);
  const [x, y, z] = nozzle.at.map((v) => v * s) as [number, number, number];
  const axisY = origin === 'pipe-axis' ? 0 : pipeAxisY(nozzle.size);
  if (Math.abs(y - axisY) > 1e-6) return null;
  const near = (v: number) => Math.abs(v - Math.round(v)) < 1e-6;
  // Along the heading, step back to the node at or behind the face; across it, the face must be on the line.
  const back = (v: number, sign: 1 | -1) => (near(v) ? Math.round(v) : sign > 0 ? Math.floor(v) : Math.ceil(v));
  let px: number;
  let py: number;
  if (dir === 'e' || dir === 'w') {
    if (!near(z)) return null;
    px = back(x, dir === 'e' ? 1 : -1);
    py = Math.round(z);
  } else {
    if (!near(x)) return null;
    px = Math.round(x);
    py = back(z, dir === 's' ? 1 : -1);
  }
  return { x: px + 0, y: py + 0, dir };
}

/**
 * Legacy grid port as a nozzle: a face at the port node, at the height a
 * default-size pipe runs at, facing its heading. What every part without
 * `nozzles` exposes through `partNozzles`. `scale` is the part's
 * `partScale(def)`, so the face resolves to the port node at any scale.
 */
export function nozzleOfGridPort(
  port: IsoPartPort,
  origin: IsoPartDefinition['origin'] = 'floor',
  scale = 1,
): IsoNozzle {
  // Ports are in grid (world) units; divide by the model scale so `nozzleWorld` lands back on them.
  const s = validScale(scale);
  const y = origin === 'pipe-axis' ? 0 : pipeAxisY(DEFAULT_PIPE_SIZE);
  return { at: [port.x / s, y / s, port.y / s], facing: HEADING_FACING[port.dir], size: DEFAULT_PIPE_SIZE };
}

/**
 * The nozzles of one placement, resolved per id in three layers, highest
 * first: `nozzlesOf(placement)` (parametric parts: a tank whose nozzles move
 * with its radius), the static `nozzles`, then each legacy grid port as a
 * DN50 nozzle at pipe height. So a `nozzlesOf` that returns only the nozzles
 * that move keeps the authored static ones (#394), and declaring nozzles for
 * some ports (or `nozzles: {}`) never hides the rest (#376). A legacy port on
 * the face of a declared nozzle with another id is the same connection under
 * an old name and is left out (#396; `portNozzleConflicts` rejects that in a
 * static definition). Never throws: a `nozzlesOf` that throws or returns an
 * invalid map is ignored.
 *
 * Without a `nozzlesOf` result the answer depends on the definition alone,
 * so it is cached per definition object (#402: snapping calls this on every
 * pointer move). Definitions are treated as immutable, like everywhere else
 * in the registry; the result is shared, so never mutate it.
 */
export function partNozzles(
  def: Pick<IsoPartDefinition, 'nozzles' | 'nozzlesOf' | 'ports' | 'portsOf' | 'origin' | 'scale'>,
  placement?: IsoPlacement,
): IsoNozzles {
  let computed: IsoNozzles | undefined;
  if (def.nozzlesOf && placement) {
    try {
      const result = def.nozzlesOf(placement);
      if (nozzleMapProblems(result).length === 0) computed = result;
    } catch {
      // Fall through: a broken nozzlesOf must not take the editor down.
    }
  }
  if (computed) return layerNozzles(def, computed);
  const hit = STATIC_NOZZLES.get(def);
  if (hit) return hit;
  const resolved = layerNozzles(def, undefined);
  STATIC_NOZZLES.set(def, resolved);
  return resolved;
}

/** `partNozzles` results for definitions without a `nozzlesOf` result, keyed by the definition object. */
const STATIC_NOZZLES = new WeakMap<object, IsoNozzles>();

/** The three layers of `partNozzles` over an already-resolved `nozzlesOf` result (or none). */
function layerNozzles(
  def: Pick<IsoPartDefinition, 'nozzles' | 'ports' | 'origin' | 'scale'>,
  computed: IsoNozzles | undefined,
): IsoNozzles {
  const s = partScale(def);
  const statics = def.nozzles ? Object.entries(def.nozzles).filter(([id]) => !hasOwn(computed, id)) : [];
  const declared = (id: string) => hasOwn(computed, id) || hasOwn(def.nozzles, id);
  // The placement's own ports when the part sizes them per placement (`portsOf`: a built-in tank's radius /
  // preset), so nozzles sit where routing attaches (holodeck#228 review).
  const portMap = placement ? placementPorts(def, placement) : def.ports;
  const ports = Object.entries(portMap ?? {}).filter(([id]) => !declared(id));
  // Fast path: one layer only, return it as is (callers may compare by identity).
  if (ports.length === 0 && statics.length === 0) return computed ?? {};
  if (ports.length === 0 && !computed && def.nozzles) return def.nozzles;
  const out: Record<string, IsoNozzle> = { ...computed };
  for (const [id, nozzle] of statics) setOwn(out, id, nozzle);
  const taken = Object.values(out);
  for (const [id, port] of ports) {
    if (!isGridPort(port)) continue;
    // The port's own face, built once and compared with every declared nozzle (#402).
    const face = nozzleOfGridPort(port, def.origin, s);
    if (taken.some((n) => sameFace(n, port, def.origin, s, face))) continue;
    setOwn(out, id, face);
  }
  return out;
}

/**
 * The grid port a nozzle implies for this part: `gridPortOfNozzle`, except
 * that inline (`'pipe-axis'`) parts keep their coincident centre ports.
 */
function impliedPort(nozzle: IsoNozzle, origin: IsoPartDefinition['origin'], scale: number): IsoPartPort | null {
  const derived = gridPortOfNozzle(nozzle, origin, scale);
  if (!derived) return null;
  return origin === 'pipe-axis' ? { x: 0, y: 0, dir: derived.dir } : derived;
}

function samePort(a: IsoPartPort, b: IsoPartPort): boolean {
  return a.x === b.x && a.y === b.y && a.dir === b.dir;
}

/**
 * Whether a legacy port is the same face as a nozzle: the face `partNozzles`
 * would make of the port (`nozzleOfGridPort`) has the nozzle's facing and,
 * as drawn (scaled), its position within 1e-6. Not the grid projection: a
 * flange at x 0.75 and a port at node 0 heading east share a grid port but are
 * different faces. Inline (`'pipe-axis'`) parts keep their explicit rule: a
 * centre port is the through-pipe end of the inline nozzle with its heading.
 */
function sameFace(
  nozzle: unknown,
  port: IsoPartPort,
  origin: IsoPartDefinition['origin'],
  scale: number,
  legacy: IsoNozzle = nozzleOfGridPort(port, origin, scale),
): boolean {
  if (!isObj(nozzle) || !Array.isArray(nozzle.at)) return false;
  const n = nozzle as unknown as IsoNozzle;
  if (origin === 'pipe-axis') {
    const implied = impliedPort(n, origin, scale);
    return !!implied && samePort(implied, port);
  }
  if (legacy.facing !== n.facing) return false;
  return [0, 1, 2].every((i) => Math.abs((n.at[i]! - legacy.at[i]!) * scale) < 1e-6);
}

/** Own data property, even for `__proto__` (a JSON part package can declare that id; #395). */
function setOwn<T>(obj: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(obj, key, { value, enumerable: true, writable: true, configurable: true });
}

/**
 * Declared grid ports that contradict a nozzle of the same id (`[]` = none).
 * A port may exist without a nozzle (legacy) and a nozzle without a port (not
 * floor-routable), but where both exist the port must be the one the nozzle
 * implies, or snapping and routing would disagree. Inline (`'pipe-axis'`)
 * parts keep their coincident centre ports: the pipe runs through the body,
 * so an inline nozzle's port is the body centre with the nozzle's heading.
 */
export function portNozzleConflicts(
  def: Pick<IsoPartDefinition, 'nozzles' | 'ports' | 'origin' | 'scale'>,
): string[] {
  const out: string[] = [];
  const s = partScale(def);
  for (const [id, port] of Object.entries(def.ports ?? {})) {
    // Own keys only: a port named `constructor` must not meet Object.prototype.constructor.
    const nozzle = hasOwn(def.nozzles, id) ? def.nozzles[id] : undefined;
    if (!nozzle) continue;
    // Callable on unchecked data (`partConnectionProblems`): report a malformed port, never throw.
    // Never format or compute with an unchecked port: `{ toString: null }` throws on both.
    if (!isGridPort(port)) {
      out.push(`ports.${id.slice(0, 48)} must be { x, y, dir } with finite x, y and dir n, e, s or w`);
      continue;
    }
    // A malformed nozzle is `nozzleMapProblems`' to describe; here it only must not throw (#400).
    if (nozzleProblems(nozzle).length > 0) {
      out.push(`ports.${id.slice(0, 48)}: nozzle ${id.slice(0, 48)} is not a valid nozzle`);
      continue;
    }
    const expected = impliedPort(nozzle, def.origin, s);
    if (!expected) {
      out.push(`ports.${id}: nozzle ${id} cannot be reached by a floor pipe (facing ${nozzle.facing}, at ${nozzle.at.join(', ')})`);
      continue;
    }
    if (!samePort(port as IsoPartPort, expected)) {
      out.push(`ports.${id} is (${port.x}, ${port.y}, ${port.dir}) but nozzle ${id} implies (${expected.x}, ${expected.y}, ${expected.dir})`);
    }
  }
  // #396: a port with no nozzle of its id on the face of a nozzle with another id is one connection under two names.
  const nozzles = Object.entries(def.nozzles ?? {}).filter(([, n]) => nozzleProblems(n).length === 0);
  for (const [id, port] of Object.entries(def.ports ?? {})) {
    // Malformed ports are `isIsoPartDefinition`'s to reject; here they are only skipped (GPT review of #411).
    if (hasOwn(def.nozzles, id) || nozzles.length === 0 || !isGridPort(port)) continue;
    const face = nozzleOfGridPort(port, def.origin, s);
    const twin = nozzles.find(([, n]) => sameFace(n, port as IsoPartPort, def.origin, s, face));
    if (twin) out.push(`ports.${id.slice(0, 48)} is on the face of nozzle ${twin[0]}: give the port the nozzle's id, or drop it`);
  }
  return out;
}

/** A nozzle resolved into world space for one placement. */
export interface NozzleWorld {
  id: string;
  /** Mating-face centre, world units. */
  position: [number, number, number];
  /** Unit vector pointing out of the face (a connecting pipe leaves along it). */
  direction: [number, number, number];
  size: PipeSize;
  nozzle: IsoNozzle;
}

/**
 * Where a nozzle is in the world for one placement: the same transform the
 * renderer applies to the part (`GlbPart`): cell centre, origin height
 * (`partOriginY`, incl. `pipe-axis` lift and `heightParam`), uniform `scale`,
 * then yaw about +Y. The one function snapping, routing and pipe drawing are
 * to use to find a face (not wired yet; see the file header).
 */
export function nozzleWorld(
  def: Pick<IsoPartDefinition, 'origin' | 'heightParam' | 'scale'>,
  placement: Pick<IsoPlacement, 'x' | 'y' | 'rotation'>,
  id: string,
  nozzle: IsoNozzle,
  params: Readonly<Record<string, unknown>> = {},
  pipeRadius?: number,
): NozzleWorld {
  const [wx, , wz] = gridToWorld(placement.x, placement.y);
  const baseY = partOriginY(def, pipeRadius, params);
  const s = partScale(def);
  const yaw = placement.rotation ?? 0;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  // three.js yaw about +Y: x' = x cos + z sin, z' = -x sin + z cos (routing/grid.ts rotateOffset).
  const rot = ([x, y, z]: readonly [number, number, number]): [number, number, number] => [
    clean(x * cos + z * sin),
    clean(y),
    clean(-x * sin + z * cos),
  ];
  const [lx, ly, lz] = rot([nozzle.at[0] * s, nozzle.at[1] * s, nozzle.at[2] * s]);
  return {
    id,
    position: [clean(wx + lx), clean(baseY + ly), clean(wz + lz)],
    direction: rot(FACING_VECTOR[nozzle.facing]),
    size: nozzle.size,
    nozzle,
  };
}

/**
 * Every nozzle of a placement in world space (`partNozzles` + `nozzleWorld`).
 * `params` defaults to `resolveParams(def, placement)` (spec defaults under
 * the placement's own values), the same values the renderer gets, so a
 * mounted instrument whose height param is left at its default resolves at
 * that height. Pass `resolveParams(def, placement, metrics)` when live metrics
 * can move the part, and the scene's tuned pipe radius (`mergeFittingParams(
 * tuning.fittings).pipeRadius`) when it is not the default, as `GlbPart` does.
 */
export function placementNozzlesWorld(
  def: Pick<IsoPartDefinition, 'nozzles' | 'nozzlesOf' | 'ports' | 'origin' | 'heightParam' | 'scale'> &
    Partial<Pick<IsoPartDefinition, 'params'>>,
  placement: IsoPlacement,
  params: Readonly<Record<string, unknown>> = resolveParams({ params: def.params ?? {} }, placement),
  pipeRadius?: number,
): NozzleWorld[] {
  return Object.entries(partNozzles(def, placement)).map(([id, n]) => nozzleWorld(def, placement, id, n, params, pipeRadius));
}

/** A grid port this module can compute with: finite numeric `x` / `y` and a compass `dir`. */
function isGridPort(port: unknown): port is IsoPartPort {
  // `typeof` first: `hasOwnProperty` coerces its key, and `{ toString: null }` throws on that.
  return isObj(port) && isFiniteNum(port.x) && isFiniteNum(port.y) && typeof port.dir === 'string' && hasOwn(HEADING_FACING, port.dir);
}

/** `scale` if finite and positive, else 1 (same rule as `partScale`). */
function validScale(scale: number): number {
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

function hasOwn<T extends object>(obj: T | undefined, key: string): obj is T {
  return obj !== undefined && Object.prototype.hasOwnProperty.call(obj, key);
}

/** Round away float noise from the yaw (cos(pi/2) = 6e-17) so faces compare exactly on the grid. */
function clean(v: number): number {
  const r = Math.round(v * 1e9) / 1e9;
  return r === 0 ? 0 : r;
}
