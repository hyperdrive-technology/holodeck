# Discrete simulation (physics + discrete parts)

Status: design note for lane `discrete-p1` (2026-12-02). Decisions are binding for the four PRs below;
change them here first. Plan: `~/dev/hyperdrive/.agents/plans/discrete-sim-from-oip.md`. Prior art:
Open Industry Project (OIP, MIT, © Automation Standard LLC and Contributors), studied at commit
`e55a8d1` — ideas are ported, its editor and Jolt fork are not.

## 1. Engine: Rapier, used directly (not `@react-three/rapier`)

`@react-three/rapier` last released 2.2.0 on 2025-11-03 — over the 12-month maintenance bar in
`core/docs/decisions/hand-coded-vs-crates.md` — and pins `@dimforge/rapier3d-compat` 0.19.2 while Rapier
is at 0.21.0. We depend on **`@dimforge/rapier3d-deterministic-compat` 0.21.0** directly (same JS API
as `rapier3d-compat`, built with Rapier's `enhanced-determinism`: bit-identical results across
platforms, which the Rust `rapier3d` host in phase 3 can match). Measured on this Mac: 60 boxes ×
1200 steps in 93 ms, identical to the non-deterministic build. The `-compat` build inlines the WASM as
base64 (4.3 MB JS), so it works in Node tests and any bundler without WASM config; it is loaded with a
dynamic `import()` so scenes without physics never download it.

## 2. Where physics lives: new package `@holodeck/physics`

- **`@holodeck/physics`** (renderer-free; deps: Rapier, `@holodeck/sdk`). `SimWorld`: builds Rapier
  bodies from a scene's placements, fixed-step `step()`, `pause/resume/stepOnce/reset`, cargo
  registry, sensors, signal outputs. Node-testable: a headless harness runs N steps and asserts poses.
- **`@holodeck/physics/react`** (peer: react, three, R3F): `<PhysicsLayer>` steps the world from
  `useFrame` with an accumulator and draws cargo as one instanced mesh. Mounted inside the 2.5D
  editor's canvas through a new `ProcessEditor` / `IsoCanvas` `sceneChildren` slot — the editor gains no
  physics dependency. `viewer-3d-react` (the cloud `SceneFile` viewer) is not the discrete scene path.
- **`@holodeck/library-discrete`**: the parts (iso rendering + physics behaviour + OIP models).
- No worker in P1: scenes are tens of cartons (see the bench above). `SimWorld` has no DOM/three
  dependency and exchanges plain data, so moving it into a Worker later is a host change only.

## 3. How a discrete part declares colliders and behaviour (Part-SDK shaped, no PLC concepts)

A new contribution kind **`holodeck.physics.part`**, keyed by the same id as the part's
`holodeck.iso.part` (rendering stays in the iso registry; physics never touches the editor contract):

```ts
definePhysicsPart({
  id: 'discrete:belt-conveyor',
  signals: { inputs: ['running', 'speed'], outputs: [] },   // names of params / output values
  build(ctx) {                    // once per placement (and on a param change that alters shape)
    ctx.collider('deck', { shape: 'box', size, offset, conveys: true, friction: 0.59 });
  },
  step(ctx) {                     // every fixed step, before the Rapier step
    ctx.setSurfaceVelocity('deck', { x: ctx.params.running ? ctx.params.speed : 0, y: 0, z: 0 });
  },
});
```

Borrowed from OIP's `packages/part-sdk`: declared colliders in the part's local frame (+X = conveying
direction), `step(ctx)` with constant `ctx.dt`, `ctx.simTime`, seeded `ctx.rng()`, `ctx.approach()`,
`setSurfaceVelocity`, `sense(beam)`, `zone/spawn/despawn`, `output(name, value)`. Left out: tags, comms,
`tagDriven` — inputs are ordinary part params, so a scene binds them to any provider (a PLC through
core's `hyperdrive.runtime`, or `holodeck.sim` for a standalone demo).

**Conveying** (port of OIP `src/sim/conveyorContacts.ts`, which sets Jolt's
`mRelativeLinearSurfaceVelocity` per contact). Rapier's JS API has no contact-modification hook
(`solverContactTangentVelocity` is read-only), so the deck is a static collider with friction 0 and
the world applies the belt's friction itself after each step: for every cargo body touching a
`conveys` collider through a contact whose normal is within 65° of the deck's up (OIP's
`SURFACE_GATE_COS`), it applies a tangential impulse toward the belt velocity, `J = clamp(m·(v_belt −
v_t), |J| ≤ μ·N)` with `N` the contact's normal impulse from Rapier. This is Coulomb friction against a
moving surface: a carton accelerates to belt speed, a stopped carton (blade stop) slips with force
`μ·N`, and a queue builds line pressure. Defaults from OIP: belt μ 0.59, roller μ 0.42, carton 0.5.
The same budget also damps a carton's yaw rate (torsional friction; the frictionless deck would
otherwise let a seam bump leave it spinning). Deck boxes have 12 mm rounded edges: with square
edges a carton caught the next deck's leading edge at a seam (internal-edge ghost contact, which
OIP removes with seam links in its Jolt fork); `discrete-line.test.ts` pins the belt → roller case.

**Signals out.** `ctx.output()` values are published by a local provider **`holodeck.physics`**
(sources `<placementId>.<signal>`, read-only), registered by `@holodeck/physics/holodeck-package`.
Other parts and a PLC consume them through ordinary `bindings` (`connection` → `source`), the
same contract core uses. A part's own outputs are also declared as display-only params
(numbers `reading`, booleans `hidden`) so a host can show them on the part; output names never
reuse an input name, so that display can never feed back into the simulation.

## 4. Determinism

Fixed `dt = 1/60 s`, one Rapier step per tick, deterministic Rapier build, bodies created in placement
id order, spawns counted in steps (never wall time), `rng` seeded from placement id. The React layer
only decides how many ticks run per frame (accumulator, at most 4 catch-up ticks, backlog shed as in
OIP's `catchUp.ts`), so frame rate never changes results. Tests assert exact positions after N steps
and identical runs.

## 5. Style for imported PBR models (OIP robot, gantry, AGV)

Restyle by material name, at import time: `scripts/import-oip-models.mjs` (gltf-transform) renames
each source material to an `hd.*` finish from a per-model table, drops textures (the unlit Arcentry
finishes never sample them — AGV 9.3 MB is mostly a 4.5 MB ORM map), renames moving nodes to
`anim.<name>` so `animNodes` can drive them, and simplifies to the size budget. The runtime style layer
(`applyHolodeckStyle`) is unchanged. A "realistic" (PBR) style mode is out of scope; follow-up issue.

## 6. Conveyor ends snap

Conveyors are centred placements with `length`/`width` params (`footprintOf`). Their ends are
**not** pipe `ports` (pipe routing must never attach a pipe to a belt); they are declared on the
physics part (`ends(placement)`: local point + outward heading), and `snapConveyor(moving, others)`
pulls a conveyor so its `in` end meets another's `out` end (OIP `conveyorSeams.ts`: within 0.05 m,
facing, ≥ 0.9 opposed). Butted pairs are derived from geometry each build, never stored. Editor
drag-snap reuse is a follow-up.

## PRs

1. Physics foundation — this note, `@holodeck/physics` (world, fixed step, pause/step/reset, headless
   harness), `sceneChildren` slot, box-on-floor harness page.
2. `@holodeck/library-discrete` — belt + roller conveyor, spawner, despawner, photo-eye, blade stop,
   `holodeck.physics` provider.
3. OIP models — SixAxisRobot, Gantry, AGV as parts; notices; size budget.
4. Playground "packaging line" starter + MCP `parts_list`/`parts_get`/`scene_render` coverage.
