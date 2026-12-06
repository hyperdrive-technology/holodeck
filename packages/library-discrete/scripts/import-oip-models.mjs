#!/usr/bin/env node
/**
 * Import the Open Industry Project's robot, gantry and AGV models as Holodeck library GLBs.
 *
 *   node scripts/import-oip-models.mjs <path-to-OIP-checkout> [--out <dir>] [--json <file>]
 *
 * Source: https://github.com/Open-Industry-Project/Open-Industry-Project at commit
 * e55a8d1 ("Hide the watched pilot's avatar from the camera that follows them").
 * Licence: MIT, Copyright (c) 2024-present, Automation Standard LLC and Contributors. OIP's
 * THIRD_PARTY_NOTICES.md ("3D models, textures and other media") states every GLB under
 * public/models/ is first-party work under that licence. The verbatim notice and the per-file
 * origin are in ../THIRD_PARTY_NOTICES.md.
 *
 * Per model (provenance):
 *   assets/models/oip/six-axis-robot.glb  <- public/models/SixAxisRobot.glb  + examples/parts/six-axis-robot/rig.json
 *   assets/models/oip/gantry.glb          <- public/models/Gantry.glb        + examples/parts/gantry/rig.json
 *   assets/models/oip/agv.glb             <- public/models/AGV.glb           + examples/parts/agv/rig.json
 *
 * What is changed, and why:
 *   1. Assembly. OIP's GLBs are parts bins, not assemblies: every node's mesh sits in its own
 *      mesh-local frame and OIP's rig.json places it (OIP src/render/parts/sdk/materials.ts
 *      prepareMeshInstance resets the GLB node transform: "the manifest owns the assembly"). The
 *      robot GLB has no hierarchy at all and is Z-up per link. So this script rebuilds the
 *      assembly from rig.json: every `frame` link becomes an empty node, every `mesh` link a node
 *      with the source mesh, parented and posed exactly as the rig says (offset + quat / XYZ Euler).
 *      The robot is therefore re-parented (base -> j1 -> j2 -> ... -> j6), so turning a joint moves
 *      everything outboard of it; world transforms equal OIP's rendered rest pose (joint angles 0).
 *      Primitive links (OIP-drawn lamps, colliders, grip zones) are not geometry and are dropped.
 *   2. Joints. Each rig joint's link is renamed `anim.<name>` (robot j1..j6, gantry x/y/z, AGV
 *      forks/mast/wheel_*). An anim node carries translation only (identity rotation, unit scale),
 *      so `node.rotation[axis]` / `node.position[axis]` in the editor's built-in animators
 *      (editor-2.5d-react src/anim/animators.ts) is the joint axis in the part frame. A joint link
 *      that has its own rest rotation (AGV wheels, mast stage) is split into the anim node plus a
 *      rotated mesh child. Prismatic axes whose built-in `travel` animator can only move one way from
 *      the authored pose are authored at their value-0 end: the gantry carriage parks at its -X/-Z
 *      home corner (OIP's rest pose is the frame centre), the lift raised, the AGV forks down.
 *      The robot's hydraulic balancer (two aim-constrained links in OIP) is kept at its rest aim;
 *      it does not re-aim when j2 turns (Holodeck animators have no aim constraint).
 *   3. Parametric frame (gantry). OIP stretches Leg_Main / Beam_Main / Beam_Secondary / Beam_Lift
 *      by node scale from the frame params; the defaults (4 x 2 x 1 m) are baked into the geometry.
 *   4. Finishes. The source PBR materials (+ KHR_materials_specular, baked colour/ORM textures) are
 *      replaced by the Holodeck finishes hd.white / hd.shaded / hd.accent, chosen per rig link (and
 *      per source material for the two-material gantry), per FINISHES below. The unlit Arcentry
 *      finishes never sample a texture, so every image, texture, sampler and UV set is dropped
 *      (AGV.glb's 9.3 MB is mostly a 4.5 MB ORM map).
 *   5. Normalised frame: metres, +Y up, facing +X (the AGV's forks and the gantry's long axis as OIP
 *      authors them; OIP's robot reaches toward its rig's -X, so it is turned 180 degrees about Y by
 *      conjugating every node transform, which keeps anim nodes unrotated), origin at the floor
 *      centre of the authored pose's footprint (bounds min Y = 0). The robot is authored at joint
 *      zero (OIP's kinematic rest: the arm straight up, 3.3 m); its contract `default`s are OIP's
 *      home pose (0, -45, 90, 25, 75, 0 degrees), so a placed robot should start there.
 *   6. weld + dedup + prune, then meshoptimizer simplification (error-bounded, ratio stepped down
 *      deterministically) until each GLB is <= 400 KB and <= 20 000 triangles. No Draco, meshopt or
 *      quantization extensions (the editor's GLTFLoader is not configured for them).
 *   7. Deterministic: no timestamps, no randomness; running twice writes identical bytes.
 *
 * Result (2026-12-02, @gltf-transform/* 4.5.1, meshoptimizer 1.3.0):
 *   model           source bytes / triangles  ->  output bytes / triangles drawn (unique)   simplify      footprint  size (m)        height
 *   six-axis-robot  3 869 732 B / 43 136      ->  345 916 B /  8 621 ( 8 621)             0.2 / 0.02    2 x 1      1.414 x 0.786   3.335
 *   gantry            845 052 B / 12 028      ->  381 744 B / 15 012 (12 028)             none          5 x 3      4.539 x 2.473   1.970
 *   agv             9 252 848 B / 54 278      ->  398 500 B / 10 850 ( 9 176)             0.2 / 0.02    3 x 2      2.758 x 1.259   2.796
 *   (gantry legs and rails are one mesh drawn 4x / 2x; "drawn" is what the budget counts. The bytes
 *   are bound by vertices: positions + crease-split normals, 24 B a vertex, no quantization allowed.)
 *
 * The script also writes src/oip-models.json (footprint, size, height, anim nodes) from the same
 * tables, so the GLBs and the part contract cannot drift.
 *
 * Dependencies (devDependencies of this package): @gltf-transform/core, @gltf-transform/extensions
 * (to read KHR_materials_specular before dropping it), @gltf-transform/functions, meshoptimizer.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Logger, NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { cloneDocument, dedup, prune, simplify, transformMesh, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE = resolve(HERE, '..');
export const SOURCE = { url: 'https://github.com/Open-Industry-Project/Open-Industry-Project', commit: 'e55a8d1' };
export const MAX_BYTES = 400 * 1024;
export const MAX_TRIANGLES = 20_000;
/** Simplification aims a little under the hard budget so a small upstream change cannot tip it over. */
const TARGET_TRIANGLES = 19_000;

/** sRGB hex -> linear RGBA, as glTF baseColorFactor wants. */
const linear = (hex) => {
  const c = (i) => {
    const s = parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return [c(0), c(1), c(2), 1].map((v) => Math.round(v * 1e6) / 1e6);
};

/**
 * Finish per rig link (`link` = rig link name; `material` optional = source material name, for
 * links whose mesh mixes two source materials). First match wins; every mesh link must match.
 * `accent` is the hd.accent base colour (applyHolodeckStyle uses the source colour unless the
 * placement overrides it).
 */
export const MODELS = {
  'six-axis-robot': {
    glb: 'public/models/SixAxisRobot.glb',
    rig: 'examples/parts/six-axis-robot/rig.json',
    label: 'Six-axis robot',
    yawDeg: 180,
    accent: '#e8590c', // safety orange, the colour an industrial arm reads as at iso scale
    // Outline crease angle (extras hd_edge_threshold, editor default 15). The cast, filleted arm links
    // simplified 5x draw a hatch of short creases at 15 degrees; 30 keeps the silhouette and real edges.
    edgeThreshold: 30,
    finishes: [
      { link: 'base', finish: 'shaded' },
      { link: 'linkage1', finish: 'accent' }, // turret
      { link: 'linkage2', finish: 'accent' }, // upper arm
      { link: 'linkage3', finish: 'accent' }, // forearm
      { link: 'linkage4', finish: 'shaded' }, // wrist roll
      { link: 'linkage5', finish: 'shaded' }, // wrist pitch
      { link: 'toolSuction', finish: 'shaded' }, // flange + suction plate
      { link: /^hyd/, finish: 'white' }, // balancer cylinder + rod
    ],
    params: {},
    joints: {
      // name in rig.json -> anim node, label, unit; value ranges come from the rig (radians -> degrees)
      j1: { anim: 'anim.j1', label: 'J1 base' },
      j2: { anim: 'anim.j2', label: 'J2 shoulder' },
      j3: { anim: 'anim.j3', label: 'J3 elbow' },
      j4: { anim: 'anim.j4', label: 'J4 wrist roll' },
      j5: { anim: 'anim.j5', label: 'J5 wrist pitch' },
      j6: { anim: 'anim.j6', label: 'J6 flange' },
      // The clamp-gripper fingers ride mesh-less frames (OIP draws its EOAT in code): not exposed.
      grip: null,
      grip2: null,
    },
    // OIP's idle pose (examples/parts/six-axis-robot/part.js DEFAULT_POSES[0], "home"), degrees.
    home: { j1: 0, j2: -45, j3: 90, j4: 25, j5: 75, j6: 0 },
  },
  gantry: {
    glb: 'public/models/Gantry.glb',
    rig: 'examples/parts/gantry/rig.json',
    label: 'Gantry',
    accent: '#e8590c',
    finishes: [
      { link: /Main$|^beam[FB]$|^beamSecondary$/, finish: 'white' }, // legs + rails + bridge (Trim)
      { link: 'beamLift', material: 'Trim', finish: 'white' },
      { link: 'beamLift', material: 'Standard', finish: 'shaded' }, // lift end caps
      { link: /Top$|Base$/, finish: 'shaded' }, // leg feet + corner blocks
      { link: /^mainCarriage0[12]$|^carriage$/, finish: 'shaded' },
      { link: 'tool', finish: 'accent' }, // vacuum head
    ],
    // part.js params at their defaults: frameLength x frameWidth x frameHeight = 4 x 2 x 1 m.
    params: { frameLength: 4, frameWidth: 2, frameHeight: 1 },
    joints: {
      x: { anim: 'anim.x', label: 'X carriage (from home end)', home: 'min' },
      y: { anim: 'anim.y', label: 'Y carriage (from home end)', home: 'min' },
      z: { anim: 'anim.z', label: 'Z lift (down)' },
    },
    home: {},
  },
  agv: {
    glb: 'public/models/AGV.glb',
    rig: 'examples/parts/agv/rig.json',
    label: 'AGV (fork truck)',
    accent: '#f2a900', // safety yellow forks
    finishes: [
      { link: 'body', finish: 'white' },
      { link: 'mast', finish: 'shaded' },
      { link: 'piston', finish: 'shaded' },
      { link: 'forks', finish: 'shaded' }, // fork carriage plate
      { link: /^blade[LR]$/, finish: 'accent' },
      { link: /^wheel/, finish: 'shaded' },
    ],
    params: { forkSpread: 0.73 },
    joints: {
      // Ranges: forks up to 1.8 m keeps the carriage inside the 2.8 m mast (OIP allows 8 m, default
      // ceiling 3 m); the inner mast stage rises at half the lift (OIP core AGV_PISTON_LIFT_RATIO).
      lift: { anim: 'anim.forks', label: 'Fork height', max: 1.8 },
      piston: { anim: 'anim.mast', label: 'Mast stage (half the fork height)', max: 0.9 },
      wheelLF: { anim: 'anim.wheel_lf', label: 'Wheel LF', spin: true },
      wheelLR: { anim: 'anim.wheel_lr', label: 'Wheel LR', spin: true },
      wheelRF: { anim: 'anim.wheel_rf', label: 'Wheel RF', spin: true },
      wheelRR: { anim: 'anim.wheel_rr', label: 'Wheel RR', spin: true },
    },
    home: {},
  },
};

const FINISH_MATERIAL = { white: 'hd.white', shaded: 'hd.shaded', accent: 'hd.accent' };
const SHADED = linear('#d9dde3');

// ---------------------------------------------------------------- small vector / quaternion maths
const qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const axisAngle = (axis, angle) => {
  const s = Math.sin(angle / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
};
/** three.js Euler 'XYZ' (its default order, which OIP's restQuatOf uses) -> quaternion. */
const eulerXYZ = ([x, y, z]) => qmul(qmul(axisAngle([1, 0, 0], x), axisAngle([0, 1, 0], y)), axisAngle([0, 0, 1], z));
const rotate = (q, v) => {
  const p = qmul(qmul(q, [v[0], v[1], v[2], 0]), [-q[0], -q[1], -q[2], q[3]]);
  return [p[0], p[1], p[2]];
};
const round = (v, d = 6) => Math.round(v * 10 ** d) / 10 ** d || 0;
const isIdentity = (q) => Math.abs(q[0]) < 1e-9 && Math.abs(q[1]) < 1e-9 && Math.abs(q[2]) < 1e-9;
const restQuatOf = (link) => (link.quat ? link.quat : link.rotation ? eulerXYZ(link.rotation) : [0, 0, 0, 1]);

/** A unit axis vector -> 'x' | 'y' | 'z' and its sign. Rig joint axes are axis-aligned by construction. */
function namedAxis(v) {
  const i = [0, 1, 2].reduce((best, k) => (Math.abs(v[k]) > Math.abs(v[best]) ? k : best), 0);
  if (Math.abs(Math.abs(v[i]) - 1) > 1e-6) throw new Error(`joint axis ${v} is not axis-aligned`);
  return { axis: 'xyz'[i], sign: Math.sign(v[i]) };
}

function matches(rule, link, material) {
  const linkOk = typeof rule.link === 'string' ? rule.link === link : rule.link.test(link);
  return linkOk && (rule.material === undefined || rule.material === material);
}

const triangles = (doc) =>
  doc.getRoot().listMeshes().reduce((sum, mesh) => sum + mesh.listPrimitives().reduce((n, p) => n + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3, 0), 0);
/** Triangles drawn (a mesh instanced by four leg nodes counts four times). */
const drawnTriangles = (doc) => {
  let n = 0;
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (mesh) n += mesh.listPrimitives().reduce((s, p) => s + p.getIndices().getCount() / 3, 0);
  }
  return n;
};

/**
 * Build one model. Returns { doc, contract, stats }.
 */
export async function importModel(oipRoot, slug, io) {
  const spec = MODELS[slug];
  const srcPath = join(oipRoot, spec.glb);
  const srcBytes = readFileSync(srcPath).length;
  const doc = await io.read(srcPath);
  doc.setLogger(new Logger(Logger.Verbosity.WARN));
  const root = doc.getRoot();
  const before = { bytes: srcBytes, triangles: triangles(doc) };
  const rig = JSON.parse(readFileSync(join(oipRoot, spec.rig), 'utf8')).geometry;

  // Source meshes by GLB node name.
  const sourceMesh = new Map();
  for (const node of root.listNodes()) if (node.getMesh()) sourceMesh.set(node.getName(), node.getMesh());

  // ---- finishes: three fresh materials, then the source materials go.
  const finishMaterial = {
    white: doc.createMaterial('hd.white').setBaseColorFactor([1, 1, 1, 1]),
    shaded: doc.createMaterial('hd.shaded').setBaseColorFactor(SHADED),
    accent: doc.createMaterial('hd.accent').setBaseColorFactor(linear(spec.accent)),
  };
  for (const m of Object.values(finishMaterial)) m.setMetallicFactor(0).setRoughnessFactor(1).setDoubleSided(false);

  // ---- gantry-style parametric node scale, baked once per source mesh (each stretched mesh is used at one scale).
  const baked = new Map();
  const scaleFor = (shape) => {
    const s = [1, 1, 1];
    for (const sp of shape.sizeParams ?? []) {
      const value = spec.params[sp.param];
      if (value === undefined) throw new Error(`${slug}: no default for param ${sp.param}`);
      s[sp.axis] *= value * sp.scale;
    }
    return s;
  };
  const meshFor = (shape, link) => {
    const mesh = sourceMesh.get(shape.node);
    if (!mesh) throw new Error(`${slug}: rig link ${link} names GLB node ${shape.node}, which is not in the GLB`);
    const s = scaleFor(shape);
    const key = `${shape.node}@${s.join(',')}`;
    if (s.every((v) => v === 1)) return mesh;
    if (!baked.has(key)) {
      if ([...baked.keys()].some((k) => k.startsWith(`${shape.node}@`))) throw new Error(`${slug}: ${shape.node} stretched two ways`);
      transformMesh(mesh, [s[0], 0, 0, 0, 0, s[1], 0, 0, 0, 0, s[2], 0, 0, 0, 0, 1]);
      baked.set(key, mesh);
    }
    return baked.get(key);
  };

  // ---- the assembly
  // Facing: OIP's robot works toward its rig's -X (its home pose puts the flange 0.73 m to -X of J1), so
  // it is turned half a turn about Y to face +X like the gantry and the AGV.
  const yawQ = axisAngle([0, 1, 0], ((spec.yawDeg ?? 0) * Math.PI) / 180);
  const jointByLink = new Map(rig.joints.map((j) => [j.link, j]));
  const nodes = new Map(); // rig link name -> the node its children attach to
  const sourceNodes = root.listNodes(); // the GLB's own scene graph, dropped once the meshes are re-hung
  const anims = {};
  const scene = root.listScenes()[0];
  const top = [];
  const finishOf = (link, materialName) => {
    const rule = spec.finishes.find((r) => matches(r, link, materialName));
    if (!rule) throw new Error(`${slug}: no finish rule for link ${link} (material ${materialName})`);
    return finishMaterial[rule.finish];
  };
  // Every primitive gets its finish before meshes are shared out; a mesh used by several links must agree.
  const assigned = new Map();
  const assign = (mesh, link) => {
    for (const prim of mesh.listPrimitives()) {
      const original = assigned.get(prim)?.source ?? prim.getMaterial()?.getName();
      const finish = finishOf(link, original);
      const prior = assigned.get(prim);
      if (prior && prior.finish !== finish) throw new Error(`${slug}: ${mesh.getName()} needs two finishes (${link})`);
      assigned.set(prim, { source: original, finish });
    }
  };

  for (const link of rig.links) {
    const shape = link.shape;
    if (shape.kind !== 'frame' && shape.kind !== 'mesh') continue; // lamps, colliders: OIP-drawn, not geometry
    if (shape.kind === 'mesh' && shape.asset !== 'glb') throw new Error(`${slug}: unexpected asset ${shape.asset}`);
    let joint = jointByLink.get(link.name);
    const jspec = joint ? spec.joints[joint.name] : undefined;
    if (jspec === null) joint = undefined; // a joint deliberately not exposed
    else if (joint && !jspec) throw new Error(`${slug}: joint ${joint.name} has no anim mapping`);
    const parent = link.parent ? nodes.get(link.parent) : undefined;
    if (link.parent && !parent) throw new Error(`${slug}: ${link.name} before its parent ${link.parent}`);
    const q = restQuatOf(link);
    const offset = [...link.offset];

    let attach;
    let meshNode;
    if (joint) {
      // The joint axis in the parent frame (the anim node carries no rotation of its own).
      const axisParent = rotate(q, joint.axis);
      const local = namedAxis(axisParent); // in the rig's frame, for the home offset below
      const { axis, sign } = namedAxis(rotate(yawQ, axisParent)); // in the part frame, for the contract
      const toUnit = joint.type === 'revolute' ? 180 / Math.PI : 1;
      let min = round(joint.min * toUnit, 4);
      let max = round((jspec.max ?? joint.max) * toUnit, 4);
      // Gantry X/Y: the rig limits narrow to the frame (0.06 m inset per side at the default frame).
      if (joint.minParam) min = round(Math.min(joint.minParam.max ?? Infinity, spec.params[joint.minParam.param] * (joint.minParam.scale ?? 1) + (joint.minParam.add ?? 0)), 4);
      if (joint.maxParam && jspec.max === undefined) max = round(Math.max(joint.maxParam.min ?? -Infinity, spec.params[joint.maxParam.param] * (joint.maxParam.scale ?? 1) + (joint.maxParam.add ?? 0)), 4);
      const anim = doc.createNode(jspec.anim);
      // Travel axes authored at their value-0 end (see header, point 2).
      if (jspec.home === 'min') {
        const k = 'xyz'.indexOf(local.axis);
        offset[k] += local.sign * min;
      }
      anim.setTranslation(offset);
      attach = anim;
      if (shape.kind === 'mesh') {
        meshNode = doc.createNode(link.name);
        if (!isIdentity(q)) meshNode.setRotation(q);
        anim.addChild(meshNode);
      } else if (!isIdentity(q)) {
        throw new Error(`${slug}: frame joint link ${link.name} has a rest rotation`);
      }
      anims[jspec.anim] = { joint, jspec, axis, sign, min, max, node: anim };
      if (parent) parent.addChild(anim);
      else top.push(anim);
    } else {
      const node = doc.createNode(link.name).setTranslation(offset);
      if (!isIdentity(q)) node.setRotation(q);
      if (shape.kind === 'mesh') meshNode = node;
      attach = node;
      if (parent) parent.addChild(node);
      else top.push(node);
    }
    if (meshNode) {
      const mesh = meshFor(shape, link.name);
      assign(mesh, link.name);
      meshNode.setMesh(mesh);
      if (spec.edgeThreshold !== undefined) meshNode.setExtras({ hd_edge_threshold: spec.edgeThreshold });
    }
    nodes.set(link.name, attach);
  }
  for (const [prim, { finish }] of assigned) prim.setMaterial(finish);

  // ---- drop the source scene graph, materials, textures and extensions.
  for (const node of sourceNodes) node.dispose();
  for (const child of scene.listChildren()) scene.removeChild(child);
  for (const node of top) scene.addChild(node);
  for (const material of root.listMaterials()) if (!Object.values(finishMaterial).includes(material)) material.dispose();
  for (const texture of root.listTextures()) texture.dispose();
  for (const ext of root.listExtensionsUsed()) ext.dispose();
  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      for (const semantic of prim.listSemantics()) if (semantic !== 'POSITION') prim.setAttribute(semantic, null);
    }
  }
  // Normals go too: the source splits every hard edge (and UV seam) into separate vertices, which
  // blocks welding and simplification. They are rebuilt after simplifying (creaseNormals).

  // ---- turn the model to face +X without rotating any node: conjugate every node's transform by the
  // yaw (T' = Y.T, R' = Y.R.Y^-1, so unrotated nodes stay unrotated and anim axes stay part axes) and
  // rotate the mesh geometry by it (world' = Y.world.geom = (Y.W.Y^-1).(Y.geom)).
  if (spec.yawDeg) {
    const inv = [-yawQ[0], -yawQ[1], -yawQ[2], yawQ[3]];
    const visit = (node) => {
      node.setTranslation(rotate(yawQ, node.getTranslation()).map((v) => round(v, 9)));
      if (!isIdentity(node.getRotation())) node.setRotation(qmul(qmul(yawQ, node.getRotation()), inv));
      node.listChildren().forEach(visit);
    };
    top.forEach(visit);
    const [x, y, z, w] = yawQ; // quaternion -> column-major 4x4 rotation
    const m = [
      1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
      2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
      2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
      0, 0, 0, 1,
    ].map((v) => round(v, 12));
    for (const mesh of root.listMeshes()) transformMesh(mesh, m);
  }

  // ---- normalise: floor centre of the authored footprint at the origin.
  await doc.transform(prune({ keepLeaves: false, keepAttributes: false }), dedup(), weld());
  let b = getBounds(scene);
  const shift = [-(b.min[0] + b.max[0]) / 2, -b.min[1], -(b.min[2] + b.max[2]) / 2];
  for (const node of top) {
    const t = node.getTranslation();
    node.setTranslation([t[0] + shift[0], t[1] + shift[1], t[2] + shift[2]]);
  }

  // ---- simplify to the budget (deterministic: a fixed ladder of ratio/error steps; `error` is
  // meshoptimizer's relative error, a fraction of each mesh's extent). Each step is measured on a copy
  // with its normals rebuilt; the first copy inside the budget is what gets written.
  await MeshoptSimplifier.ready;
  const ladder = [
    [1, 0], [0.8, 0.001], [0.6, 0.002], [0.5, 0.004], [0.4, 0.006], [0.3, 0.01], [0.25, 0.015], [0.2, 0.02], [0.15, 0.03], [0.1, 0.05],
  ];
  let result;
  for (const [ratio, error] of ladder) {
    // Every step starts from the full-resolution assembly, so steps do not compound.
    const copy = cloneDocument(doc);
    copy.setLogger(doc.getLogger());
    if (ratio < 1) await copy.transform(simplify({ simplifier: MeshoptSimplifier, ratio, error, lockBorder: false }), weld());
    for (const mesh of copy.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) creaseNormals(copy, prim, CREASE_DEG);
    await copy.transform(prune({ keepLeaves: false }), dedup());
    const bytes = await io.writeBinary(copy);
    result = { copy, bytes, ratio, error };
    if (drawnTriangles(copy) <= TARGET_TRIANGLES && bytes.byteLength <= MAX_BYTES - 8 * 1024) break;
  }
  const out = result.bytes;
  const outScene = result.copy.getRoot().listScenes()[0];
  const outAnim = new Map(result.copy.getRoot().listNodes().filter((n) => n.getName().startsWith('anim.')).map((n) => [n.getName(), n]));

  b = getBounds(outScene);
  const size = [round(b.max[0] - b.min[0], 3), round(b.max[2] - b.min[2], 3)];
  const contract = {
    label: spec.label,
    source: spec.glb,
    footprint: [Math.ceil(size[0] - 1e-6), Math.ceil(size[1] - 1e-6)],
    size,
    height: round(b.max[1] - b.min[1], 3),
    anim: {},
  };
  for (const [name, a] of Object.entries(anims).sort(([x], [y]) => x.localeCompare(y))) {
    const at = worldTranslation(outAnim.get(name));
    const revolute = a.joint.type === 'revolute';
    const span = round(a.max - a.min, 4);
    const home = spec.home[a.joint.name] ?? (a.jspec.home === 'min' ? a.min : 0);
    let entry;
    if (a.jspec.spin) {
      entry = { kind: 'spin', axis: a.axis, label: a.jspec.label, unit: 'rpm', min: -600, max: 600, default: 0, at, settings: { axis: a.axis, rpmScale: a.sign } };
    } else if (revolute) {
      // turn: deg = fromDeg + (toDeg - fromDeg) * clamp(value / scale, 0, 1). The built-in animator
      // takes a non-negative value, so the param is degrees above `min`: value = angle - min.
      entry = {
        kind: 'turn', axis: a.axis, label: a.jspec.label, unit: '°', min: a.min, max: a.max, default: home, at,
        settings: { axis: a.axis, fromDeg: round(a.sign * a.min, 4), toDeg: round(a.sign * a.max, 4), scale: span },
        valueOffset: round(-a.min, 4),
      };
    } else {
      // travel: offset = distance * clamp(value / scale, 0, 1) from the authored (value 0) pose.
      const origin = a.jspec.home === 'min' ? a.min : 0;
      entry = {
        kind: 'travel', axis: a.axis, label: a.jspec.label, unit: 'm', min: round(a.min - origin, 4), max: round(a.max - origin, 4), default: round(home - origin, 4), at,
        settings: { axis: a.axis, distance: round(a.sign * (a.max - origin), 4), scale: round(a.max - origin, 4) },
      };
    }
    contract.anim[name] = entry;
  }
  const after = { bytes: out.byteLength, triangles: drawnTriangles(result.copy), uniqueTriangles: triangles(result.copy), ratio: result.ratio, error: result.error };
  return { contract, out, before, after };
}

/**
 * Rebuild NORMAL for an indexed, position-only triangle primitive: each corner averages the
 * (area-weighted) normals of the faces around its vertex that lie within `creaseDeg` of its own
 * face, so flat faces and hard edges stay crisp and curved surfaces stay smooth (three's
 * toCreasedNormals idea, but kept indexed). Corners with bitwise-equal normals share a vertex.
 * Indices are written as uint16 when they fit.
 */
const CREASE_DEG = 40;
function creaseNormals(doc, prim, creaseDeg) {
  const pos = prim.getAttribute('POSITION').getArray();
  const idx = prim.getIndices().getArray();
  const faces = idx.length / 3;
  const fn = new Float64Array(faces * 3); // unit face normals
  const fa = new Float64Array(faces); // face areas (x2)
  for (let f = 0; f < faces; f++) {
    const [a, b, c] = [idx[3 * f], idx[3 * f + 1], idx[3 * f + 2]];
    const ux = pos[3 * b] - pos[3 * a], uy = pos[3 * b + 1] - pos[3 * a + 1], uz = pos[3 * b + 2] - pos[3 * a + 2];
    const vx = pos[3 * c] - pos[3 * a], vy = pos[3 * c + 1] - pos[3 * a + 1], vz = pos[3 * c + 2] - pos[3 * a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    fa[f] = len;
    if (len > 0) { fn[3 * f] = nx / len; fn[3 * f + 1] = ny / len; fn[3 * f + 2] = nz / len; }
  }
  const vertexFaces = Array.from({ length: pos.length / 3 }, () => []);
  for (let f = 0; f < faces; f++) for (let k = 0; k < 3; k++) vertexFaces[idx[3 * f + k]].push(f);
  const cos = Math.cos((creaseDeg * Math.PI) / 180);
  const outPos = [];
  const outNrm = [];
  const outIdx = new Uint32Array(idx.length);
  const seen = new Map();
  for (let f = 0; f < faces; f++) {
    for (let k = 0; k < 3; k++) {
      const v = idx[3 * f + k];
      let nx = 0, ny = 0, nz = 0;
      for (const g of vertexFaces[v]) {
        if (fn[3 * f] * fn[3 * g] + fn[3 * f + 1] * fn[3 * g + 1] + fn[3 * f + 2] * fn[3 * g + 2] < cos) continue;
        nx += fn[3 * g] * fa[g]; ny += fn[3 * g + 1] * fa[g]; nz += fn[3 * g + 2] * fa[g];
      }
      const len = Math.hypot(nx, ny, nz) || 1;
      const n = Math.fround(nx / len), m = Math.fround(ny / len), o = Math.fround(nz / len);
      const key = `${v}|${n}|${m}|${o}`;
      let out = seen.get(key);
      if (out === undefined) {
        out = outPos.length / 3;
        seen.set(key, out);
        outPos.push(pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]);
        outNrm.push(n, m, o);
      }
      outIdx[3 * f + k] = out;
    }
  }
  const buffer = doc.getRoot().listBuffers()[0];
  prim.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(outPos)).setBuffer(buffer));
  prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(outNrm)).setBuffer(buffer));
  const small = outPos.length / 3 <= 65535;
  prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(small ? Uint16Array.from(outIdx) : outIdx).setBuffer(buffer));
}

function worldTranslation(node) {
  // Every ancestor of an anim node is translation-only or the anim node's own parent chain; compose fully anyway.
  const chain = [];
  for (let n = node; n; n = n.getParentNode()) chain.unshift(n);
  let p = [0, 0, 0];
  let q = [0, 0, 0, 1];
  for (const n of chain) {
    const t = rotate(q, n.getTranslation());
    p = [p[0] + t[0], p[1] + t[1], p[2] + t[2]];
    q = qmul(q, n.getRotation());
  }
  return p.map((v) => round(v, 4));
}

async function main() {
  const args = process.argv.slice(2);
  const oip = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--out' && args[args.indexOf(a) - 1] !== '--json');
  if (!oip) {
    console.error('usage: node scripts/import-oip-models.mjs <path-to-OIP-checkout> [--out <dir>] [--json <file>]');
    process.exit(2);
  }
  const flag = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
  const outDir = resolve(flag('--out', join(PACKAGE, 'assets/models/oip')));
  const jsonPath = resolve(flag('--json', join(PACKAGE, 'src/oip-models.json')));
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  mkdirSync(outDir, { recursive: true });
  const contracts = {};
  for (const slug of Object.keys(MODELS)) {
    const { contract, out, before, after } = await importModel(resolve(oip), slug, io);
    if (after.bytes > MAX_BYTES || after.triangles > MAX_TRIANGLES) throw new Error(`${slug}: over budget ${JSON.stringify(after)}`);
    writeFileSync(join(outDir, `${slug}.glb`), out);
    contracts[slug] = contract;
    console.log(`${slug}: ${before.bytes} B / ${before.triangles} tris -> ${after.bytes} B / ${after.triangles} tris drawn (${after.uniqueTriangles} unique, ratio ${after.ratio}, error ${after.error}); footprint ${contract.footprint.join('x')} cells, size ${contract.size.join(' x ')} m, height ${contract.height} m`);
  }
  writeFileSync(jsonPath, `${JSON.stringify(contracts, null, 2)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
