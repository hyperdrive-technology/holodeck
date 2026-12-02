/**
 * Discrete-part physics contract (docs/DISCRETE_SIM.md §3).
 *
 * A part that simulates contributes a `holodeck.physics.part` with the same id
 * as its `holodeck.iso.part` (the iso part draws it; this one gives it a body
 * and a behaviour). The shape is borrowed from Open Industry Project's Part
 * SDK (`packages/part-sdk/index.d.ts`, MIT): colliders declared in the part's
 * local frame (+X = working direction), `step(ctx)` every fixed tick with a
 * constant `dt`, `simTime`, a seeded `rng()`, `setSurfaceSpeed`, `sense`,
 * `zone` / `spawn` / `despawn`, and `output`. PLC concepts (tags, comms,
 * `tagDriven`) are deliberately left out: inputs are ordinary part params,
 * bindable to any provider, and outputs leave through the `holodeck.physics`
 * provider (provider.ts).
 *
 * `PhysicsScene` turns a scene's placements into a `SimWorld` setup.
 */

import type { Contribution, ContributionKind, SignalValue } from '@holodeck/sdk';
import { approach, localToWorld, rotateYaw, type Vec3 } from './math';
import type { BeamReading, SimWorld } from './world';

export const PHYSICS_PART_KIND = 'holodeck.physics.part';

/** One editor grid cell in metres, and the half-cell offset of `gridToWorld` (mirrors editor-2.5d-react `src/iso/grid.ts`). */
export const GRID_CELL_METRES = 1;

export interface PhysicsOutputSpec {
  type: 'boolean' | 'number' | 'string';
  label: string;
  unit?: string;
}

/** A conveyor end in the part's local frame: where it is and which way it faces (yaw, 0 = local +X). */
export interface PartEnd {
  at: Vec3;
  heading: number;
}

export interface PhysicsPartDefinition extends Contribution {
  /** Same id as the part's `holodeck.iso.part`, e.g. `discrete:belt-conveyor`. */
  id: string;
  label: string;
  /**
   * Params read every tick (live, bindable). A change to any OTHER param
   * changes the part's shape, so hosts rebuild the world (`physicsSceneKey`).
   */
  inputs?: readonly string[];
  /** Values the part publishes with `ctx.output` (source `<placementId>.<name>`). */
  outputs?: Readonly<Record<string, PhysicsOutputSpec>>;
  /** Conveying ends (local frame) for end-to-end snapping and seam checks. */
  ends?(params: Readonly<Record<string, unknown>>): Record<string, PartEnd>;
  /** Called once per placement on every world build. Declare colliders; return the behaviour. */
  build(ctx: PartBuildContext): PartBehaviour | void;
}

export interface PartBoxSpec {
  /** Full extents (m). */
  size: Vec3;
  /** Centre in the part's local frame. */
  center: Vec3;
  friction?: number;
  sensor?: boolean;
  enabled?: boolean;
  /** A conveying surface (belt / roller deck) with this friction (`BELT_FRICTION`, `ROLLER_FRICTION`). */
  conveys?: { friction?: number };
  /** Edge radius (`StaticBoxSpec.rounding`). */
  rounding?: number;
}

export interface PartBuildContext {
  /** Placement id. */
  id: string;
  params: Readonly<Record<string, unknown>>;
  /** World position of the placement origin (floor level). */
  origin: Vec3;
  /** Yaw (radians about +Y). */
  yaw: number;
  toWorld(local: Vec3): Vec3;
  /** Add a static box collider named `name` (unique per part). */
  addBox(name: string, spec: PartBoxSpec): void;
  /** The world (escape hatch for parts the helpers don't cover). */
  world: SimWorld;
}

export interface PartSpawnSpec {
  size: Vec3;
  /** Centre in the part's local frame. */
  center: Vec3;
  /** Yaw relative to the part. */
  yaw?: number;
  mass?: number;
  friction?: number;
  color?: string;
}

export interface PartStepContext {
  id: string;
  dt: number;
  tick: number;
  simTime: number;
  /** Current params (static params + live values, resolved by the host). */
  params: Readonly<Record<string, unknown>>;
  /** Deterministic [0, 1) stream, seeded from the placement id. */
  rng(): number;
  approach(current: number, target: number, maxDelta: number): number;
  toWorld(local: Vec3): Vec3;
  /** Drive a `conveys` box along the part's local +X at `speed` m/s (negative = reverse). */
  setSurfaceSpeed(box: string, speed: number): void;
  setEnabled(box: string, enabled: boolean): void;
  isEnabled(box: string): boolean;
  /** Cast a beam between two local points; cartons only. */
  sense(beam: { from: Vec3; to: Vec3 }): BeamReading;
  /** Ids of cartons whose centre is inside a local box. */
  zone(box: { center: Vec3; size: Vec3 }): string[];
  /** True when no carton overlaps a local box. */
  isClear(box: { center: Vec3; size: Vec3 }): boolean;
  /** Spawn a carton; returns its id, or null when its space is occupied. */
  spawn(spec: PartSpawnSpec): string | null;
  /** Remove cartons; returns how many existed. */
  despawn(ids: readonly string[]): number;
  /** Publish a value (`<placementId>.<name>`). Only declared outputs are accepted. */
  output(name: string, value: SignalValue): void;
}

export interface PartBehaviour {
  /** Every fixed tick, before the physics step. */
  step?(ctx: PartStepContext): void;
}

/** Placement fields physics reads (structurally an editor `IsoPlacement`). */
export interface PhysicsPlacement {
  id: string;
  object: string;
  x: number;
  y: number;
  rotation?: number;
  params?: Record<string, unknown>;
}

/** Identity helper with type checking, like OIP's `definePart`. */
export function definePhysicsPart(def: PhysicsPartDefinition): PhysicsPartDefinition {
  return def;
}

export function isPhysicsPartDefinition(item: unknown): item is PhysicsPartDefinition {
  if (typeof item !== 'object' || item === null) return false;
  const d = item as Record<string, unknown>;
  if (typeof d.id !== 'string' || d.id.length === 0 || typeof d.label !== 'string') return false;
  if (typeof d.build !== 'function') return false;
  if (d.ends !== undefined && typeof d.ends !== 'function') return false;
  if (d.inputs !== undefined && !(Array.isArray(d.inputs) && d.inputs.every((s) => typeof s === 'string'))) return false;
  if (d.outputs !== undefined) {
    if (typeof d.outputs !== 'object' || d.outputs === null) return false;
    for (const spec of Object.values(d.outputs)) {
      const o = spec as Record<string, unknown>;
      if (typeof o !== 'object' || o === null || !['boolean', 'number', 'string'].includes(o.type as string) || typeof o.label !== 'string') return false;
    }
  }
  return true;
}

/** Contribution kind for hosts to register (`registry.registerKind(PHYSICS_PART_KIND_DEF)`). */
export const PHYSICS_PART_KIND_DEF: ContributionKind<PhysicsPartDefinition> = {
  kind: PHYSICS_PART_KIND,
  validate: isPhysicsPartDefinition,
};

/** World origin of a placement (grid -> world, `gridToWorld` in the editor). */
export function placementOrigin(p: Pick<PhysicsPlacement, 'x' | 'y'>): Vec3 {
  const half = GRID_CELL_METRES / 2;
  return { x: p.x * GRID_CELL_METRES + half, y: 0, z: p.y * GRID_CELL_METRES + half };
}

/** A part's ends in world space (empty when the part declares none). */
export function worldEnds(
  placement: PhysicsPlacement,
  def: Pick<PhysicsPartDefinition, 'ends'> | undefined,
  params: Readonly<Record<string, unknown>>,
): Record<string, PartEnd> {
  const ends = def?.ends?.(params) ?? {};
  const origin = placementOrigin(placement);
  const yaw = placement.rotation ?? 0;
  const out: Record<string, PartEnd> = {};
  for (const [name, end] of Object.entries(ends)) {
    out[name] = { at: localToWorld(origin, yaw, end.at), heading: end.heading + yaw };
  }
  return out;
}

export type ParamsOf = (placement: PhysicsPlacement) => Readonly<Record<string, unknown>>;
export type PartLookup = (partId: string) => PhysicsPartDefinition | undefined;

/**
 * Structural key of the simulated part of a scene: placements of physics
 * parts with their pose and every NON-input param. Equal keys = the world can
 * keep running; a new key = rebuild. Live inputs never change it.
 */
export function physicsSceneKey(placements: readonly PhysicsPlacement[], part: PartLookup, paramsOf: ParamsOf): string {
  const rows = placements
    .filter((p) => part(p.object))
    .map((p) => {
      const inputs = new Set(part(p.object)!.inputs ?? []);
      const params = paramsOf(p);
      const shape = Object.keys(params)
        .filter((k) => !inputs.has(k))
        .sort()
        .map((k) => [k, params[k]]);
      return [p.id, p.object, p.x, p.y, p.rotation ?? 0, shape];
    })
    .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0));
  return JSON.stringify(rows);
}

export interface OutputChange {
  placementId: string;
  name: string;
  value: SignalValue;
}

interface Instance {
  placement: PhysicsPlacement;
  def: PhysicsPartDefinition;
  behaviour: PartBehaviour | void;
  boxes: Map<string, string>;
  ctx: PartStepContext;
  params: Readonly<Record<string, unknown>>;
}

/**
 * The simulated part of a scene. Pass `scene.setup` as `SimWorldOptions.setup`.
 * On every build it instantiates each placement's physics part (in id order,
 * for determinism), then runs their behaviours before each physics step and
 * reports output changes to subscribers (the `holodeck.physics` provider).
 */
export class PhysicsScene {
  private readonly placements: readonly PhysicsPlacement[];
  private readonly part: PartLookup;
  private paramsOf: ParamsOf;
  private readonly values = new Map<string, Record<string, SignalValue>>();
  private readonly listeners = new Set<(changes: readonly OutputChange[]) => void>();
  private instances: Instance[] = [];

  constructor(options: { placements: readonly PhysicsPlacement[]; part: PartLookup; params: ParamsOf }) {
    this.placements = [...options.placements].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    this.part = options.part;
    this.paramsOf = options.params;
  }

  /** The params source, read on every build and tick (hosts swap it as live values arrive). */
  setParams(paramsOf: ParamsOf): void {
    this.paramsOf = paramsOf;
  }

  /** Placement ids that simulate (have a physics part), in build order. */
  get partIds(): string[] {
    return this.instances.map((i) => i.placement.id);
  }

  /** Current outputs of one placement. */
  outputsOf(placementId: string): Readonly<Record<string, SignalValue>> | undefined {
    return this.values.get(placementId);
  }

  /** Every `<placementId>.<name>` source with its value and declared spec. */
  sources(): Array<{ source: string; value: SignalValue; spec: PhysicsOutputSpec; placementId: string; name: string }> {
    return this.instances.flatMap((i) =>
      Object.entries(i.def.outputs ?? {}).map(([name, spec]) => ({
        source: `${i.placement.id}.${name}`,
        value: this.values.get(i.placement.id)?.[name] ?? null,
        spec,
        placementId: i.placement.id,
        name,
      })),
    );
  }

  /** Value of `<placementId>.<name>`, or undefined when no such output is declared. */
  read(source: string): SignalValue | undefined {
    const dot = source.lastIndexOf('.');
    if (dot <= 0) return undefined;
    const placementId = source.slice(0, dot);
    const name = source.slice(dot + 1);
    const inst = this.instances.find((i) => i.placement.id === placementId);
    if (!inst || !inst.def.outputs?.[name]) return undefined;
    return this.values.get(placementId)?.[name] ?? null;
  }

  /** Output changes after each tick that changed something (also once after a build, for reset values). */
  subscribe(listener: (changes: readonly OutputChange[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** `SimWorldOptions.setup`. Arrow so it can be passed unbound. */
  setup = (world: SimWorld): void => {
    const previous = new Map(this.values);
    this.values.clear();
    this.instances = [];
    let pending: OutputChange[] = [];
    for (const placement of this.placements) {
      const def = this.part(placement.object);
      if (!def) continue;
      const params = this.paramsOf(placement);
      const origin = placementOrigin(placement);
      const yaw = placement.rotation ?? 0;
      const boxes = new Map<string, string>();
      const toWorld = (local: Vec3) => localToWorld(origin, yaw, local);
      const boxId = (name: string) => {
        const id = boxes.get(name);
        if (!id) throw new Error(`physics part "${def.id}" (${placement.id}) has no box "${name}"`);
        return id;
      };
      const outputs: Record<string, SignalValue> = {};
      for (const [name, spec] of Object.entries(def.outputs ?? {})) outputs[name] = spec.type === 'boolean' ? false : spec.type === 'number' ? 0 : '';
      this.values.set(placement.id, outputs);
      const rng = seededRandom(placement.id);
      const instance: Instance = { placement, def, behaviour: undefined, boxes, params, ctx: undefined as unknown as PartStepContext };
      instance.ctx = {
        id: placement.id,
        get dt() {
          return world.dt;
        },
        get tick() {
          return world.tick;
        },
        get simTime() {
          return world.simTime;
        },
        get params() {
          return instance.params;
        },
        rng,
        approach,
        toWorld,
        setSurfaceSpeed: (box, speed) => {
          const v = rotateYaw({ x: Number.isFinite(speed) ? speed : 0, y: 0, z: 0 }, yaw);
          world.setSurfaceVelocity(boxId(box), v);
        },
        setEnabled: (box, enabled) => world.setStaticEnabled(boxId(box), enabled),
        isEnabled: (box) => world.isStaticEnabled(boxId(box)),
        sense: ({ from, to }) => {
          const a = toWorld(from);
          const b = toWorld(to);
          const d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
          return world.castBeam(a, d, Math.hypot(d.x, d.y, d.z));
        },
        zone: ({ center, size }) => world.cargoInBox(toWorld(center), size, yaw),
        isClear: ({ center, size }) => world.isBoxClearOfCargo(toWorld(center), size, yaw),
        spawn: (spec) => {
          const center = toWorld(spec.center);
          const cargoYaw = yaw + (spec.yaw ?? 0);
          if (!world.isBoxClearOfCargo(center, spec.size, cargoYaw)) return null;
          return world.spawnCargo({ size: spec.size, position: center, yaw: cargoYaw, mass: spec.mass, friction: spec.friction, color: spec.color, tag: placement.id });
        },
        despawn: (ids) => ids.reduce((n, id) => n + (world.removeCargo(id) ? 1 : 0), 0),
        output: (name, value) => {
          if (!def.outputs?.[name]) throw new Error(`physics part "${def.id}" has no output "${name}"`);
          if (Object.is(outputs[name], value)) return;
          outputs[name] = value;
          pending.push({ placementId: placement.id, name, value });
        },
      };
      instance.behaviour = def.build({
        id: placement.id,
        params,
        origin,
        yaw,
        toWorld,
        world,
        addBox: (name, spec) => {
          if (boxes.has(name)) throw new Error(`physics part "${def.id}" (${placement.id}) declares box "${name}" twice`);
          const id = `${placement.id}/${name}`;
          world.addStaticBox({
            id,
            size: spec.size,
            position: toWorld(spec.center),
            yaw,
            friction: spec.friction,
            sensor: spec.sensor,
            enabled: spec.enabled,
            rounding: spec.rounding,
          });
          if (spec.conveys) world.setSurface(id, { x: 0, y: 0, z: 0 }, spec.conveys.friction);
          boxes.set(name, id);
        },
      });
      this.instances.push(instance);
    }
    // Values that differ from before the rebuild (a reset zeroes counters).
    const resetChanges: OutputChange[] = [];
    for (const [placementId, outputs] of this.values) {
      for (const [name, value] of Object.entries(outputs)) {
        if (!Object.is(previous.get(placementId)?.[name], value)) resetChanges.push({ placementId, name, value });
      }
    }
    if (resetChanges.length) queueMicrotask(() => this.emit(resetChanges));
    world.onBeforeStep(() => {
      for (const instance of this.instances) {
        instance.params = this.paramsOf(instance.placement);
        instance.behaviour?.step?.(instance.ctx);
      }
      if (pending.length) {
        const changes = pending;
        pending = [];
        this.emit(changes);
      }
    });
  };

  private emit(changes: readonly OutputChange[]): void {
    for (const listener of [...this.listeners]) listener(changes);
  }
}

/** mulberry32 seeded by a FNV-1a hash of `key`: deterministic per placement id. */
export function seededRandom(key: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Number param with a fallback for missing / non-finite values. */
export function num(params: Readonly<Record<string, unknown>>, key: string, fallback: number): number {
  const v = params[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/** Boolean param: only a real boolean counts. */
export function bool(params: Readonly<Record<string, unknown>>, key: string, fallback: boolean): boolean {
  const v = params[key];
  return typeof v === 'boolean' ? v : fallback;
}
