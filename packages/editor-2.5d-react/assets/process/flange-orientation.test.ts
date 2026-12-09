/**
 * Every flange / ring must be perpendicular to its pipe axis (Des 2026-10-29,
 * reference.jpg rings). The rings are built along a local axis (pipe-geometry
 * along +Y; valve barrel along +X) and posed by a rotation; these tests apply
 * the real pose to the real geometry and check that each vertex keeps its
 * local axial coordinate along the world pipe direction, i.e. every ring
 * plane is perpendicular to the run.
 *
 * Regressions this pins: the steam-out nut (its Euler had a pi/12 yaw that tilted the nut 15° off
 * the +X run).
 */
import { describe, expect, it } from 'vitest';
import { BufferGeometry, CylinderGeometry, Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { buildPipeGeometry } from './pipe-geometry';
import { NOZZLE_FLANGE_SCALE, flangeRingGeometry, nozzleStubGeometry } from './flange';
import { pipePose } from './pipe-math';
import { STEAM_NUT_LEN, STEAM_NUT_R, STEAM_NUT_ROT, STEAM_NUT_ROT_ORDER } from './EndCap';
import { sharedValveBody } from './valve-geometry';
import { WHIRLPOOL_PRESET } from './tank-presets';
import { PROCESS_SCENE } from '../../src/iso/load-process-scene';
import { gridToWorld } from '../../src/iso/grid';

/**
 * For each vertex: axial coordinate after the pose (along `worldAxis`, from
 * `origin`) must equal its local coordinate along `localAxis`, and its
 * distance from the axis must be preserved. Both hold iff the pose maps
 * `localAxis` onto `worldAxis`, so every ring (constant local axial
 * coordinate) lands in a plane perpendicular to the world axis.
 */
function expectRingsPerpendicular(
  geometry: BufferGeometry,
  pose: Matrix4,
  localAxis: Vector3,
  worldAxis: Vector3,
) {
  const pos = geometry.getAttribute('position');
  const origin = new Vector3().setFromMatrixPosition(pose);
  const v = new Vector3();
  const w = new Vector3();
  const axisL = localAxis.clone().normalize();
  const axisW = worldAxis.clone().normalize();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const localAxial = v.dot(axisL);
    const localRadial = v.clone().addScaledVector(axisL, -localAxial).length();
    w.copy(v).applyMatrix4(pose).sub(origin);
    const worldAxial = w.dot(axisW);
    expect(worldAxial).toBeCloseTo(localAxial, 5);
    expect(w.clone().addScaledVector(axisW, -worldAxial).length()).toBeCloseTo(localRadial, 5);
  }
}

describe('flange.ts primitives', () => {
  it('flangeRingGeometry is a ring of the given size centred at y on the +Y axis', () => {
    const g = flangeRingGeometry({ radius: 0.2, scale: 1.5, length: 0.1, sides: 8, y: 2 });
    g.computeBoundingBox();
    const b = g.boundingBox!;
    expect(b.min.y).toBeCloseTo(1.95);
    expect(b.max.y).toBeCloseTo(2.05);
    expect(Math.max(b.max.x, b.max.z)).toBeCloseTo(0.3);
    g.dispose();
  });

  it('nozzleStubGeometry runs from y 0 to length with a flush flange at the free end', () => {
    const g = nozzleStubGeometry({ length: 0.5, radius: 0.1 });
    g.computeBoundingBox();
    const b = g.boundingBox!;
    expect(b.min.y).toBeCloseTo(0);
    expect(b.max.y).toBeCloseTo(0.5);
    expect(b.max.x).toBeCloseTo(0.1 * NOZZLE_FLANGE_SCALE, 2);
    // The flange (widest vertices) only lives at the free end.
    const pos = g.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      if (Math.hypot(pos.getX(i), pos.getZ(i)) > 0.11) expect(pos.getY(i)).toBeGreaterThan(0.45);
    }
    g.dispose();
  });
});

describe('routed pipe flanges and bands', () => {
  const runs: Array<[[number, number], [number, number]]> = [
    [[0, 0], [3, 0]],
    [[0, 0], [0, 3]],
    [[2, 1], [-1, 1]],
    [[1, 4], [1, -2]],
  ];

  it.each(runs)('pipePose %j -> %j maps the pipe geometry axis onto the run', (from, to) => {
    const pose = pipePose(from, to);
    const dir = new Vector3(to[0] - from[0], 0, to[1] - from[1]).normalize();
    const m = new Matrix4().compose(
      new Vector3(...pose.mid),
      new Quaternion().setFromEuler(new Euler(...pose.rotation, pose.rotationOrder)),
      new Vector3(1, 1, 1),
    );
    const geometry = buildPipeGeometry({ length: pose.length, ends: { from: 'flange', to: 'flange' } });
    expectRingsPerpendicular(geometry, m, new Vector3(0, 1, 0), dir);
    geometry.dispose();
  });

  it.each(runs)('Pipe.tsx band ring %j -> %j: group yaw + X roll keeps the band on the run axis', (from, to) => {
    // Pipe.tsx: <group rotation=[0, yaw, 0]> <mesh rotation=[pi/2, 0, 0]> <cylinderGeometry .../>
    const { yaw } = pipePose(from, to);
    const dir = new Vector3(to[0] - from[0], 0, to[1] - from[1]).normalize();
    const m = new Matrix4()
      .makeRotationFromEuler(new Euler(0, yaw, 0))
      .multiply(new Matrix4().makeRotationFromEuler(new Euler(Math.PI / 2, 0, 0)));
    const band = new CylinderGeometry(0.22, 0.22, 0.05, 6);
    expectRingsPerpendicular(band, m, new Vector3(0, 1, 0), dir);
    band.dispose();
  });
});

describe('steam-out nut', () => {
  it('is coaxial with its +X run (no yaw off the pipe)', () => {
    const steam = PROCESS_SCENE.objects.find((o) => o.id === 'pipe-steam-out-b');
    expect(steam).toBeDefined();
    const [ax, , az] = gridToWorld(steam!.x, steam!.y);
    const [bx, , bz] = gridToWorld(steam!.toX!, steam!.toY!);
    const dir = new Vector3(bx - ax, 0, bz - az).normalize();
    const m = new Matrix4().makeRotationFromEuler(new Euler(...STEAM_NUT_ROT, STEAM_NUT_ROT_ORDER));
    const nut = new CylinderGeometry(STEAM_NUT_R, STEAM_NUT_R, STEAM_NUT_LEN, 6);
    expectRingsPerpendicular(nut, m, new Vector3(0, 1, 0), dir);
    nut.dispose();
  });
});

describe('valve flanges', () => {
  // valve-geometry.ts builds the barrel + flanges along local +X; valvePose (InstancedLibrary) yaws by
  // placement.rotation. Every valve sitting on a pipe must line its flanges up with that pipe.
  const pipes = new Map(PROCESS_SCENE.objects.filter((o) => o.object === 'pipe').map((o) => [o.id, o]));
  const onPipe = PROCESS_SCENE.objects.filter((o) => o.object === 'valve' && o.onPipe);

  it('the scene has valves on pipes to check', () => {
    expect(onPipe.length).toBeGreaterThan(2);
  });

  it.each(onPipe.map((v) => [v.id, v] as const))('%s flanges are perpendicular to its pipe', (_id, valve) => {
    const pipe = pipes.get(valve.onPipe!);
    expect(pipe).toBeDefined();
    const [ax, , az] = gridToWorld(pipe!.x, pipe!.y);
    const [bx, , bz] = gridToWorld(pipe!.toX!, pipe!.toY!);
    const dir = new Vector3(bx - ax, 0, bz - az).normalize();
    const m = new Matrix4().makeRotationFromEuler(new Euler(0, valve.rotation ?? 0, 0));
    // The barrel axis is local +X; a flange is perpendicular iff +X maps onto +-dir.
    const x = new Vector3(1, 0, 0).applyMatrix4(m);
    expect(Math.abs(x.dot(dir))).toBeCloseTo(1);
    expect(sharedValveBody().getAttribute('position').count).toBeGreaterThan(0);
  });
});
