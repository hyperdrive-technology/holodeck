import { describe, expect, it } from 'vitest';
import { Color, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Vector3 } from 'three';
import { POSE_STRIDE } from '../world';
import { CARGO_COLOR, CARGO_VISUAL_INSET, FACE_SHADES, createCargoGeometry, createCargoMesh, writeCargoInstances } from './instances';

describe('cargo instances', () => {
  it('bakes the iso face shades into vertex colours (top lightest)', () => {
    const geometry = createCargoGeometry();
    const colors = geometry.getAttribute('color');
    expect(colors.count).toBe(24);
    const faceShade = (face: number) => colors.getX(face * 4);
    expect([0, 1, 2, 3, 4, 5].map(faceShade)).toEqual([FACE_SHADES.x, FACE_SHADES.x, FACE_SHADES.top, FACE_SHADES.bottom, FACE_SHADES.z, FACE_SHADES.z].map((n) => Math.fround(n)));
    expect(FACE_SHADES.top).toBeGreaterThan(FACE_SHADES.x);
  });

  it('writes pose, size and colour per instance and sets count', () => {
    const mesh = new InstancedMesh(createCargoGeometry(), new MeshBasicMaterial(), 4);
    const poses = new Float32Array(POSE_STRIDE * 4);
    poses.set([1, 2, 3, 0, Math.SQRT1_2, 0, Math.SQRT1_2, 0.4, 0.3, 0.2], 0);
    poses.set([-1, 0.5, 0, 0, 0, 0, 1, 0.6, 0.4, 0.4], POSE_STRIDE);
    writeCargoInstances(mesh, poses, 2, ['#ff0000', undefined]);
    expect(mesh.count).toBe(2);
    const m = new Matrix4();
    const p = new Vector3();
    const q = new Quaternion();
    const s = new Vector3();
    mesh.getMatrixAt(0, m);
    m.decompose(p, q, s);
    expect(p.toArray().map((n) => +n.toFixed(5))).toEqual([1, 2, 3]);
    // X and Z are inset (CARGO_VISUAL_INSET per side) so queued cartons show a seam; Y is not.
    expect(s.toArray().map((n) => +n.toFixed(5))).toEqual([0.4 - 2 * CARGO_VISUAL_INSET, 0.3, 0.2 - 2 * CARGO_VISUAL_INSET].map((n) => +n.toFixed(5)));
    expect(q.y).toBeCloseTo(Math.SQRT1_2, 5);
    const c = new Color();
    mesh.getColorAt(0, c);
    expect(c.getHexString()).toBe('ff0000');
    mesh.getColorAt(1, c);
    expect(`#${c.getHexString()}`).toBe(CARGO_COLOR);
  });

  it('a tiny carton is inset to at most half its size', () => {
    const mesh = new InstancedMesh(createCargoGeometry(), new MeshBasicMaterial(), 1);
    const poses = new Float32Array(POSE_STRIDE);
    poses.set([0, 0, 0, 0, 0, 0, 1, 0.01, 0.01, 0.01]);
    writeCargoInstances(mesh, poses, 1, []);
    const m = new Matrix4();
    mesh.getMatrixAt(0, m);
    const s = new Vector3();
    m.decompose(new Vector3(), new Quaternion(), s);
    expect(s.x).toBeCloseTo(0.005, 6);
  });

  it('createCargoMesh has its colour attribute from the start (WebGPU compiles the material once), empty and unpickable', () => {
    const mesh = createCargoMesh(createCargoGeometry(), new MeshBasicMaterial(), 8);
    expect(mesh.instanceColor?.count).toBe(8);
    expect(mesh.count).toBe(0);
    expect(mesh.frustumCulled).toBe(false);
    const hits: unknown[] = [];
    mesh.raycast({} as never, hits as never);
    expect(hits).toHaveLength(0);
  });

  it('never writes past the mesh capacity', () => {
    const mesh = new InstancedMesh(createCargoGeometry(), new MeshBasicMaterial(), 1);
    const poses = new Float32Array(POSE_STRIDE * 3).fill(1);
    writeCargoInstances(mesh, poses, 3, []);
    expect(mesh.count).toBe(1);
  });
});
