import { describe, expect, it } from 'vitest';
import { Euler, Quaternion, Vector3 } from 'three';
import { approach, isFiniteVec3, localToWorld, rotateYaw, yawQuat } from './math';

describe('math', () => {
  it('rotateYaw matches three.js rotation.y for every quarter turn and an odd angle', () => {
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2, 0.3]) {
      const ours = rotateYaw({ x: 1, y: 2, z: 3 }, yaw);
      const theirs = new Vector3(1, 2, 3).applyEuler(new Euler(0, yaw, 0));
      expect(ours.x).toBeCloseTo(theirs.x, 12);
      expect(ours.y).toBeCloseTo(theirs.y, 12);
      expect(ours.z).toBeCloseTo(theirs.z, 12);
    }
  });

  it('yaw +90° turns local +X onto world -Z (IsoPlacement.rotation convention)', () => {
    const v = rotateYaw({ x: 1, y: 0, z: 0 }, Math.PI / 2);
    expect(v.x).toBeCloseTo(0, 12);
    expect(v.z).toBeCloseTo(-1, 12);
  });

  it('yawQuat matches three.js', () => {
    const q = yawQuat(0.7);
    const t = new Quaternion().setFromEuler(new Euler(0, 0.7, 0));
    expect([q.x, q.y, q.z, q.w].map((n) => n.toFixed(12))).toEqual([t.x, t.y, t.z, t.w].map((n) => n.toFixed(12)));
  });

  it('localToWorld offsets then rotates', () => {
    const w = localToWorld({ x: 10, y: 0, z: 5 }, Math.PI, { x: 1, y: 0.5, z: 0 });
    expect(w.x).toBeCloseTo(9, 12);
    expect(w.y).toBe(0.5);
    expect(w.z).toBeCloseTo(5, 12);
  });

  it('approach moves by at most maxDelta and never overshoots', () => {
    expect(approach(0, 1, 0.25)).toBe(0.25);
    expect(approach(0.9, 1, 0.25)).toBe(1);
    expect(approach(1, 0, 0.25)).toBe(0.75);
    expect(approach(0.1, 0, 0.25)).toBe(0);
    expect(approach(0.5, 1, Number.NaN)).toBe(0.5);
    expect(approach(0.5, 1, -1)).toBe(0.5);
  });

  it('isFiniteVec3', () => {
    expect(isFiniteVec3({ x: 0, y: 1, z: 2 })).toBe(true);
    expect(isFiniteVec3({ x: 0, y: Number.NaN, z: 2 })).toBe(false);
    expect(isFiniteVec3({ x: 0, y: 1 })).toBe(false);
    expect(isFiniteVec3(null)).toBe(false);
  });
});
