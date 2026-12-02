/**
 * `SimWorld`: a deterministic fixed-step Rapier world for discrete parts
 * (docs/DISCRETE_SIM.md). Renderer-free: it exchanges plain data, so the same
 * class runs in Node tests, on the main thread under `<PhysicsLayer>`, and
 * later in a Worker.
 *
 * Lifecycle
 * - `SimWorld.create({ setup })` loads Rapier, builds the floor, then calls
 *   `setup(world)` to add colliders, cargo and step hooks.
 * - `step()` advances exactly one fixed tick: before-step hooks, the Rapier
 *   step, culling cargo that fell off the world, after-step hooks.
 * - `pause()` / `resume()` gate `advance(seconds)` (the frame-driven path);
 *   `stepOnce()` runs one tick while paused.
 * - `reset()` frees the Rapier world and rebuilds it from scratch with the same
 *   `setup`, so a reset run is bit-identical to the first run.
 *
 * Determinism rules (tested in world.test.ts): fixed `dt`, one Rapier step per
 * tick, bodies created in call order, ids from counters (never time or
 * `Math.random`), and no wall-clock reads anywhere in a tick.
 */

import type { Collider, RigidBody, World } from '@dimforge/rapier3d-deterministic-compat';
import { FIXED_DT, FixedStepClock } from './clock';
import { isFiniteVec3, yawQuat, type Quat, type Vec3 } from './math';
import { loadRapier, type RapierModule } from './rapier';

export const GRAVITY = 9.81;

/** Carton defaults (OIP `src/core/types/base.ts`: BOX_FRICTION 0.5, restitution 0; box-spawner 10 kg). */
export const CARGO_DEFAULTS = Object.freeze({ mass: 10, friction: 0.5, restitution: 0 });

/** Floor friction (OIP `bodyFactory.ts`: ground and plain solids 0.6). */
export const FLOOR_FRICTION = 0.6;

/** Cargo whose centre drops below this world Y is removed (OIP `CULL_Y`). */
export const DEFAULT_CULL_Y = -5;

/** Rounded carton edges (m), capped to a tenth of the smallest half extent: carries cartons over butted seams. */
const CARGO_EDGE_RADIUS = 0.005;

export interface SimWorldOptions {
  /** Fixed tick in seconds. Default `FIXED_DT` (1/60). */
  dt?: number;
  /** Gravity magnitude along -Y (m/s²). Default 9.81. */
  gravity?: number;
  /** Static floor at `y` (top face), `halfExtent` metres each way. `false` = none. Default y 0, 200 m. */
  floor?: { y?: number; halfExtent?: number; friction?: number } | false;
  /** Cull cargo below this Y. Default -5. */
  cullY?: number;
  /** Ticks one frame may run in `advance` before the backlog is shed. Default 4. */
  maxCatchUpTicks?: number;
  /** Builds the scene; runs on create and again on every `reset()`. */
  setup?: (world: SimWorld) => void;
}

/** A static (fixed) box: decks, frames, stops. Sizes are full extents. */
export interface StaticBoxSpec {
  /** Unique within the world, e.g. `belt1/deck`. */
  id: string;
  size: Vec3;
  /** World centre. */
  position: Vec3;
  yaw?: number;
  friction?: number;
  restitution?: number;
  /** Sensor colliders detect overlaps but never push. */
  sensor?: boolean;
  /** Start disabled (e.g. a lowered blade). Default true. */
  enabled?: boolean;
}

/** A carton (dynamic box). Sizes are full extents in metres. */
export interface CargoSpec {
  size: Vec3;
  /** World centre. */
  position: Vec3;
  yaw?: number;
  /** kg. Default 10. */
  mass?: number;
  friction?: number;
  /** Display colour (`#rrggbb`); the renderer's default when absent. */
  color?: string;
  /** Free-form label carried for sensors / despawn stats (e.g. the spawner id). */
  tag?: string;
}

export interface CargoState {
  id: string;
  position: Vec3;
  quaternion: Quat;
  linvel: Vec3;
  size: Vec3;
  mass: number;
  color?: string;
  tag?: string;
  /** Tick the cargo was spawned on. */
  spawnTick: number;
}

/** Floats per cargo in `writePoses`: position (3), quaternion (4), size (3). */
export const POSE_STRIDE = 10;

export type StepHook = (world: SimWorld) => void;

/** What `subscribe` listeners can render: changes on pause/resume/reset/stepOnce, never per tick. */
export interface SimStatus {
  paused: boolean;
  /** Bumps on every reset (a new scene build). */
  generation: number;
}

interface CargoEntry {
  id: string;
  body: RigidBody;
  collider: Collider;
  size: Vec3;
  mass: number;
  color?: string;
  tag?: string;
  spawnTick: number;
}

interface StaticEntry {
  id: string;
  body: RigidBody;
  collider: Collider;
  spec: StaticBoxSpec;
}

export class SimWorld {
  readonly dt: number;
  readonly rapier: RapierModule;
  private readonly options: SimWorldOptions;
  private readonly clock: FixedStepClock;
  private world!: World;
  private tickCount = 0;
  private cargoSeq = 0;
  private readonly cargoById = new Map<string, CargoEntry>();
  private readonly cargoByCollider = new Map<number, CargoEntry>();
  private readonly staticById = new Map<string, StaticEntry>();
  private readonly beforeHooks: StepHook[] = [];
  private readonly afterHooks: StepHook[] = [];
  private readonly listeners = new Set<() => void>();
  private status: SimStatus = { paused: false, generation: 0 };
  private disposed = false;
  private building = false;

  /** Load Rapier (once per process) and build a world. */
  static async create(options: SimWorldOptions = {}): Promise<SimWorld> {
    const rapier = await loadRapier();
    return new SimWorld(rapier, options);
  }

  /** Synchronous constructor for callers that already hold the Rapier module (`loadRapier()`). */
  constructor(rapier: RapierModule, options: SimWorldOptions = {}) {
    this.rapier = rapier;
    this.options = options;
    this.dt = options.dt ?? FIXED_DT;
    if (!(this.dt > 0) || !Number.isFinite(this.dt)) throw new RangeError(`SimWorld: dt must be a positive number, got ${this.dt}`);
    this.clock = new FixedStepClock(this.dt, options.maxCatchUpTicks);
    this.build();
  }

  // ---------------------------------------------------------------- lifecycle

  /** Fixed ticks run since the last build. */
  get tick(): number {
    return this.tickCount;
  }

  /** Simulated seconds since the last build (`tick * dt`). */
  get simTime(): number {
    return this.tickCount * this.dt;
  }

  get paused(): boolean {
    return this.status.paused;
  }

  /** The underlying Rapier world, for extensions (conveyor drive, sensors). Replaced on `reset()`. */
  get raw(): World {
    this.assertLive();
    return this.world;
  }

  /** Run exactly one fixed tick (ignores `paused`; that gates `advance`). */
  step(): void {
    this.assertLive();
    if (this.building) throw new Error('SimWorld.step: cannot step from inside setup');
    for (const hook of this.beforeHooks) hook(this);
    this.world.step();
    this.tickCount += 1;
    this.cullFallen();
    for (const hook of this.afterHooks) hook(this);
  }

  /** Run `n` ticks (headless harnesses, tests). */
  stepN(n: number): void {
    if (!Number.isInteger(n) || n < 0) throw new RangeError(`SimWorld.stepN: n must be a non-negative integer, got ${n}`);
    for (let i = 0; i < n; i += 1) this.step();
  }

  /**
   * Frame-driven advance: banks `seconds` of wall time and runs the fixed ticks
   * that are due (none while paused). Returns the number of ticks run.
   */
  advance(seconds: number): number {
    if (this.status.paused || this.disposed) return 0;
    const due = this.clock.advance(seconds);
    for (let i = 0; i < due; i += 1) this.step();
    return due;
  }

  pause(): void {
    this.setStatus({ paused: true });
  }

  resume(): void {
    this.clock.reset(); // time spent paused is not owed
    this.setStatus({ paused: false });
  }

  /** One tick while paused (the "step" button). Pauses first if running. */
  stepOnce(): void {
    if (!this.status.paused) this.pause();
    this.step();
    this.emit();
  }

  /** Free the world and rebuild it from `setup`. Keeps the paused state. */
  reset(): void {
    this.assertLive();
    this.teardown();
    this.build();
    this.setStatus({ generation: this.status.generation + 1 });
  }

  /** Free Rapier memory. The world is unusable afterwards; idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.teardown();
    this.disposed = true;
    this.listeners.clear();
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  // ------------------------------------------------------------ subscriptions

  /** `useSyncExternalStore`-shaped: notified on pause/resume/reset/stepOnce, not per tick. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getStatus = (): SimStatus => this.status;

  /** Run `hook` before every Rapier step. Hooks run in registration order; cleared on reset. */
  onBeforeStep(hook: StepHook): () => void {
    return addHook(this.beforeHooks, hook);
  }

  /** Run `hook` after every Rapier step (sensors read here). Cleared on reset. */
  onAfterStep(hook: StepHook): () => void {
    return addHook(this.afterHooks, hook);
  }

  // ------------------------------------------------------------- static boxes

  /** Add a fixed box collider. Throws on a duplicate id or non-finite geometry. */
  addStaticBox(spec: StaticBoxSpec): void {
    this.assertLive();
    if (this.staticById.has(spec.id)) throw new Error(`SimWorld.addStaticBox: duplicate id "${spec.id}"`);
    assertBox(spec.size, spec.position, `static box "${spec.id}"`);
    const R = this.rapier;
    const body = this.world.createRigidBody(
      R.RigidBodyDesc.fixed()
        .setTranslation(spec.position.x, spec.position.y, spec.position.z)
        .setRotation(yawQuat(spec.yaw ?? 0)),
    );
    const desc = R.ColliderDesc.cuboid(spec.size.x / 2, spec.size.y / 2, spec.size.z / 2)
      .setFriction(spec.friction ?? FLOOR_FRICTION)
      .setRestitution(spec.restitution ?? 0)
      .setSensor(spec.sensor ?? false)
      .setEnabled(spec.enabled ?? true);
    const collider = this.world.createCollider(desc, body);
    this.staticById.set(spec.id, { id: spec.id, body, collider, spec });
  }

  /** The Rapier collider of a static box (extensions: conveyor drive, sensors). */
  staticCollider(id: string): Collider | undefined {
    return this.staticById.get(id)?.collider;
  }

  staticIds(): string[] {
    return [...this.staticById.keys()];
  }

  /** Enable / disable a static box (a blade stop rising and dropping). Wakes nearby cargo. */
  setStaticEnabled(id: string, enabled: boolean): void {
    const entry = this.staticById.get(id);
    if (!entry) throw new Error(`SimWorld.setStaticEnabled: no static box "${id}"`);
    if (entry.collider.isEnabled() === enabled) return;
    entry.collider.setEnabled(enabled);
    // Resting cartons sleep; a removed obstacle must wake them or they hang in place.
    for (const cargo of this.cargoById.values()) cargo.body.wakeUp();
  }

  isStaticEnabled(id: string): boolean {
    const entry = this.staticById.get(id);
    if (!entry) throw new Error(`SimWorld.isStaticEnabled: no static box "${id}"`);
    return entry.collider.isEnabled();
  }

  // -------------------------------------------------------------------- cargo

  /** Spawn a carton; returns its id (`c1`, `c2`, … per build, deterministic). */
  spawnCargo(spec: CargoSpec): string {
    this.assertLive();
    assertBox(spec.size, spec.position, 'cargo');
    const mass = spec.mass ?? CARGO_DEFAULTS.mass;
    if (!(mass > 0) || !Number.isFinite(mass)) throw new RangeError(`SimWorld.spawnCargo: mass must be positive, got ${mass}`);
    const R = this.rapier;
    const hx = spec.size.x / 2;
    const hy = spec.size.y / 2;
    const hz = spec.size.z / 2;
    const radius = Math.min(CARGO_EDGE_RADIUS, Math.min(hx, hy, hz) / 10);
    const body = this.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(spec.position.x, spec.position.y, spec.position.z)
        .setRotation(yawQuat(spec.yaw ?? 0))
        // OIP runs cargo with continuous collision (EMotionQuality_LinearCast).
        .setCcdEnabled(true),
    );
    // roundCuboid's half extents exclude the border radius: subtract it so the outer size is `size`.
    const desc = R.ColliderDesc.roundCuboid(hx - radius, hy - radius, hz - radius, radius)
      .setMass(mass)
      .setFriction(spec.friction ?? CARGO_DEFAULTS.friction)
      .setRestitution(CARGO_DEFAULTS.restitution);
    const collider = this.world.createCollider(desc, body);
    this.cargoSeq += 1;
    const id = `c${this.cargoSeq}`;
    const entry: CargoEntry = {
      id,
      body,
      collider,
      size: { ...spec.size },
      mass,
      color: spec.color,
      tag: spec.tag,
      spawnTick: this.tickCount,
    };
    this.cargoById.set(id, entry);
    this.cargoByCollider.set(collider.handle, entry);
    return id;
  }

  /** Remove one carton. Returns false when the id is unknown. */
  removeCargo(id: string): boolean {
    const entry = this.cargoById.get(id);
    if (!entry) return false;
    this.cargoById.delete(id);
    this.cargoByCollider.delete(entry.collider.handle);
    this.world.removeRigidBody(entry.body); // also removes its collider
    return true;
  }

  get cargoCount(): number {
    return this.cargoById.size;
  }

  /** Cargo ids in spawn order. */
  cargoIds(): string[] {
    return [...this.cargoById.keys()];
  }

  /** Snapshot of one carton, or undefined. Allocates; use `writePoses` per frame. */
  getCargo(id: string): CargoState | undefined {
    const entry = this.cargoById.get(id);
    return entry ? cargoState(entry) : undefined;
  }

  /** Snapshots of every carton, in spawn order. */
  cargo(): CargoState[] {
    return [...this.cargoById.values()].map(cargoState);
  }

  /** The carton owning a Rapier collider handle (contact / ray queries). */
  cargoByColliderHandle(handle: number): CargoState | undefined {
    const entry = this.cargoByCollider.get(handle);
    return entry ? cargoState(entry) : undefined;
  }

  /** Rapier body of a carton (extensions apply impulses). */
  cargoBody(id: string): RigidBody | undefined {
    return this.cargoById.get(id)?.body;
  }

  /** Rapier collider of a carton. */
  cargoCollider(id: string): Collider | undefined {
    return this.cargoById.get(id)?.collider;
  }

  /** Cargo colours in spawn order (`undefined` = renderer default). */
  cargoColors(): Array<string | undefined> {
    return [...this.cargoById.values()].map((c) => c.color);
  }

  /**
   * Write every carton's pose into `out` (`POSE_STRIDE` floats each, spawn
   * order) without allocating. Returns how many cartons were written; stops
   * early when `out` is full.
   */
  writePoses(out: Float32Array): number {
    let i = 0;
    for (const entry of this.cargoById.values()) {
      const o = i * POSE_STRIDE;
      if (o + POSE_STRIDE > out.length) break;
      const t = entry.body.translation();
      const q = entry.body.rotation();
      out[o] = t.x;
      out[o + 1] = t.y;
      out[o + 2] = t.z;
      out[o + 3] = q.x;
      out[o + 4] = q.y;
      out[o + 5] = q.z;
      out[o + 6] = q.w;
      out[o + 7] = entry.size.x;
      out[o + 8] = entry.size.y;
      out[o + 9] = entry.size.z;
      i += 1;
    }
    return i;
  }

  // ------------------------------------------------------------------ private

  private build(): void {
    const R = this.rapier;
    const g = this.options.gravity ?? GRAVITY;
    this.world = new R.World({ x: 0, y: -g, z: 0 });
    this.world.timestep = this.dt;
    this.tickCount = 0;
    this.cargoSeq = 0;
    this.clock.reset();
    const floor = this.options.floor;
    if (floor !== false) {
      const y = floor?.y ?? 0;
      const half = floor?.halfExtent ?? 200;
      const thickness = 0.5;
      this.addStaticBox({
        id: '$floor',
        size: { x: half * 2, y: thickness, z: half * 2 },
        position: { x: 0, y: y - thickness / 2, z: 0 },
        friction: floor?.friction ?? FLOOR_FRICTION,
      });
    }
    if (this.options.setup) {
      this.building = true;
      try {
        this.options.setup(this);
      } finally {
        this.building = false;
      }
    }
  }

  private teardown(): void {
    this.beforeHooks.length = 0;
    this.afterHooks.length = 0;
    this.cargoById.clear();
    this.cargoByCollider.clear();
    this.staticById.clear();
    this.world?.free();
  }

  private cullFallen(): void {
    const cullY = this.options.cullY ?? DEFAULT_CULL_Y;
    for (const entry of [...this.cargoById.values()]) {
      if (entry.body.translation().y < cullY) this.removeCargo(entry.id);
    }
  }

  private setStatus(patch: Partial<SimStatus>): void {
    const next = { ...this.status, ...patch };
    if (next.paused === this.status.paused && next.generation === this.status.generation) return;
    this.status = next;
    this.emit();
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }

  private assertLive(): void {
    if (this.disposed) throw new Error('SimWorld: used after dispose()');
  }
}

function addHook(list: StepHook[], hook: StepHook): () => void {
  list.push(hook);
  return () => {
    const i = list.indexOf(hook);
    if (i >= 0) list.splice(i, 1);
  };
}

function assertBox(size: Vec3, position: Vec3, what: string): void {
  if (!isFiniteVec3(size) || !(size.x > 0 && size.y > 0 && size.z > 0)) {
    throw new RangeError(`SimWorld: ${what} size must be three positive finite numbers`);
  }
  if (!isFiniteVec3(position)) throw new RangeError(`SimWorld: ${what} position must be finite`);
}

function cargoState(entry: CargoEntry): CargoState {
  const t = entry.body.translation();
  const q = entry.body.rotation();
  const v = entry.body.linvel();
  return {
    id: entry.id,
    position: { x: t.x, y: t.y, z: t.z },
    quaternion: { x: q.x, y: q.y, z: q.z, w: q.w },
    linvel: { x: v.x, y: v.y, z: v.z },
    size: { ...entry.size },
    mass: entry.mass,
    color: entry.color,
    tag: entry.tag,
    spawnTick: entry.spawnTick,
  };
}
