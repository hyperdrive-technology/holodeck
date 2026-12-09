# Scene objects (Arcentry parity, holodeck#36)

The `holodeck.iso` object model beyond process parts: data-only components with brand logos,
connectors, styled areas and labels, icons, images, a metadata plane, opacity and z-order. Every
object is an ordinary placement of a registry part, so it has inspector controls for its params and
can bind them to live data (`bindings`).

Body format: `holodeck.iso.scene.v1`, JSON Schema in
[`schema/holodeck-iso-scene.v1.schema.json`](../schema/holodeck-iso-scene.v1.schema.json)
(also `@holodeck/editor-2.5d-react/schema/holodeck-iso-scene.v1.schema.json`). The TS validator
(`parseSceneFile`) is authoritative: on top of the schema it checks that parts are installed, that
param values match the installed part's param specs, and that footprints stay within the routing
limits. `src/objects/scene-schema.test.ts` keeps the two in step.

## Fields on every placement

| Field | Meaning | Limits |
|---|---|---|
| `opacity` | 0..1, default 1. Below 1 the placement renders with its own faded material clones (never pooled). | 0..1 |
| `z` | Draw order among overlapping objects (renderOrder offset of `z * 100`). Higher draws on top. | integer, ±1000 |
| `meta` | Metadata plane: `key: value` rows on the floor in front of the object. | ≤ 32 rows, key 1..64 chars, value string ≤ 256 / finite number / boolean |
| `metaHidden` | Keep `meta` but hide the plane. | boolean |
| `link` | Connector anchors (see below). | `via` ≤ 64 points |
| `layer` | Editor layer id (`scene.layers`). Absent or undeclared = the default layer. | 1..64 chars |
| `group` | Group id: members select, move, copy and delete together in the editor (one level). | 1..64 chars |
| `params` | Checked against the part's param specs: numbers finite and within `min`/`max` (reading params such as label `value` also take a boolean or a string state), enums one of `options`, `color` params hex or `''`, strings ≤ 4096 chars (`maxLength`), `format: 'url'` params an allowed URL. Undeclared params must be finite JSON. | |

Asset URLs (logos, images) may be relative paths, `http(s):`, `blob:` or `data:image/…`; any other
scheme (`javascript:`, `file:` …) is rejected, after stripping what browsers strip before the scheme
(leading / trailing control characters and spaces, tab / LF / CR anywhere). The same check runs again
when an image loads, so URLs set by the inspector or a host's live values are covered too.
Placements with a visible `meta` plane render as unique meshes even for pooled parts (valve, pipe …). A URL that fails to load draws nothing and warns once.

## Data-only parts

A part definition needs no React `component`. Without one it renders through `DataPart`:

```json
{
  "id": "aws:lambda", "label": "Lambda", "category": "Compute",
  "footprint": { "w": 1, "h": 1 }, "params": {},
  "model": "https://cdn.example.com/archetypes/function.glb",
  "logo": { "url": "https://cdn.example.com/aws/lambda.svg", "size": 0.7 },
  "colors": { "body": "#ffffff", "accent": "#ff9900", "edge": "#333333" }
}
```

- `model` (optional): a GLB styled by the active theme (`applyHolodeckStyle`); `colors.body` recolours
  `hd.white`, `colors.accent` recolours `hd.accent` (a placement's `color` beats it), `colors.edge` the
  outlines. Without a model the part is a plain block of the footprint and `blockHeight` (default 1).
  A model's resolved `params.color` (including a live `bindings.color`, for example a threshold)
  overrides the placement's static accent colour.
- `logo`: a textured plane on the model's logo face (the top face unless the GLB's `logo` empty says
  otherwise), grid-aligned, letterboxed to the image's aspect.
  **Logo-plane contract (Blender archetypes, lane A1):** if the GLB has an empty named `logo`, the
  plane sits at that empty in its orientation (the empty's local +Y is the face normal, local −Z the
  image top; an unrotated empty = a flat top-face logo) and its X/Z scale is the edge length (a unit
  empty = 1 world unit; `logo.size` overrides). The small lift off the face is applied along the
  normal, so an upright sign (`cloud:billboard`, empty rotated (π/2, 0, 0) onto the +Z face) shows its
  logo standing on the front face (holodeck#138). Without an empty the plane lies flat on the model's
  bounding-box top, 60% of the short side.
- `floor: true` makes a pack part a floor annotation (never a routing obstacle); `extent(placement)`
  tells fit-to-view about anything beyond the footprint.
- `origin: 'pipe-axis'`: the GLB is authored with its origin on the pipe axis (inline valves,
  strainers, inline meters) and is drawn at `pipeWorldY()` for the current pipe radius, like the
  code valve. Absent or `'floor'` = origin on the floor (Y = 0). `GlbPart` honours it too.
- `animNodes[param]` binds a GLB `anim.*` node to an animator; its optional `settings` are the part's
  own animator settings (over the animator's defaults, under `placement.animation[param].settings`,
  and only while that animator is the one in use). Built-in animators: `spin` (with `enableParam`,
  e.g. a motor shaft that turns from `speed` only while `running`), `fill`, `bob`, `visible`,
  `pulse`, `travel` (linear stroke, e.g. a control-valve stem; with `cycleHz` it reciprocates, e.g. a
  metering-pump plunger, and it also takes `enableParam`) and `turn` (angle between `fromDeg`
  and `toDeg`, e.g. a quarter-turn lever or a gauge needle). Animators receive every resolved param
  as `ctx.params`.
- `alarmParam`: a declared boolean param that turns `hd.accent` into the theme's `colors.alarm`
  while true (a faulted motor band, a cabinet beacon). Then `stateColors`
  (`[{ param, color }]`, declared booleans; the first true one wins: an energised solenoid coil, a
  running drive). Both beat `params.color`, which beats the placement colour, which beats
  `colors.accent` (`partAccent` / `stateAccent`, src/registry/part-pose.ts).
- `heightParam`: a declared number param that lifts the model by that many world units above its
  `origin`, per placement (mounted instruments on the floor, a pipe top or a nozzle).

## Nozzles (pipe connection points)

Where pipes connect to a part, in 3D, with a size (`src/registry/nozzles.ts`, exported from
`@holodeck/editor-2.5d-react/contracts`). Data-only, so JSON part packages declare them:

```json
"nozzles": {
  "suction":   { "at": [-0.5, 0.32, 0], "facing": "-x", "size": "DN80", "role": "inlet", "label": "Suction" },
  "discharge": { "at": [0.1, 0.9, 0],   "facing": "+y", "size": "DN50", "role": "outlet" }
}
```

- `at`: the mating-face centre in the **model frame**: the GLB's own coordinates (three.js units,
  Y up), origin on the floor at the footprint centre, or on the pipe axis for `origin: 'pipe-axis'`.
  For a Blender part it is exactly the `port.<id>` empty.
- `facing`: the axis the face points along, outward: `+x`, `-x`, `+y`, `-y`, `+z`, `-z`.
- `size`: a nominal pipe size from `PIPE_SIZES` (`DN15` ... `DN150`). DN50 is the pipe the editor has
  always drawn (radius 0.2); rendered radii are stylised for the iso view, not to scale. A pipe of a
  size rests on the floor gap, so its axis is `pipeAxisY(size)` (0.32 for DN50).
- Optional: `mouth` (`rect` for a duct face), `end` (`flange`, `weld`, `thread`, `clamp`), `role`
  (`inlet`, `outlet`, `process`, `drain`, `vent`, `instrument`), `label`.
- Ids are the names stored in `attach.port` / `link.port`: letters, digits, `_`, `-`.
- `nozzlesOf(placement)`: per-placement nozzles for parametric parts (a vessel whose nozzles move with
  its radius). `partNozzles` resolves each id in three layers, highest first: `nozzlesOf`, then
  `nozzles`, then `ports`. So `nozzlesOf` returns only the nozzles that move, and the rest keep their
  authored static nozzle. A result that throws or is invalid is ignored.

**Grid ports are the floor router's view of nozzles.** A horizontal nozzle at its size's pipe height
on a grid line implies a port (`gridPortOfNozzle`): the grid node at or behind the face, heading the
way it faces. Ports and pipe heights are world offsets; nozzles are in the model frame, so a part's
`scale` applies to nozzles before the comparison. A part may still declare `ports`: every port with no
nozzle of the same id is exposed by `partNozzles` as a DN50 nozzle at pipe height (so parts without
nozzles keep working, and declaring nozzles for some ports never hides the others). Where a port and
a nozzle share an id they must agree, or the definition is rejected (`portNozzleConflicts`).
**One face, one name:** a port with no nozzle of its id that sits on the face of a nozzle with another
id (same facing, same drawn position) is the same connection under two names. A static definition with
one is rejected; under `nozzlesOf` the port is left out for that placement (connections plan: whether a
stored `attach.port` should follow it is open, holodeck#399). Two faces that only share a grid
projection (a flange further out, a smaller pipe lower down) stay separate connections. Inline parts
keep their coincident centre ports: a centre port with an inline nozzle's heading is that nozzle.

**One resolver.** `nozzleWorld(def, placement, id, nozzle, params)` puts a face in the world with the
same transform `GlbPart` applies to the model (cell centre, `origin` / `heightParam` lift, `scale`,
yaw). `placementNozzlesWorld(def, placement)` resolves a whole placement with the params the
renderer gets (spec defaults under the placement's values; pass `resolveParams(..., metrics)` for live
values, and the scene's tuned pipe radius if it is not the default). It is the function snapping, routing and pipe drawing are moving onto (connections plan,
phase 2); today they still use grid ports and their own height rules.

## Connectors

Part `connector`. Ends come from `link` or the placement itself:

```json
{ "id": "c1", "object": "connector", "x": 0, "y": 0,
  "link": { "from": { "object": "web", "port": "east" }, "to": { "object": "db" } },
  "params": { "color": "#d0021b", "width": 0.12, "dash": "dashed", "startTip": "dot", "endTip": "arrow",
              "label": "HTTPS", "flow": true, "flowSpeed": 2, "route": "auto" } }
```

- End `{ object, port }`: that part's port cell and heading (the same ports pipes use).
  `{ object }`: the part's centre, clipped where the line leaves its footprint. `{ x, y }` or absent:
  a free point (absent `from` = the placement's `x, y`; absent `to` = `toX, toY`, else 3 cells along +x).
  An anchor naming a deleted placement draws nothing.
- `route: "auto"` routes with the pipe router (A*, `planRoute`) around part footprints, ignoring the
  anchored parts and floor annotations; no clear route falls back to the manhattan L. `"straight"`
  draws one segment. `link.via` waypoints make a fixed polyline.
- Look: `color` / `width` empty or 0 use the theme (`HolodeckStyle.annotation.connector` /
  `connectorWidth`). `dash`: solid, dashed, dotted. Tips: none, arrow, dot. `label` is a caption at
  the midpoint. `flow` animates dots along the line (`flowSpeed` cells/s, negative = backwards).

## Areas, labels, icons, images

- **area** params: `fill`, `outline` (hex, `''` = theme), `outlineStyle` solid / dashed / dotted / none,
  `shadow` 0..3, `walled` + `wallHeight` (Arcentry's "VPN" area). The default look is unchanged.
- **label** params (in addition to `text` / `value` / `unit` / `format`): `bold`, `italic`, `align`
  (auto / left / center / right), `outline` (halo colour), `orient` flat / upright (stands up and
  faces the camera). Size and rotation stay on the placement (`size`, `rotation`).
- **icon** params: `icon` (built-in set: server, database, cloud, user, lock, bolt, warning, check,
  cross, globe, queue, arrow, star, circle, square), or `glyph` (≤ 8 characters of any font),
  `color`, `size` (cells), `orient`.
- **image** params: `src` (URL), `mode` floor / billboard, `width`, `height` (0 = keep aspect).

## Theme tokens

Annotation colours come from `HolodeckStyle.annotation` (`annotationStyle(style)`), never from
per-part constants: connector colour and width, flow dots, icon and text colour, dashed outline
width, wall colour / opacity / height, shadow colour / opacity, metadata panel. Themes written
before these tokens existed fall back to `HOLODECK_ANNOTATION_STYLE`.

## Layers

`scene.layers` (≤ 64): `{ "id": "piping", "name": "Piping", "hidden": true, "locked": false }`. The
default layer (`"default"`) always exists; declaring it only renames, hides or locks it. Hidden layers
are not drawn (edit and run mode); hidden and locked placements cannot be selected or edited, but stay
obstacles for pipe routing. The editor's Layers tab edits all of this as undoable steps.

In the editor, the connector tool (C) draws a connector with two clicks (a part, its port within one
cell, or an empty cell), dragging a selected connector's end handles re-anchors or frees that end, and
deleting a part turns connector ends anchored to it into free points where they were. Waypoints: a selected
connector shows a small "+" handle in the middle of each segment; press and drag it to insert a
waypoint (`link.via`), drag a square waypoint handle to move it, double-click it to remove it. Each
is one undo step. A live `route` value (a binding on the `route` param) re-routes the line like the
static param does.

## Not here yet

- The `chart` widget (time series from a provider's `history`): holodeck#90.
