# Changelog

All notable changes to Holodeck will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **`@holodeck/cli`**: restored. `holodeck generate | validate | info | dev` for importer inputs and scene files, and `holodeck edit`, which changes `.holodeck.json` documents through the editor reducer and the MCP server's `SceneEditor`. Published privately with the other packages.
- **Studio playground**: "Load the packaging-line sample" (Reset dialog): spawner → belt → rollers → belt with a photo-eye and a blade stop (bound to a `holodeck.sim` square wave) → despawner, the OIP robot and AGV beside it, labels bound to `holodeck.physics` outputs. The Viewer tab simulates discrete parts (`useIsoSimulation` from `@holodeck/library-discrete`) with Run / Pause, Step and Reset; `/render` (MCP `scene_render`) simulates a fixed 30 s first, then draws. The studio and MCP hosts install `holodeck.discrete` and the `holodeck.physics` provider and register the physics part kind.
- **`@holodeck/mcp`**: `scene_new` template `packaging-line`; `parts_get` reports a simulated part's inputs and `holodeck.physics` outputs (`simulation`).
- **`@holodeck/library-discrete`**: six-axis robot, gantry and fork AGV from the Open Industry Project (MIT; `THIRD_PARTY_NOTICES.md`), imported by `scripts/import-oip-models.mjs` (assembled from OIP's rigs, `hd.*` finishes, textures dropped: 3.9 MB / 0.85 MB / 9.3 MB → 346 KB / 382 KB / 399 KB) as data-only parts whose joints are params, driven by two new animators, `discrete:joint` and `discrete:slide`. The OIP parts come only from a host that resolves package assets (`manifestUrl` / `assetBase`); without one the package still installs its procedural parts.
- **`@holodeck/editor-2.5d-react`**: 3D view mode. `IsoCanvas` / `ProcessEditor` take `viewMode` (`'iso' | '2d' | '3d'`) and `onViewModeChange`; the bottom bar has an Iso | 2D | 3D toggle (shortcuts 1 / 2 / 3), 3D is a perspective camera you orbit, pan and dolly, switching animates from the current view. The studio playground shows the toggle in Edit and Viewer and remembers it per browser.
- **`@holodeck/library-discrete`** (new, `packages/library-discrete`): belt and roller conveyors (length / width / height params, ends that snap end to end), box spawner, despawner, photo-eye and blade stop, each an iso part (procedural, styled by `applyHolodeckStyle`) plus a `holodeck.physics.part`. Headless tests: a carton rides at belt speed, stops at a raised blade, cartons queue behind it, the photo-eye toggles, a belt → roller seam is crossed, the whole line is bit-deterministic.
- **`@holodeck/physics`**: conveying surfaces (`setSurface`; Coulomb friction against a moving surface, a port of OIP's per-contact surface velocity, plus torsional friction), rounded static boxes for seam-free deck joins, `castBeam` / `cargoInBox` / `isBoxClearOfCargo`, the `holodeck.physics.part` contract (`definePhysicsPart`, `PhysicsScene`, `physicsSceneKey`), and the read-only `holodeck.physics` provider (`<placementId>.<output>`, `@holodeck/physics/holodeck-package`).
- **`@holodeck/physics`** (new, `packages/physics`): deterministic fixed-step rigid-body simulation on Rapier (`@dimforge/rapier3d-deterministic-compat` 0.21, used directly: `@react-three/rapier` is past the 12-month maintenance bar). `SimWorld` (floor, static boxes, cartons, pause / step / reset, before/after-step hooks), `FixedStepClock` (accumulator, max 4 catch-up ticks, backlog shed), headless harness (`runHeadless`, `poseFingerprint`), and `@holodeck/physics/react` (`<PhysicsLayer>`, `useSimWorld`, `useSimStatus`). Design note: `docs/DISCRETE_SIM.md`.
- **`@holodeck/editor-2.5d-react`**: `ProcessEditor` `sceneChildren` prop: extra R3F content drawn inside the canvas (e.g. `<PhysicsLayer>`), without the editor depending on it.
- **`@holodeck/editor-2d-react`**: `HolodeckEditor2D` reports node moves. `onNodesMoved(moves, source)` fires once per completed drag (a multi-selection drag reports every moved node in one call) and once per arrow-key nudge (`source: 'keyboard'`), with `HolodeckNodeMove { nodeId, position, previousPosition, sceneNode }`. Hosts that write positions back into `scene` see no snap-back and no refit. New `snapGrid` prop (cell size or `[x, y]`, default off). Nodes are now kept in local state wired through `onNodesChange`, so dragging and click-selection actually update the canvas (before, React Flow's controlled mode discarded them), and the view refits only when nodes/edges are added or removed or `layout` changes, not on every render.
- **`@holodeck/mcp`**: `scene_render` returns a PNG of a document as the studio draws it, captured from the built studio in headless Chromium (`playwright-core`, WebGPU). No WebGPU, a refused document, a timeout or a flat image is an explicit error. The studio gains a `/render` route, which draws one injected document in run mode with no chrome and never touches the store.
- **`@holodeck/mcp`** (new, `packages/mcp`): stdio MCP server (`holodeck-mcp`) for agents. Library tools (`parts_list`, `parts_get`) and scene tools (`scene_new/open/get/validate/add_object/update_params/move/connect/remove/bind/export`, `scene_list`, `holodeck_info`) work on `.holodeck.json` documents under one workspace root. Edits run through the editor's reducer and the studio's save validation, with read/author tiers, etags, atomic writes and size bounds. `@holodeck/editor-2.5d-react` exports the headless editing model (`editorReducer`, `createEditorState`, `committedScene`, `EDIT_REJECTED_PREFIX`, ...). The studio's document checks moved to `apps/studio/src/host/document-checks.ts` (re-exported from `studio-host.ts`).
- **`@holodeck/editor-2.5d-react`**: drag-and-drop building. Pipes attached to a part's ports follow it while it is dragged or nudged: re-routed live with A* (inline valves and pumps carried, port headings, pipe ids and fields kept), translated when both ends move, split at mid-pipe tees; the move is one undo step, Esc cancels, Alt moves the part alone, an unroutable drop lands on the last position the pipes could follow (red ghost + notice), locked / hidden pipes refuse the move. New optional `placement.attach` (`{ from?, to?: { object, port? } }`, schema `pipeAttach`) records pipe end attachments; ends without it are inferred from geometry, so existing scenes (core's brewery) need no migration; copy / paste / delete keep records consistent. Parts can be dragged from the palette onto the canvas; a port dropped within a cell of a free pipe end snaps onto it.

- **`@holodeck/flow-runtime`**: `holodeck.flow.block` contract (`FlowBlockDefinition`), `holodeck.flow.graph.v1` validation, cyclic dataflow compiler and scheduler, built-in `flow.const` / `flow.delay` / `signal.in` / `signal.out` blocks, and the `holodeck.flow.local` deploy provider with hub signal bridges. Output quality propagates under a stated safety contract (worst of this scan's inputs, `bad` on fault or substitute; delays outside loops carry quality; every node on a feedback loop shares the loop's per-scan health, so loop state survives a bad scan but nothing read from the loop is good until its outside inputs are), checked by a property test against a taint oracle, and `signal.out` writes only good, non-null values, holding otherwise (#44)
- **`@holodeck/editor-2.5d-react`**: deterministic rendered signal (holodeck#34). `ProcessEditor` and `IsoCanvas` expose `data-holodeck-revision`, `data-holodeck-rendered` and `data-render-state` (`pending` / `ready` / `unsupported`) plus an `onRendered(revision)` callback, fired after a presented frame shows the current revision with every GLB part loaded, no camera animation running and (editor) the scene fitted.

- **`@holodeck/editor-2.5d-react`**: measured Arcentry fidelity test (holodeck#32). `scene-render.test.ts` scores the reference render against `reference-canvas.png` (pixelmatch over the drawn area, plus RMSE and a per-region breakdown), writes a heatmap, diff, overlay and `reference-metrics.json` to `artifacts/visual/`, and fails when the score drops below the ratchet in `tests/visual/reference-fidelity.json`. `pnpm visual`, `pnpm visual:record`, `pnpm visual:reference`; agent loop documented in the package README.

### Fixed

- **`@holodeck/editor-2.5d-react`**: `Edges` re-extracts its outline when the parent mesh swaps geometry (a pipe that kept its id but changed length showed its old wire outline); Esc during a move drag restores the scene instead of leaving the uncommitted move on screen.

- **`@holodeck/editor-2.5d-react`**: pipe reroute follow-ups. Carried inline parts land on whole grid nodes (half cells when nothing else fits), so a branch drawn to one connects and pins it on the next reroute (holodeck#53); clearance and spacing use each part's own along-pipe body length, from the new optional `IsoPartDefinition.inlineLength` or the footprint's longer side (holodeck#54); carried parts keep their yaw relative to travel, so directional parts are never reversed (holodeck#57); coincident declared ports resolve to the original pipe's side via `resolveRouteEnd(..., { prefer })` (holodeck#47); occupancy rejects run endpoints a fraction past the scene limit instead of validating rounded bounds (holodeck#56).
- **`@holodeck/editor-2.5d-react`**: data-only part logos honour the GLB `logo` empty's rotation (local +Y = face normal, local −Z = image top), lifted along that normal, so `cloud:billboard`'s logo stands on the sign's front face instead of cutting through the panel. `LogoAnchor` gains optional `quaternion` and `normal` (omitted = a flat top-face slot, so host-built anchors for `LogoPlane` keep type-checking, holodeck#142); `logoPlaneQuaternion` builds the plane rotation (holodeck#138).
- **`@holodeck/editor-2.5d-react`**: connectors at the 64-waypoint limit show no "+" insert handles, and pressing one can no longer grab an existing waypoint; the reducer explains the limit (holodeck#126).
- **`@holodeck/editor-2.5d-react`**: late image aspects refit only the editor whose scene held that image at its last fit, and only while the user has not moved the view; the bounded aspect cache never evicts an image that is still mounted (ref-counted). `imageAspectVersion` is replaced by `imageAspectsKey` / `sceneImageSrcs` / `retainImageAspect` (holodeck#127, #132).
- **`@holodeck/editor-2.5d-react` / Studio**: disarming a host-armed Pipe (`placing` back to null, or clicking the library item again) leaves draw-pipe mode; Escape out of a host-armed pipe is reported through `onPlacingChange(null)` (holodeck#133).
- **Studio**: a document opens only after the camera has been re-read since mount, so a cached camera older than another tab's save is never restored (holodeck#134).
- **`@holodeck/editor-2.5d-react`**: the toolbar "N items" label now meets WCAG AA (was `#888` on `#fafafa`, 3.4:1; now the `BAR_MUTED` token, 5.5:1) (holodeck#72). All editor chrome colours are tokens in `editor-styles.ts`, and `editor-styles.test.ts` asserts every text/background pair is >= 4.5:1.
- **`@holodeck/editor-2.5d-react`**: `ProcessEditor` no longer grows past the box its host gives it (palette / inspector / canvas content no longer sets its intrinsic height), so the scene is fitted to the visible pane in any embedding (core#69). Palette section headings are 12 px.
- **`@holodeck/editor-2.5d-react`**: render tests no longer rewrite tracked files: `reference-canvas.png` is generated once by a script (no ImageMagick), `auto-route.png` is untracked and written to `artifacts/render/`, label boxes go to `artifacts/visual/` instead of `/tmp`.
- **`@holodeck/editor-2.5d-react`**: render (`*-render`) tests run in CI on the runner's preinstalled Google Chrome with SwiftShader WebGPU (`HOLODECK_CHROMIUM`, one launch path `launchRenderBrowser()`), wait on the rendered signal instead of fixed sleeps (`waitForRendered(page | locator)`, `settle`), need no ImageMagick, and upload `artifacts/` from CI.

## [0.1.0] - 2026-09-22

First tagged Holodeck monorepo release (formerly Starfleet).

### Added

- **`@holodeck/viewer-3d-react`**: R3F `HolodeckViewer3D` with primitives, orbit/pick, animation runner, ISA-101 default materials
- **`@holodeck/editor-2d-react`**: 2D scene editor package (renamed from viewer-2d)
- CLI package scripts and basic usage example
- README and ROADMAP

### Changed

- Rebranded packages and CLI from Starfleet → Holodeck (`@holodeck/*`, `holodeck` bin)

### Removed

- `@starfleet/viewer-2d-react` package name (replaced by `@holodeck/editor-2d-react`)

[Unreleased]: https://github.com/hyperdrive-technology/holodeck/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/hyperdrive-technology/holodeck/releases/tag/v0.1.0
