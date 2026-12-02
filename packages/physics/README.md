# @holodeck/physics

Deterministic fixed-step rigid-body simulation for Holodeck **discrete parts**
(conveyors, cartons, sensors), built on [Rapier](https://rapier.rs)
(`@dimforge/rapier3d-deterministic-compat`). Design and decisions:
[`docs/DISCRETE_SIM.md`](../../docs/DISCRETE_SIM.md).

- **`@holodeck/physics`** — renderer-free. `SimWorld` (floor, static boxes, cartons, fixed
  `dt`, pause / step / reset, step hooks), `FixedStepClock`, and a headless harness
  (`runHeadless`, `poseFingerprint`) for tests. Runs in Node.
- **`@holodeck/physics/react`** — `<PhysicsLayer world>` steps a world from the R3F render
  loop and draws its cartons as one instanced mesh; `useSimWorld`, `useSimStatus`.

```tsx
import { useMemo } from 'react';
import { PhysicsLayer, useSimWorld } from '@holodeck/physics/react';

const options = useMemo(() => ({
  setup(world) {
    world.spawnCargo({ size: { x: 0.4, y: 0.3, z: 0.3 }, position: { x: 0, y: 1, z: 0 } });
  },
}), []);
const world = useSimWorld(options);

// Inside the 2.5D editor's canvas:
<ProcessEditor scene={scene} onChange={setScene} mode="run"
  sceneChildren={world && <PhysicsLayer world={world} />} />
```

Units: metres, seconds, kg; Y up; one editor grid cell = 1 m. A part's local +X is its
working direction; yaw follows `IsoPlacement.rotation` (radians about +Y).

## Determinism

One Rapier step per fixed tick (`1/60 s` by default), bodies created in call order, ids from
counters, no wall clock or `Math.random` in a tick. The render loop only decides how many
ticks run per frame (at most 4; a larger backlog is dropped), so frame rate never changes
results. `world.test.ts` asserts bit-identical poses across runs, after `reset()`, and
between frame-driven and direct stepping.

## Develop

```sh
CI=true pnpm install
pnpm test          # vitest (Node)
pnpm type-check
pnpm build && pnpm smoke
pnpm harness       # http://localhost:5191 — cartons on a floor, pause / step / reset
```
