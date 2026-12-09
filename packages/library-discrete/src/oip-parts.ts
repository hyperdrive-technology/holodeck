/**
 * The imported Open Industry Project models as data-only iso parts (the
 * editor's `DataPart` loads the GLB, styles it and runs `animNodes`). GLBs and
 * `oip-models.json` are written together by scripts/import-oip-models.mjs;
 * provenance and licence: ../THIRD_PARTY_NOTICES.md.
 *
 * Static for now (no physics bodies): they stand beside a line. Every joint /
 * axis the GLB exposes as an `anim.*` node is a param:
 * - six-axis robot: j1..j6 in degrees (defaults = OIP's home pose) via `discrete:joint`;
 * - gantry: x, y (carriages) and z (lift, down) in metres via `discrete:slide`;
 * - AGV: `lift` (forks, m) with the mast stage following at half (`discrete:slide`).
 *   Wheels (`anim.wheel_*`) are not driven yet: one param drives one node, and a
 *   rolling AGV needs a path behaviour first (follow-up).
 */

import type { IsoAnimNode, IsoPartDefinition, IsoPartParamSpec } from '@holodeck/editor-2.5d-react';
import OIP_MODELS from './oip-models.json';

type Axis = 'x' | 'y' | 'z';
interface AnimEntry {
  kind: 'turn' | 'travel' | 'spin';
  axis: Axis;
  label: string;
  unit: string;
  min: number;
  max: number;
  default: number;
  settings: Record<string, number | string>;
}
interface ModelContract {
  label: string;
  footprint: [number, number];
  height: number;
  anim: Record<string, AnimEntry>;
}

export const OIP_MODEL_CONTRACTS = OIP_MODELS as unknown as Record<string, ModelContract>;

export const SIX_AXIS_ROBOT = 'discrete:six-axis-robot';
export const GANTRY = 'discrete:gantry';
export const AGV = 'discrete:agv';

const CATEGORY = 'Discrete';

/** Asset path (package-relative until the host resolves it). */
export const oipModelPath = (slug: string) => `models/oip/${slug}.glb`;

function joint(node: string, a: AnimEntry): { param: IsoPartParamSpec; anim: IsoAnimNode } {
  // The importer wrote turn settings (fromDeg -> toDeg): a reversed range means the axis is authored the other way.
  const sign = num(a.settings.fromDeg) <= num(a.settings.toDeg) ? 1 : -1;
  return {
    param: { type: 'number', label: a.label, default: a.default, min: a.min, max: a.max, step: 1, unit: '°' },
    anim: { node, animator: 'discrete:joint', settings: { axis: a.axis, sign, min: a.min, max: a.max } },
  };
}

function slide(node: string, a: AnimEntry, extra: Record<string, unknown> = {}): { param: IsoPartParamSpec; anim: IsoAnimNode } {
  const sign = num(a.settings.distance) < 0 ? -1 : 1;
  return {
    param: { type: 'number', label: a.label, default: a.default, min: a.min, max: a.max, step: 0.01, unit: 'm' },
    anim: { node, animator: 'discrete:slide', settings: { axis: a.axis, sign, min: a.min, max: a.max, ...extra } },
  };
}

const num = (v: unknown) => (typeof v === 'number' ? v : 0);

function part(id: string, slug: string, hint: string, axes: Record<string, { param: IsoPartParamSpec; anim: IsoAnimNode }>): IsoPartDefinition {
  const c = OIP_MODEL_CONTRACTS[slug]!;
  return {
    id,
    label: c.label,
    category: CATEGORY,
    hint,
    footprint: { w: c.footprint[0], h: c.footprint[1] },
    params: Object.fromEntries(Object.entries(axes).map(([k, v]) => [k, v.param])),
    animNodes: Object.fromEntries(Object.entries(axes).map(([k, v]) => [k, v.anim])),
    model: oipModelPath(slug),
    instanced: false,
  };
}

function robotAxes() {
  const anim = OIP_MODEL_CONTRACTS['six-axis-robot']!.anim;
  return Object.fromEntries(['j1', 'j2', 'j3', 'j4', 'j5', 'j6'].map((j) => [j, joint(`anim.${j}`, anim[`anim.${j}`]!)]));
}

function gantryAxes() {
  const anim = OIP_MODEL_CONTRACTS.gantry!.anim;
  return { x: slide('anim.x', anim['anim.x']!), y: slide('anim.y', anim['anim.y']!), z: slide('anim.z', anim['anim.z']!) };
}

function agvAxes() {
  const anim = OIP_MODEL_CONTRACTS.agv!.anim;
  const lift = slide('anim.forks', anim['anim.forks']!);
  const mastEntry = anim['anim.mast']!;
  const mast = slide('anim.mast', mastEntry, { sourceParam: 'lift', ratio: 0.5 });
  mast.param = { ...mast.param, hidden: true, label: 'Mast stage (follows lift ÷ 2)' };
  return { lift, mast };
}

export function createOipParts(assetUrl: (path: string) => string = (p) => p): IsoPartDefinition[] {
  const defs = [
    part(SIX_AXIS_ROBOT, 'six-axis-robot', 'Six-axis industrial robot (static); J1..J6 in degrees, default home pose', robotAxes()),
    part(GANTRY, 'gantry', 'Cartesian gantry 4 × 2 m (static); X / Y carriages and Z lift in metres', gantryAxes()),
    part(AGV, 'agv', 'Fork AGV (static); `lift` raises the forks, the mast stage follows', agvAxes()),
  ];
  for (const d of defs) d.model = assetUrl(d.model!);
  return defs;
}
