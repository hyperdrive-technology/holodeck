# @holodeck/library-discrete

Discrete-handling parts for the 2.5D editor (`holodeck.iso`), simulated with
[`@holodeck/physics`](../physics) (Rapier). Design: [`docs/DISCRETE_SIM.md`](../../docs/DISCRETE_SIM.md).

| Part | Inputs (live params) | Outputs (`holodeck.physics` sources) |
|---|---|---|
| `discrete:belt-conveyor` | `running`, `speed` (m/s), `accel` | `surfaceSpeed` |
| `discrete:roller-conveyor` | same as the belt | `surfaceSpeed` |
| `discrete:box-spawner` | `enabled`, `interval` (s) | `count` |
| `discrete:despawner` | `enabled` | `count` |
| `discrete:photo-eye` | — | `blocked`, `count` |
| `discrete:blade-stop` | `raised` | `bladeUp`, `holding` |

Plus three **models from the Open Industry Project** (MIT, © Automation Standard LLC and
Contributors; provenance and changes in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)),
data-only GLB parts, static for now (no physics body):

| Part | Footprint | Params (drive `anim.*` nodes) |
|---|---|---|
| `discrete:six-axis-robot` | 2 × 1 | `j1`…`j6` (degrees, default OIP home pose) |
| `discrete:gantry` | 5 × 3 | `x`, `y` carriages, `z` lift (metres) |
| `discrete:agv` | 3 × 2 | `lift` (forks, m; the mast stage follows at half) |

They use two animators this package contributes: `discrete:joint` (signed degrees, clamped) and
`discrete:slide` (metres, clamped, optionally following another param). The GLBs are rebuilt by
`pnpm models:import <path-to-OIP-checkout>` (`scripts/import-oip-models.mjs`: assembled from OIP's
`rig.json`, `hd.*` finishes, textures dropped, simplified to ≤ 400 KB / ≤ 20 k triangles,
deterministic bytes).

Shape params (`length`, `width`, `height`, carton size, zone size, …) rebuild the
simulation when they change; inputs are read every tick and can be bound to any
provider (a PLC through core, or `holodeck.sim` for a standalone demo). Outputs are
`<placementId>.<output>` sources of the read-only `holodeck.physics` provider. No PLC
code lives here.

- **Conveyors** are `length` × 1 cells, centred on the placement; local +X is the travel
  direction. Their ends are physics `ends`, not pipe ports: `snapConveyor()` butts one
  conveyor's `in` end to another's `out` end (OIP's rule: facing, same height).
- **Attachments** (spawner, photo-eye, blade stop, despawner) are 1 × 1 `floor` parts placed
  on or at the end of a conveyor; they share its default deck height (0.75 m).
- **Look**: procedural meshes with `hd.white` / `hd.shaded` / `hd.accent` materials, styled
  by the editor's `applyHolodeckStyle` exactly like Blender GLB parts.

```ts
import { createDiscreteScene } from '@holodeck/library-discrete';
import { SimWorld } from '@holodeck/physics';

const scene = createDiscreteScene(placements, live);   // live: id -> param -> value
const world = await SimWorld.create({ setup: scene.setup });
world.stepN(600);
scene.read('pe1.blocked');
```

In a React host, `useIsoSimulation({ objects, registry, metrics })` runs the scene's
physics, registers it with the `holodeck.physics` provider and returns `metrics` (with each
part's outputs merged in) and `layer` for `ProcessEditor`'s `sceneChildren`; the studio
playground's Viewer and its `/render` route use it.

Behaviour ideas come from the Open Industry Project (MIT, © Automation Standard LLC and
Contributors); each port cites its source file in `src/physics-parts.ts`.

## Develop

Needs `../editor-2.5d-react` and `../physics` built (`pnpm build` in each).

```sh
CI=true pnpm install
pnpm test && pnpm type-check && pnpm build && pnpm smoke
```
