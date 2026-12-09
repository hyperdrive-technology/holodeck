# Third-party notices

This package is MIT-licensed (see `LICENSE`). It also contains work derived from the project below,
used under its own MIT licence.

## Open Industry Project — 3D models

- Source: https://github.com/Open-Industry-Project/Open-Industry-Project
- Commit: `e55a8d1` ("Hide the watched pilot's avatar from the camera that follows them")
- Licence: MIT (verbatim below). The project's `THIRD_PARTY_NOTICES.md` ("3D models, textures and
  other media") states that every GLB under `public/models/` is first-party work owned by
  Automation Standard LLC and covered by the project's own MIT licence.

### Files

| File in this package | Derived from (upstream path) |
|---|---|
| `assets/models/oip/six-axis-robot.glb` | `public/models/SixAxisRobot.glb`, assembled per `examples/parts/six-axis-robot/rig.json` |
| `assets/models/oip/gantry.glb` | `public/models/Gantry.glb`, assembled per `examples/parts/gantry/rig.json` |
| `assets/models/oip/agv.glb` | `public/models/AGV.glb`, assembled per `examples/parts/agv/rig.json` |

`src/oip-models.json` (joint ranges, labels, the robot's home pose) is derived from the same
`rig.json` files and from `examples/parts/{six-axis-robot,gantry,agv}/part.js`.

### Modifications

All three files are written by `scripts/import-oip-models.mjs`; its header comment is the full,
authoritative list. In short:

1. Assembled from the upstream rig (link offsets and rest rotations) instead of the GLB's own node
   transforms; the six-axis robot's flat node list is re-parented into its joint chain.
2. Moving links renamed `anim.<name>` (robot `j1`..`j6`, gantry `x`/`y`/`z`, AGV `forks`, `mast`,
   `wheel_*`); the gantry carriage is parked at its home corner and its parametric frame members are
   baked at the default 4 x 2 x 1 m frame.
3. Materials replaced by the Holodeck finishes `hd.white`, `hd.shaded`, `hd.accent`; all textures,
   images, samplers, UV sets and the `KHR_materials_specular` extension removed.
4. Turned to face +X (the robot by 180 degrees), centred on the floor footprint, normals rebuilt.
5. Welded, de-duplicated and simplified with meshoptimizer (robot and AGV to about 20 % of their
   triangles) to fit 400 KB and 20 000 triangles per file.

### Licence

```
The MIT License (MIT)

Copyright (c) 2024-present, Automation Standard LLC and Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```
