/**
 * Procedural geometry for the discrete parts, in the part's local frame
 * (origin = floor centre, +X = working direction, metres). Plain three.js:
 * meshes carry Holodeck finish material NAMES (`hd.white`, `hd.shaded`,
 * `hd.accent` with its base colour), and the editor's `applyHolodeckStyle`
 * turns them into the iso look and adds the outlines, exactly as it does for
 * Blender GLBs (editor-2.5d-react assets/process/apply-style.ts). Sizes come
 * from dims.ts, the same numbers the colliders use.
 */

import { BoxGeometry, BufferGeometry, CylinderGeometry, Group, Mesh, MeshBasicMaterial, type Material } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { beamDims, bladeDims, conveyorDims, DECK_THICKNESS, GUARD_HEIGHT, GUARD_THICKNESS, zoneDims } from './dims';

type Params = Readonly<Record<string, unknown>>;
type FinishName = 'hd.white' | 'hd.shaded' | 'hd.accent';

/** Default accents (per part, not themed; a part's `color` param beats them). */
export const DISCRETE_COLORS = Object.freeze({
  belt: '#3d434a',
  roller: '#9aa3ad',
  spawner: '#f2b632',
  despawner: '#5b8def',
  beamClear: '#62c370',
  beamBlocked: '#e0453a',
  blade: '#e0453a',
});

const colorOr = (p: Params, key: string, fallback: string) => {
  const v = p[key];
  return typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v) ? v : fallback;
};

/** Builds a group whose materials are shared per finish+colour within that group. */
class Builder {
  readonly group = new Group();
  private readonly materials = new Map<string, Material>();

  material(name: FinishName, color?: string): Material {
    const key = `${name}|${color ?? ''}`;
    let m = this.materials.get(key);
    if (!m) {
      m = new MeshBasicMaterial({ name, color: color ?? '#ffffff' });
      this.materials.set(key, m);
    }
    return m;
  }

  add(name: string, geometry: BufferGeometry, finish: FinishName, at: [number, number, number], options: { color?: string; edges?: boolean; threshold?: number } = {}): Mesh {
    const mesh = new Mesh(geometry, this.material(finish, options.color));
    mesh.name = name;
    mesh.position.set(...at);
    if (options.edges === false) mesh.userData.hd_edges = false;
    if (options.threshold !== undefined) mesh.userData.hd_edge_threshold = options.threshold;
    this.group.add(mesh);
    return mesh;
  }

  box(name: string, size: [number, number, number], at: [number, number, number], finish: FinishName, options?: { color?: string; edges?: boolean }): Mesh {
    return this.add(name, new BoxGeometry(...size), finish, at, options);
  }
}

/** Leg x positions: both ends, and at most every 2 m between. */
export function legPositions(length: number): number[] {
  const bays = Math.max(1, Math.ceil(length / 2));
  const inset = 0.1;
  const span = length - 2 * inset;
  return Array.from({ length: bays + 1 }, (_, i) => -length / 2 + inset + (span * i) / bays);
}

function conveyorFrame(b: Builder, p: Params): void {
  const { length, width, height, guards } = conveyorDims(p);
  const frameH = 0.12;
  const frameTop = guards ? height + GUARD_HEIGHT : height;
  for (const side of [-1, 1] as const) {
    const z = side * (width / 2 + GUARD_THICKNESS / 2);
    b.box(`frame.${side < 0 ? 'l' : 'r'}`, [length, frameH + (frameTop - height), GUARD_THICKNESS], [0, frameTop - (frameH + frameTop - height) / 2, z], 'hd.white');
  }
  const legH = height - frameH;
  if (legH > 0.02) {
    for (const [i, x] of legPositions(length).entries()) {
      for (const side of [-1, 1] as const) {
        b.box(`leg.${i}.${side < 0 ? 'l' : 'r'}`, [0.05, legH, 0.05], [x, legH / 2, side * (width / 2 + GUARD_THICKNESS / 2)], 'hd.shaded');
      }
    }
  }
}

export function buildBeltConveyor(p: Params): Group {
  const b = new Builder();
  const { length, width, height } = conveyorDims(p);
  b.box('belt', [length, DECK_THICKNESS, width], [0, height - DECK_THICKNESS / 2, 0], 'hd.accent', { color: colorOr(p, 'color', DISCRETE_COLORS.belt) });
  for (const end of [-1, 1] as const) {
    const drum = new CylinderGeometry(0.05, 0.05, width, 12).rotateX(Math.PI / 2);
    b.add(`drum.${end < 0 ? 'in' : 'out'}`, drum, 'hd.shaded', [end * (length / 2 - 0.05), height - 0.05, 0], { threshold: 40 });
  }
  conveyorFrame(b, p);
  return b.group;
}

/** Roller centres along local X at `pitch`, inset half a pitch from each end. */
export function rollerPositions(length: number, pitch: number): number[] {
  const n = Math.max(1, Math.floor(length / pitch));
  const start = -((n - 1) * pitch) / 2;
  return Array.from({ length: n }, (_, i) => start + i * pitch);
}

export const ROLLER_RADIUS = 0.024;

export function buildRollerConveyor(p: Params): Group {
  const b = new Builder();
  const { length, width, height } = conveyorDims(p);
  const pitch = Math.min(0.3, Math.max(0.05, typeof p.pitch === 'number' && Number.isFinite(p.pitch) ? p.pitch : 0.1));
  const rollers = rollerPositions(length, pitch).map((x) =>
    new CylinderGeometry(ROLLER_RADIUS, ROLLER_RADIUS, width, 8).rotateX(Math.PI / 2).translate(x, height - ROLLER_RADIUS, 0),
  );
  // One merged mesh: hundreds of rollers stay one draw call. Round ends would outline as rings; no edges.
  b.add('rollers', mergeGeometries(rollers)!, 'hd.accent', [0, 0, 0], { color: colorOr(p, 'color', DISCRETE_COLORS.roller), edges: false });
  for (const r of rollers) r.dispose();
  conveyorFrame(b, p);
  return b.group;
}

export function buildBoxSpawner(p: Params): Group {
  const b = new Builder();
  const top = (typeof p.height === 'number' && Number.isFinite(p.height) ? p.height : 0.75) + 0.9;
  const hx = 0.4;
  const hz = 0.42;
  for (const [i, [x, z]] of ([[-hx, -hz], [hx, -hz], [-hx, hz], [hx, hz]] as const).entries()) {
    b.box(`post.${i}`, [0.04, top, 0.04], [x, top / 2, z], 'hd.white');
  }
  b.box('band.x0', [2 * hx + 0.04, 0.08, 0.04], [0, top - 0.04, -hz], 'hd.accent', { color: colorOr(p, 'color', DISCRETE_COLORS.spawner) });
  b.box('band.x1', [2 * hx + 0.04, 0.08, 0.04], [0, top - 0.04, hz], 'hd.accent', { color: colorOr(p, 'color', DISCRETE_COLORS.spawner) });
  b.box('band.z0', [0.04, 0.08, 2 * hz], [-hx, top - 0.04, 0], 'hd.white');
  b.box('band.z1', [0.04, 0.08, 2 * hz], [hx, top - 0.04, 0], 'hd.white');
  return b.group;
}

export function buildDespawner(p: Params): Group {
  const b = new Builder();
  const { size } = zoneDims(p);
  const wall = 0.03;
  const h = Math.min(0.5, size.y);
  const color = DISCRETE_COLORS.despawner;
  b.box('bin.floor', [size.x, 0.02, size.z], [0, 0.01, 0], 'hd.shaded');
  b.box('bin.x0', [wall, h, size.z], [-size.x / 2 + wall / 2, h / 2, 0], 'hd.white');
  b.box('bin.x1', [wall, h, size.z], [size.x / 2 - wall / 2, h / 2, 0], 'hd.white');
  b.box('bin.z0', [size.x, h, wall], [0, h / 2, -size.z / 2 + wall / 2], 'hd.white');
  b.box('bin.z1', [size.x, h, wall], [0, h / 2, size.z / 2 - wall / 2], 'hd.white');
  b.box('bin.rim', [size.x + 0.02, 0.04, 0.06], [0, h, -size.z / 2], 'hd.accent', { color });
  return b.group;
}

export function buildPhotoEye(p: Params): Group {
  const b = new Builder();
  const { height, span } = beamDims(p);
  const blocked = p.blocked === true;
  for (const side of [-1, 1] as const) {
    const z = side * (span / 2 + 0.03);
    b.box(`post.${side < 0 ? 'emitter' : 'reflector'}`, [0.03, height + 0.05, 0.03], [0, (height + 0.05) / 2, z], 'hd.white');
    b.box(`head.${side < 0 ? 'emitter' : 'reflector'}`, [0.06, 0.06, 0.05], [0, height, z - side * 0.01], side < 0 ? 'hd.accent' : 'hd.shaded', {
      color: blocked ? DISCRETE_COLORS.beamBlocked : DISCRETE_COLORS.beamClear,
    });
  }
  b.box('beam', [0.008, 0.008, span], [0, height, 0], 'hd.accent', { color: blocked ? DISCRETE_COLORS.beamBlocked : DISCRETE_COLORS.beamClear, edges: false });
  return b.group;
}

export function buildBladeStop(p: Params): Group {
  const b = new Builder();
  const { height, width, rise, thickness } = bladeDims(p);
  const up = p.raised !== false;
  b.box('housing', [0.12, 0.2, width * 0.7], [0, height - DECK_THICKNESS - 0.1, 0], 'hd.shaded');
  b.box('blade', [thickness, rise, width], [0, up ? height + rise / 2 : height - rise / 2 - DECK_THICKNESS, 0], 'hd.accent', { color: DISCRETE_COLORS.blade });
  return b.group;
}

/** Dispose every geometry and material of a built group. */
export function disposeGroup(group: Group): void {
  const materials = new Set<Material>();
  group.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(m);
  });
  for (const m of materials) m.dispose();
}
