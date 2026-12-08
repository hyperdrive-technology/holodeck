import { Group, Matrix4, OrthographicCamera, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { cameraOffset } from '../../src/iso/pan';
import { initialIsoPose, lerpPose, rotatePose, toggleTopDown, type IsoPose } from '../../src/iso/pose';
import { FLAT_FOV_DEG, ISO_ELEVATION, ORBIT_FOV_DEG } from '../../src/iso/view-mode';
import {
  createCameraFacingInput,
  cutawayLocalTurn,
  cutawayWorldTurn,
  globalCameraWallAngle,
  HOME_CAMERA_WALL_ANGLE,
  parentWallYaw,
  perspectiveWeight,
  readCameraFacing,
  topDownAmount,
  wrapAngle,
  yawToWallAngle,
} from './cutaway-facing';

const DEG = Math.PI / 180;
const HOME = initialIsoPose();

/** The orthographic camera IsoRig places for `pose` around `target` (same calls as IsoCanvas). */
function orthoAt(pose: IsoPose, target: [number, number, number] = [0, 0, 0]) {
  const cam = new OrthographicCamera(-1, 1, 1, -1, 0.1, 5000);
  const [x, y, z] = cameraOffset(pose);
  cam.position.set(x + target[0], y + target[1], z + target[2]);
  cam.lookAt(target[0], target[1], target[2]);
  return readCameraFacing(cam, createCameraFacingInput());
}

/** A perspective camera at `distance` from `target`, at orbit yaw / elevation (view-mode.ts convention). */
function perspAt(yaw: number, elevation: number, distance: number, fovDeg = ORBIT_FOV_DEG, target: [number, number, number] = [0, 0, 0]) {
  const cam = new PerspectiveCamera(fovDeg, 1, 0.1, 5000);
  const h = distance * Math.cos(elevation);
  cam.position.set(target[0] + h * Math.cos(yaw), target[1] + distance * Math.sin(elevation), target[2] + h * Math.sin(yaw));
  cam.up.set(0, 1, 0);
  cam.lookAt(target[0], target[1], target[2]);
  return readCameraFacing(cam, createCameraFacingInput());
}

/** Smallest difference between two angles. */
function angleDiff(a: number, b: number) {
  return Math.abs(wrapAngle(a - b));
}

describe('cutaway facing: constants and helpers', () => {
  it('the home iso camera sits at wall angle pi/4, the default window centre (TANK_WINDOW_YAW 45)', () => {
    expect(HOME_CAMERA_WALL_ANGLE).toBeCloseTo(Math.PI / 4, 12);
    expect(yawToWallAngle(0)).toBeCloseTo(Math.PI / 2, 12); // camera on +X = wall angle 90 (e)
    expect(yawToWallAngle(Math.PI / 2)).toBeCloseTo(0, 12); // camera on +Z = wall angle 0 (s)
  });

  it('wrapAngle lands in (-pi, pi] and keeps pi', () => {
    expect(wrapAngle(0)).toBe(0);
    expect(wrapAngle(Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(wrapAngle(-Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(wrapAngle(2 * Math.PI + 0.1)).toBeCloseTo(0.1, 12);
    expect(wrapAngle(-2 * Math.PI - 0.1)).toBeCloseTo(-0.1, 12);
    expect(Object.is(wrapAngle(-0), -0)).toBe(false);
  });

  it('perspectiveWeight: 0 for orthographic and at the flat fov, 1 at the orbit fov, linear between', () => {
    expect(perspectiveWeight({ perspective: false, fovDeg: 40 })).toBe(0);
    expect(perspectiveWeight({ perspective: true, fovDeg: FLAT_FOV_DEG })).toBe(0);
    expect(perspectiveWeight({ perspective: true, fovDeg: ORBIT_FOV_DEG })).toBe(1);
    expect(perspectiveWeight({ perspective: true, fovDeg: 90 })).toBe(1);
    expect(perspectiveWeight({ perspective: true, fovDeg: 1 })).toBe(0);
    expect(perspectiveWeight({ perspective: true, fovDeg: (FLAT_FOV_DEG + ORBIT_FOV_DEG) / 2 })).toBeCloseTo(0.5, 12);
  });

  it('topDownAmount: 0 at and below the iso elevation, 1 straight down', () => {
    expect(topDownAmount(Math.sin(ISO_ELEVATION))).toBeCloseTo(0, 12);
    expect(topDownAmount(Math.sin(20 * DEG))).toBe(0);
    expect(topDownAmount(0)).toBe(0);
    expect(topDownAmount(-0.5)).toBe(0);
    expect(topDownAmount(1)).toBe(1);
    expect(topDownAmount(1.5)).toBe(1);
    const mid = topDownAmount(Math.sin(60 * DEG));
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
  });

  it('globalCameraWallAngle falls back to minus screen-up when the camera looks straight down', () => {
    const back = { x: 0, y: 1, z: 0 };
    // Screen-up towards -Z: the camera's "near" side is +Z, wall angle 0.
    expect(globalCameraWallAngle({ back, up: { x: 0, y: 0, z: -1 } })).toBeCloseTo(0, 12);
    expect(globalCameraWallAngle({ back, up: { x: -1, y: 0, z: 0 } })).toBeCloseTo(Math.PI / 2, 12);
  });

  it('parentWallYaw reads the yaw of a rotated parent and is 0 for identity', () => {
    expect(parentWallYaw(new Matrix4().elements)).toBe(0);
    for (const a of [0.3, Math.PI / 2, -2, Math.PI]) {
      const m = new Matrix4().compose(new Vector3(4, 1, -3), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), a), new Vector3(1, 1, 1));
      expect(angleDiff(parentWallYaw(m.elements), a)).toBeLessThan(1e-9);
    }
  });

  it('cutawayLocalTurn takes the parent yaw off and wraps', () => {
    expect(cutawayLocalTurn(0, 0)).toBe(0);
    expect(cutawayLocalTurn(0, Math.PI / 2)).toBeCloseTo(-Math.PI / 2, 12);
    expect(cutawayLocalTurn(3, -1)).toBeCloseTo(wrapAngle(4), 12);
  });
});

describe('cutaway facing: orthographic iso and 2D', () => {
  it('the home iso view turns nothing (pixel-identical to the fixed window)', () => {
    expect(cutawayWorldTurn(orthoAt(HOME), 0, 0)).toBeCloseTo(0, 9);
    // Orthographic: the same turn for every vessel, wherever it stands.
    expect(cutawayWorldTurn(orthoAt(HOME), 40, -25)).toBeCloseTo(0, 9);
    expect(cutawayWorldTurn(orthoAt(HOME, [12, 0, 7]), -30, 3)).toBeCloseTo(0, 9);
  });

  it('each Q/E quarter turn turns the window the same quarter turn, all the way round', () => {
    let pose = HOME;
    for (let k = 1; k <= 8; k++) {
      pose = rotatePose(pose, 1);
      // Camera yaw +pi/2 => camera wall angle -pi/2 => window turns -pi/2.
      expect(angleDiff(cutawayWorldTurn(orthoAt(pose), 0, 0), (-k * Math.PI) / 2)).toBeLessThan(1e-9);
    }
    pose = HOME;
    for (let k = 1; k <= 8; k++) {
      pose = rotatePose(pose, -1);
      expect(angleDiff(cutawayWorldTurn(orthoAt(pose), 0, 0), (k * Math.PI) / 2)).toBeLessThan(1e-9);
    }
  });

  it('the window centre ends up on the camera side in every iso quarter', () => {
    let pose = HOME;
    for (let k = 0; k < 4; k++) {
      const turn = cutawayWorldTurn(orthoAt(pose), 0, 0);
      const windowCentre = HOME_CAMERA_WALL_ANGLE + turn;
      expect(angleDiff(windowCentre, yawToWallAngle(pose.yaw))).toBeLessThan(1e-9);
      pose = rotatePose(pose, 1);
    }
  });

  it('the home 2D view turns nothing, and 2D keeps the turn of the iso view it came from', () => {
    const iso = HOME.radius;
    expect(cutawayWorldTurn(orthoAt(toggleTopDown(HOME, iso)), 0, 0)).toBeCloseTo(0, 6);
    let pose = HOME;
    for (let k = 0; k < 4; k++) {
      const isoTurn = cutawayWorldTurn(orthoAt(pose), 5, 5);
      const topTurn = cutawayWorldTurn(orthoAt(toggleTopDown(pose, iso)), 5, 5);
      expect(angleDiff(isoTurn, topTurn)).toBeLessThan(1e-6);
      pose = rotatePose(pose, -1);
    }
  });

  it('the window does not move at all while the view tips between iso and 2D (no popping)', () => {
    for (const start of [HOME, rotatePose(HOME, 1), rotatePose(rotatePose(HOME, -1), -1)]) {
      const isoTurn = cutawayWorldTurn(orthoAt(start), 0, 0);
      const top = toggleTopDown(start, start.radius);
      for (let i = 0; i <= 20; i++) {
        const t = i / 20;
        expect(angleDiff(cutawayWorldTurn(orthoAt(lerpPose(start, top, t)), 0, 0), isoTurn)).toBeLessThan(1e-6);
        expect(angleDiff(cutawayWorldTurn(orthoAt(lerpPose(top, start, t)), 0, 0), isoTurn)).toBeLessThan(1e-6);
      }
    }
  });
});

describe('cutaway facing: perspective (3D)', () => {
  it('each vessel faces its own direction to the camera, not one global angle', () => {
    // Camera due +Z of the origin, looking at it.
    const cam = perspAt(Math.PI / 2, 30 * DEG, 20);
    const towards = (vx: number, vz: number) => Math.atan2(cam.position.x - vx, cam.position.z - vz);
    for (const [vx, vz] of [
      [0, 0],
      [-8, 0],
      [8, 0],
      [3, -6],
    ] as const) {
      const turn = cutawayWorldTurn(cam, vx, vz);
      expect(angleDiff(HOME_CAMERA_WALL_ANGLE + turn, towards(vx, vz))).toBeLessThan(1e-9);
    }
    // Left and right of the screen centre really do differ.
    expect(angleDiff(cutawayWorldTurn(cam, -8, 0), cutawayWorldTurn(cam, 8, 0))).toBeGreaterThan(0.5);
  });

  it('faces the camera exactly at high elevations too (no 2D offset once the fov is open)', () => {
    for (const elev of [40 * DEG, 70 * DEG, 88 * DEG]) {
      const cam = perspAt(1.1, elev, 30);
      const towards = Math.atan2(cam.position.x - 2, cam.position.z - 1);
      expect(angleDiff(HOME_CAMERA_WALL_ANGLE + cutawayWorldTurn(cam, 2, 1), towards)).toBeLessThan(1e-9);
    }
  });

  it('orbiting a full circle turns the window smoothly the whole way (no jumps between steps)', () => {
    let prev = cutawayWorldTurn(perspAt(0, 35 * DEG, 25), 3, -2);
    for (let i = 1; i <= 720; i++) {
      const yaw = (i / 720) * 2 * Math.PI;
      const turn = cutawayWorldTurn(perspAt(yaw, 35 * DEG, 25), 3, -2);
      // 0.5 deg of camera yaw never turns the window more than a few degrees.
      expect(angleDiff(turn, prev)).toBeLessThan(3 * DEG);
      expect(turn).toBeGreaterThan(-Math.PI - 1e-12);
      expect(turn).toBeLessThanOrEqual(Math.PI + 1e-12);
      prev = turn;
    }
  });

  it('the home view in 3D (iso direction) matches iso for a vessel at the target', () => {
    const cam = perspAt(HOME.yaw, ISO_ELEVATION, 40);
    expect(cutawayWorldTurn(cam, 0, 0)).toBeCloseTo(0, 9);
  });

  it('a nearly flat perspective camera (start of iso -> 3D) uses the orthographic direction', () => {
    const ortho = cutawayWorldTurn(orthoAt(rotatePose(HOME, 1)), 9, -4);
    const flat = perspAt(rotatePose(HOME, 1).yaw, ISO_ELEVATION, 400, FLAT_FOV_DEG);
    expect(angleDiff(cutawayWorldTurn(flat, 9, -4), ortho)).toBeLessThan(1e-9);
  });

  it('2D -> 3D starts where 2D left off and moves continuously to facing the camera', () => {
    // 2D home (yaw pi/2), then the 3D enter animation: fov FLAT -> ORBIT, elevation ~90 -> iso.
    const top = toggleTopDown(HOME, HOME.radius);
    const twoD = cutawayWorldTurn(orthoAt(top), 6, 4);
    let prev = cutawayWorldTurn(perspAt(top.yaw, 89.9 * DEG, 400, FLAT_FOV_DEG), 6, 4);
    expect(angleDiff(prev, twoD)).toBeLessThan(1e-3);
    for (let i = 1; i <= 40; i++) {
      const t = i / 40;
      const fov = FLAT_FOV_DEG + (ORBIT_FOV_DEG - FLAT_FOV_DEG) * t;
      const elev = 89.9 * DEG + (ISO_ELEVATION - 89.9 * DEG) * t;
      const turn = cutawayWorldTurn(perspAt(top.yaw, elev, 400 - 380 * t, fov), 6, 4);
      expect(angleDiff(turn, prev)).toBeLessThan(10 * DEG);
      prev = turn;
    }
    const cam = perspAt(top.yaw, ISO_ELEVATION, 20);
    expect(angleDiff(prev, cutawayWorldTurn(cam, 6, 4))).toBeLessThan(1e-9);
  });

  it('a vessel exactly under the camera falls back to the global direction (no NaN)', () => {
    const cam = perspAt(0.7, 60 * DEG, 10);
    const turn = cutawayWorldTurn(cam, cam.position.x, cam.position.z);
    expect(Number.isFinite(turn)).toBe(true);
    expect(angleDiff(turn, yawToWallAngle(0.7) - HOME_CAMERA_WALL_ANGLE)).toBeLessThan(1e-9);
  });
});

describe('cutaway facing: camera under a rotated parent rig (world space)', () => {
  it('gives the same turn as the equivalent unparented camera', () => {
    const flat = new OrthographicCamera(-1, 1, 1, -1, 0.1, 5000);
    flat.position.set(10, 8, 10);
    flat.lookAt(0, 0, 0);
    const rig = new Group();
    rig.rotation.y = Math.PI;
    const child = new OrthographicCamera(-1, 1, 1, -1, 0.1, 5000);
    rig.add(child);
    // Local pose that lands on world (10, 8, 10) looking at the origin.
    child.position.set(-10, 8, -10);
    child.lookAt(-0, 0, -0);
    rig.updateMatrixWorld(true);
    const a = readCameraFacing(flat, createCameraFacingInput());
    const b = readCameraFacing(child, createCameraFacingInput());
    expect(b.position.x).toBeCloseTo(10);
    expect(b.position.z).toBeCloseTo(10);
    expect(cutawayWorldTurn(b, 0, 0)).toBeCloseTo(cutawayWorldTurn(a, 0, 0));
  });
});
