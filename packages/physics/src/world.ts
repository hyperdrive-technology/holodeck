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
import { isFiniteVec3, rotateYaw, yawQuat, type Quat, type Vec3 } from './math';
import { loadRapier, type RapierModule } from './rapier';

export const GRAVITY = 9.81;

/** Carton defaults (OIP `src/core/types/base.ts`: BOX_FRICTION 0.5, restitution 0; box-spawner 10 kg). */
export const CARGO_DEFAULTS = Object.freeze({ mass: 10, friction: 0.5, restitution: 0 });

/** Floor friction (OIP `bodyFactory.ts`: ground and plain solids 0.6). */
export const FLOOR_FRICTION = 0.6;

/** Cargo whose centre drops below this world Y is removed (OIP `CULL_Y`). */
export const DEFAULT_CULL_Y = -5;

/**
 * Conveying friction against a standard carton (OIP `examples/parts/_shared/conveyorFriction.js`):
 * belt 0.59, roller 0.42. Combined with the carton's own friction as sqrt(a·b), as Jolt does.
 */
export const BELT_FRICTION = 0.59;
export const ROLLER_FRICTION = 0.42;

/**
 * A contact conveys only if its normal is within 65° of the deck's up (OIP
 * `conveyorContacts.ts` SURFACE_GATE_COS, fitted empirically there). Side
 * contacts (a carton grazing the deck's edge) still collide but carry nothing.
 */
export const SURFACE_GATE_COS = Math.cos((65 * Math.PI) / 180);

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
  /**
   * Edge radius (m) inside the box's outer size: a rounded deck end lets cartons
   * ride over the seam to a butted deck instead of catching its leading edge
   * (the internal-edge "ghost contact" OIP removes with seam links in its Jolt
   * fork, conveyorSeams.ts). Capped at a third of the smallest half extent.
   */
  rounding?: number;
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

/** A conveying surface: a static box whose top drags cargo toward `velocity` (world, m/s). */
export interface SurfaceDrive {
  velocity: Vec3;
  /** Surface friction; combined with the carton's as sqrt(a·b). Default `BELT_FRICTION`. */
  friction: number;
}

/** What a beam cast sees: the nearest carton along it, if any. */
export interface BeamReading {
  hit: boolean;
  /** Metres from the origin to the hit; the beam's range when clear. */
  distance: number;
  cargoId?: string;
}

/** Floats per cargo in `writePoses`: position (3), quaternion (4), size (3). */
export const POSE_STRIDE = 10;

export type StepHook = (world: SimWorld) => void;

/** What `subscribe` listeners can render: changes on pause/resume/reset/stepOnce, never per tick. */
export interface SimStatus {
  paused: boolean;
  /** Bumps on every reset (a new scene build). */
  generation: number;
  /** Bumps on every `stepOnce` (so a paused host re-renders after each manual step, holodeck#337). */
  manualSteps: number;
}

interface CargoEntry {
  id: string;
  body: RigidBody;
  collider: Collider;
  size: Vec3;
  mass: number;
  friction: number;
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
  /** Conveying surfaces by collider handle (looked up from contact pairs). */
  private readonly surfaces = new Map<number, { id: string; drive: SurfaceDrive }>();
  private readonly beforeHooks: StepHook[] = [];
  private readonly afterHooks: StepHook[] = [];
  private readonly listeners = new Set<() => void>();
  private status: SimStatus = { paused: false, generation: 0, manualSteps: 0 };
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
    // Iterate copies: a hook that unsubscribes itself must not make the next one miss this tick (holodeck#338).
    for (const hook of [...this.beforeHooks]) hook(this);
    this.applySurfaceDrive();
    this.world.step();
    this.tickCount += 1;
    this.cullFallen();
    for (const hook of [...this.afterHooks]) hook(this);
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
    this.setStatus({ manualSteps: this.status.manualSteps + 1 });
  }

  /** Free the world and rebuild it from `setup`. Keeps the paused state. If `setup` throws, the world is disposed. */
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
    const hx = spec.size.x / 2;
    const hy = spec.size.y / 2;
    const hz = spec.size.z / 2;
    const r = Math.max(0, Math.min(spec.rounding ?? 0, Math.min(hx, hy, hz) / 3));
    const shape = r > 0 ? R.ColliderDesc.roundCuboid(hx - r, hy - r, hz - r, r) : R.ColliderDesc.cuboid(hx, hy, hz);
    const desc = shape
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
    const friction = spec.friction ?? CARGO_DEFAULTS.friction;
    if (!(friction >= 0) || !Number.isFinite(friction)) throw new RangeError(`SimWorld.spawnCargo: friction must be >= 0, got ${friction}`);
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
        .setCcdEnabled(true)
        // Never sleep: a sleeping carton on a belt that starts would hang in place
        // (OIP keeps conveyed cargo awake every step, conveyorFacets.ts). Cartons are few.
        .setCanSleep(false),
    );
    // roundCuboid's half extents exclude the border radius: subtract it so the outer size is `size`.
    const desc = R.ColliderDesc.roundCuboid(hx - radius, hy - radius, hz - radius, radius)
      .setMass(mass)
      .setFriction(friction)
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
      friction,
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

  // ----------------------------------------------------------------- surfaces

  /**
   * Make a static box a conveying surface (a belt or roller deck) moving at
   * `velocity` (world m/s; only the horizontal part is used). Rapier's own
   * friction on that collider is switched off: the world applies the surface's
   * friction itself, every tick, see `applySurfaceDrive`.
   */
  setSurface(staticId: string, velocity: Vec3, friction: number = BELT_FRICTION): void {
    const entry = this.staticById.get(staticId);
    if (!entry) throw new Error(`SimWorld.setSurface: no static box "${staticId}"`);
    if (!isFiniteVec3(velocity)) throw new RangeError(`SimWorld.setSurface: velocity must be finite`);
    if (!(friction >= 0) || !Number.isFinite(friction)) throw new RangeError(`SimWorld.setSurface: friction must be >= 0`);
    entry.collider.setFriction(0);
    entry.collider.setFrictionCombineRule(this.rapier.CoefficientCombineRule.Min);
    this.surfaces.set(entry.collider.handle, { id: staticId, drive: { velocity: { ...velocity }, friction } });
  }

  /** Change a surface's velocity (a belt starting, stopping or reversing). */
  setSurfaceVelocity(staticId: string, velocity: Vec3): void {
    const handle = this.staticById.get(staticId)?.collider.handle;
    const surface = handle === undefined ? undefined : this.surfaces.get(handle);
    if (!surface) throw new Error(`SimWorld.setSurfaceVelocity: "${staticId}" is not a surface (call setSurface first)`);
    if (!isFiniteVec3(velocity)) throw new RangeError(`SimWorld.setSurfaceVelocity: velocity must be finite`);
    surface.drive.velocity = { ...velocity };
  }

  getSurface(staticId: string): Readonly<SurfaceDrive> | undefined {
    const handle = this.staticById.get(staticId)?.collider.handle;
    const surface = handle === undefined ? undefined : this.surfaces.get(handle);
    return surface ? { velocity: { ...surface.drive.velocity }, friction: surface.drive.friction } : undefined;
  }

  // ----------------------------------------------------------- beams, zones

  /**
   * Cast a beam from `origin` along `direction` (normalised here) up to
   * `range` metres; only cartons interrupt it (OIP beams sense cargo, not the
   * frame). Reads the poses of the last completed tick.
   */
  castBeam(origin: Vec3, direction: Vec3, range: number): BeamReading {
    this.assertLive();
    if (!isFiniteVec3(origin) || !isFiniteVec3(direction)) throw new RangeError('SimWorld.castBeam: origin and direction must be finite');
    const length = Math.hypot(direction.x, direction.y, direction.z);
    if (!(length > 0)) throw new RangeError('SimWorld.castBeam: direction must be non-zero');
    if (!(range > 0) || !Number.isFinite(range)) return { hit: false, distance: Math.max(0, range || 0) };
    const dir = { x: direction.x / length, y: direction.y / length, z: direction.z / length };
    const ray = new this.rapier.Ray(origin, dir);
    const hit = this.world.castRay(ray, range, true, undefined, undefined, undefined, undefined, (c) => this.cargoByCollider.has(c.handle));
    if (!hit) return { hit: false, distance: range };
    return { hit: true, distance: hit.timeOfImpact, cargoId: this.cargoByCollider.get(hit.collider.handle)?.id };
  }

  /** Ids (spawn order) of cartons whose centre lies inside the box (`size` full extents, turned by `yaw`). */
  cargoInBox(center: Vec3, size: Vec3, yaw = 0): string[] {
    assertBox(size, center, 'zone');
    const out: string[] = [];
    for (const entry of this.cargoById.values()) {
      const t = entry.body.translation();
      const local = rotateYaw({ x: t.x - center.x, y: t.y - center.y, z: t.z - center.z }, -yaw);
      if (Math.abs(local.x) <= size.x / 2 && Math.abs(local.y) <= size.y / 2 && Math.abs(local.z) <= size.z / 2) out.push(entry.id);
    }
    return out;
  }

  /** True when no carton overlaps the box (a spawner's drop space, a blade's travel). */
  isBoxClearOfCargo(center: Vec3, size: Vec3, yaw = 0): boolean {
    this.assertLive();
    assertBox(size, center, 'clearance box');
    let clear = true;
    this.world.intersectionsWithShape(
      center,
      yawQuat(yaw),
      new this.rapier.Cuboid(size.x / 2, size.y / 2, size.z / 2),
      () => {
        clear = false;
        return false; // stop at the first carton
      },
      undefined,
      undefined,
      undefined,
      undefined,
      (c) => this.cargoByCollider.has(c.handle),
    );
    return clear;
  }

  // ------------------------------------------------------------------ private

  /**
   * Conveying, ported from OIP `src/sim/conveyorContacts.ts`. OIP sets Jolt's
   * per-contact `mRelativeLinearSurfaceVelocity` so the solver's friction
   * drags cargo toward the belt speed. Rapier's JS API has no
   * contact-modification hook (`solverContactTangentVelocity` is read-only),
   * so we apply that friction ourselves, as Coulomb friction against a moving
   * surface:
   *
   *   for each carton touching surfaces (normal within 65° of up),
   *     budget B = Σ μ_i · N_i   (μ_i = sqrt(μ_surface · μ_carton), N_i = the
   *                                contact's normal impulse from the last step)
   *     target  = Σ μ_i N_i v_i / B   (several belts under one carton at a seam)
   *     J = m · (target − v_horizontal), clamped to |J| ≤ B
   *
   * A free carton reaches belt speed within a tick or two; a blocked carton
   * (blade stop, queue) slips with force μ·N, so a queue builds line pressure.
   * A belt with velocity 0 is plain static friction. The deck's own Rapier
   * friction is 0 (`setSurface`), so nothing double-counts. Cartons are
   * visited in spawn order and Rapier's contact order is deterministic.
   */
  private applySurfaceDrive(): void {
    if (this.surfaces.size === 0) return;
    for (const entry of this.cargoById.values()) {
      let budget = 0;
      let tx = 0;
      let tz = 0;
      this.world.contactPairsWith(entry.collider, (other) => {
        const surface = this.surfaces.get(other.handle);
        if (!surface || !other.isEnabled()) return;
        this.world.contactPair(entry.collider, other, (manifold) => {
          if (Math.abs(manifold.normal().y) < SURFACE_GATE_COS) return;
          let normalImpulse = 0;
          for (let i = 0; i < manifold.numContacts(); i += 1) normalImpulse += manifold.contactImpulse(i);
          if (!(normalImpulse > 0)) return;
          const mu = Math.sqrt(surface.drive.friction * entry.friction);
          const b = mu * normalImpulse;
          budget += b;
          tx += b * surface.drive.velocity.x;
          tz += b * surface.drive.velocity.z;
        });
      });
      if (!(budget > 0)) continue;
      const v = entry.body.linvel();
      let jx = entry.mass * (tx / budget - v.x);
      let jz = entry.mass * (tz / budget - v.z);
      const j = Math.hypot(jx, jz);
      if (j > budget) {
        jx *= budget / j;
        jz *= budget / j;
      }
      if (jx !== 0 || jz !== 0) entry.body.applyImpulse({ x: jx, y: 0, z: jz }, true);
      // Torsional friction: the deck's Rapier friction is 0, so nothing else
      // resists a carton spinning about Y (a seam bump would leave it turning
      // forever). Stop the yaw rate within the same Coulomb budget acting at a
      // typical contact radius (a third of the footprint's half diagonal).
      const wy = entry.body.angvel().y;
      if (wy !== 0) {
        const iy = entry.body.principalInertia().y;
        const radius = Math.hypot(entry.size.x, entry.size.z) / 6;
        const limit = budget * radius;
        const tau = Math.max(-limit, Math.min(limit, -iy * wy));
        entry.body.applyTorqueImpulse({ x: 0, y: tau, z: 0 }, true);
      }
    }
  }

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
      } catch (error) {
        // Free the half-built Rapier world: the caller never gets an instance to dispose (holodeck#339).
        this.teardown();
        this.disposed = true;
        throw error;
      } finally {
        this.building = false;
      }
    }
  }

  private teardown(): void {
    this.surfaces.clear();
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
    if (next.paused === this.status.paused && next.generation === this.status.generation && next.manualSteps === this.status.manualSteps) return;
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
