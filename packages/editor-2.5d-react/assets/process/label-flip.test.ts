import { Euler, Group, Matrix4, Object3D, OrthographicCamera, PerspectiveCamera, Quaternion } from 'three';
import { describe, expect, it } from 'vitest';
import { floorTextFacing, LABEL_FLIP_HYSTERESIS, readableFlip } from './label-flip';
import { initialIsoPose } from '../../src/iso/pose';
import { cameraOffset } from '../../src/iso/pan';
import { orbitCameraPosition } from '../../src/iso/view-mode';

/** World frame of a floor label as `Label` builds it: yaw about Y, then -90 deg about X onto the floor. */
function floorLabelFrame(yaw: number): Matrix4 {
  const outer = new Group();
  outer.rotation.set(0, yaw, 0);
  const inner = new Object3D();
  inner.rotation.set(-Math.PI / 2, 0, 0);
  outer.add(inner);
  outer.updateWorldMatrix(true, true);
  return inner.matrixWorld.clone();
}

function cameraAt(position: [number, number, number], perspective = true): Quaternion {
  const cam = perspective ? new PerspectiveCamera(40, 1.5, 0.1, 1000) : new OrthographicCamera(-1, 1, 1, -1, 0.1, 1000);
  cam.position.set(...position);
  cam.lookAt(0, 0, 0);
  return cam.quaternion.clone();
}

describe('readableFlip (hysteresis)', () => {
  it('flips only past the threshold, and back only past it the other way', () => {
    expect(readableFlip(false, 0.9)).toBe(false);
    expect(readableFlip(false, -0.05)).toBe(false); // inside the band: keep
    expect(readableFlip(false, -LABEL_FLIP_HYSTERESIS - 0.01)).toBe(true);
    expect(readableFlip(true, 0.05)).toBe(true); // inside the band: keep
    expect(readableFlip(true, LABEL_FLIP_HYSTERESIS + 0.01)).toBe(false);
    expect(readableFlip(true, null)).toBe(false);
  });

  it('a wobbling orbit drag across side-on does not flicker', () => {
    let flipped = false;
    const seen: boolean[] = [];
    for (const f of [0.3, 0.1, -0.1, 0.05, -0.15, 0.12, -0.12, 0.02]) {
      flipped = readableFlip(flipped, f);
      seen.push(flipped);
    }
    expect(seen.every((v) => v === false)).toBe(true);
  });
});

describe('floorTextFacing: labels read left-to-right from all four sides', () => {
  // Label yaw for the default label (rotationY pi/4, angle 0): 0, text along +X.
  const frame = floorLabelFrame(0);

  it('iso home view: reads left-to-right, no flip (iso / 2D pictures unchanged)', () => {
    const [x, y, z] = cameraOffset(initialIsoPose(18));
    const facing = floorTextFacing(frame, cameraAt([x, y, z], false))!;
    expect(facing).toBeGreaterThan(0.5);
    expect(readableFlip(false, facing)).toBe(false);
  });

  // Text along +X reads left-to-right while the camera is on the +Z side (camera-right has +X).
  it.each([
    ['home side (yaw 45)', Math.PI / 4, false],
    ['yaw 135', (3 * Math.PI) / 4, false],
    ['behind (yaw 225)', (5 * Math.PI) / 4, true],
    ['yaw 315', -Math.PI / 4, true],
  ] as const)('3D orbit from the %s', (_side, yaw, flips) => {
    const q = cameraAt(orbitCameraPosition([0, 0, 0], { yaw, elevation: 0.6 }, 20));
    const facing = floorTextFacing(frame, q)!;
    expect(readableFlip(false, facing)).toBe(flips);
    // After the flip the reading direction (-X) points along screen-right.
    expect(flips ? -facing : facing).toBeGreaterThan(0.5);
  });

  it('a rotated label (quarter turn) flips on its own axis, not the default one', () => {
    const turned = floorLabelFrame(Math.PI / 2); // text along -Z
    const q = cameraAt(orbitCameraPosition([0, 0, 0], { yaw: Math.PI / 4 + Math.PI, elevation: 0.6 }, 20));
    // From behind the default label, a label turned 90 degrees reads along -Z: (0,0,-1) . right.
    const facing = floorTextFacing(turned, q)!;
    expect(Math.abs(facing)).toBeGreaterThan(0.5);
  });

  it('upright text (standing, facing the camera) is not a floor text: never flips', () => {
    const upright = new Matrix4().makeRotationFromEuler(new Euler(0, Math.PI, 0));
    expect(floorTextFacing(upright, cameraAt([0, 5, -20]))).toBeNull();
  });
});
