import { describe, expect, it } from 'vitest';
import { Box3, Color, Vector3, type Mesh, type MeshBasicMaterial, type Object3D } from 'three';
import { applyHolodeckStyle, HOLODECK_STYLE } from '@holodeck/editor-2.5d-react';
import {
  DISCRETE_COLORS,
  ROLLER_RADIUS,
  buildBeltConveyor,
  buildBladeStop,
  buildBoxSpawner,
  buildDespawner,
  buildPhotoEye,
  buildRollerConveyor,
  disposeGroup,
  legPositions,
  rollerPositions,
} from './geometry';
import { DECK_HEIGHT, GUARD_HEIGHT } from './dims';
import { visualKey } from './components';

const meshes = (root: Object3D) => {
  const out: Mesh[] = [];
  root.traverse((o) => (o as Mesh).isMesh && out.push(o as Mesh));
  return out;
};
const byName = (root: Object3D, name: string) => meshes(root).find((m) => m.name === name)!;
const boxOf = (o: Object3D) => new Box3().setFromObject(o);
const BUILDERS = { buildBeltConveyor, buildRollerConveyor, buildBoxSpawner, buildDespawner, buildPhotoEye, buildBladeStop };

describe('discrete geometry', () => {
  it.each(Object.entries(BUILDERS))('%s uses only Holodeck finish names and the editor styles it without warnings', (_, build) => {
    const group = build({});
    const names = new Set(meshes(group).map((m) => (m.material as MeshBasicMaterial).name));
    for (const n of names) expect(['hd.white', 'hd.shaded', 'hd.accent']).toContain(n);
    const dispose = applyHolodeckStyle(group, HOLODECK_STYLE);
    expect(meshes(group).filter((m) => m.userData.hdStyled).length).toBeGreaterThan(0);
    dispose();
    disposeGroup(group);
  });

  it('belt: deck top at the deck height, length × width, legs at both ends', () => {
    const g = buildBeltConveyor({ length: 6, width: 0.5, height: 0.9 });
    const belt = boxOf(byName(g, 'belt'));
    expect(belt.max.y).toBeCloseTo(0.9, 6);
    expect(belt.max.x - belt.min.x).toBeCloseTo(6, 6);
    expect(belt.max.z - belt.min.z).toBeCloseTo(0.5, 6);
    expect(((byName(g, 'belt').material as MeshBasicMaterial).color as Color).getHexString()).toBe(DISCRETE_COLORS.belt.slice(1));
    expect(legPositions(6)).toHaveLength(4);
    expect(legPositions(1)).toHaveLength(2);
    const all = boxOf(g);
    expect(all.min.y).toBeCloseTo(0, 6);
    expect(all.max.y).toBeCloseTo(0.9 + GUARD_HEIGHT, 6);
  });

  it('belt colour param tints the belt; guards=false drops the frame to the deck', () => {
    const g = buildBeltConveyor({ color: '#ff0000', guards: false });
    expect(((byName(g, 'belt').material as MeshBasicMaterial).color as Color).getHexString()).toBe('ff0000');
    expect(boxOf(g).max.y).toBeCloseTo(DECK_HEIGHT, 6);
    expect(((byName(buildBeltConveyor({ color: 'red' }), 'belt').material as MeshBasicMaterial).color as Color).getHexString()).toBe(DISCRETE_COLORS.belt.slice(1));
  });

  it('rollers: one merged, outline-free mesh, tops flush with the deck height', () => {
    const g = buildRollerConveyor({ length: 2, pitch: 0.1 });
    const rollers = byName(g, 'rollers');
    expect(rollers.userData.hd_edges).toBe(false);
    expect(boxOf(rollers).max.y).toBeCloseTo(DECK_HEIGHT, 6);
    expect(rollerPositions(2, 0.1)).toHaveLength(20);
    expect(rollerPositions(2, 0.1)[0]).toBeCloseTo(-0.95, 9);
    expect(rollerPositions(0.05, 0.1)).toHaveLength(1);
    expect(ROLLER_RADIUS).toBeLessThan(0.05);
  });

  it('photo-eye: beam at its height across its span, green when clear and red when blocked', () => {
    const clear = byName(buildPhotoEye({ height: 1, span: 0.8 }), 'beam');
    expect(boxOf(clear).getCenter(new Vector3()).y).toBeCloseTo(1, 6);
    expect(boxOf(clear).max.z - boxOf(clear).min.z).toBeCloseTo(0.8, 6);
    expect(((clear.material as MeshBasicMaterial).color as Color).getHexString()).toBe(DISCRETE_COLORS.beamClear.slice(1));
    const blocked = byName(buildPhotoEye({ blocked: true }), 'beam');
    expect(((blocked.material as MeshBasicMaterial).color as Color).getHexString()).toBe(DISCRETE_COLORS.beamBlocked.slice(1));
  });

  it('blade stop: blade above the deck when raised, below it when lowered', () => {
    expect(boxOf(byName(buildBladeStop({}), 'blade')).min.y).toBeCloseTo(DECK_HEIGHT, 6);
    expect(boxOf(byName(buildBladeStop({ raised: false }), 'blade')).max.y).toBeLessThan(DECK_HEIGHT);
  });

  it('despawner bin matches its zone footprint; spawner stands above its drop height', () => {
    const bin = boxOf(buildDespawner({ zoneLength: 1.4, zoneWidth: 0.8 }));
    expect(bin.max.x - bin.min.x).toBeCloseTo(1.42, 6); // rim overhang 1 cm each side
    expect(boxOf(buildBoxSpawner({ height: 0.6 })).max.y).toBeCloseTo(1.5, 6);
  });

  it('visualKey ignores simulation-only params so a running belt never rebuilds its mesh', () => {
    expect(visualKey({ length: 4, speed: 0.5, surfaceSpeed: 0.2 })).toBe(visualKey({ length: 4, speed: 1, surfaceSpeed: 0.4 }));
    expect(visualKey({ length: 4 })).not.toBe(visualKey({ length: 5 }));
    expect(visualKey({ blocked: false })).not.toBe(visualKey({ blocked: true }));
  });
});
