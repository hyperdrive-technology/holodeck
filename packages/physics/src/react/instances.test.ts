import { describe, expect, it } from 'vitest';
import { Color, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Vector3 } from 'three';
import { POSE_STRIDE } from '../world';
import { CARGO_COLOR, FACE_SHADES, createCargoGeometry, writeCargoInstances } from './instances';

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
    expect(s.toArray().map((n) => +n.toFixed(5))).toEqual([0.4, 0.3, 0.2]);
    expect(q.y).toBeCloseTo(Math.SQRT1_2, 5);
    const c = new Color();
    mesh.getColorAt(0, c);
    expect(c.getHexString()).toBe('ff0000');
    mesh.getColorAt(1, c);
    expect(`#${c.getHexString()}`).toBe(CARGO_COLOR);
  });

  it('never writes past the mesh capacity', () => {
    const mesh = new InstancedMesh(createCargoGeometry(), new MeshBasicMaterial(), 1);
    const poses = new Float32Array(POSE_STRIDE * 3).fill(1);
    writeCargoInstances(mesh, poses, 3, []);
    expect(mesh.count).toBe(1);
  });
});
