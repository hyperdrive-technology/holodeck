import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Plane, Raycaster, Vector2, Vector3, type Vector3Tuple } from 'three';
import { cameraOffset, MAX_ZOOM, MIN_ZOOM, panTarget } from './pan';
import { initialIsoPose, rotatePose, toggleTopDown, type IsoPose } from './pose';
import {
  clampZoomFor,
  dollyAtScreenPoint,
  effectiveViewMode,
  flatFrameForPose,
  frameFromOffset,
  FLAT_FOV_DEG,
  ISO_ELEVATION,
  isViewMode,
  lerpFrame,
  MAX_ELEVATION,
  MAX_ZOOM_3D,
  MIN_ELEVATION,
  orbitBy,
  orbitCameraPosition,
  orbitDistance,
  orbitFrame,
  orbitFromPose,
  ORBIT_FOV_DEG,
  panOrbitTarget,
  perspectiveClip,
  poseFromOrbit,
  poseViewMode,
  pressGesture,
  resetOrbit,
  rotateOrbit,
  snapYawTo2d,
  snapYawToIso,
  switchViewMode,
  viewTransition,
  zoomForDistance,
  type OrbitPose,
  type PressInput,
  type ViewState,
} from './view-mode';

const home = initialIsoPose(18);
const iso: ViewState = { mode: 'iso', pose: home, orbit: { yaw: 0, elevation: 0.3 } };

/** A real three.js camera placed the way OrbitRig places it, for cross-checking the pure maths. */
function orbitCamera(target: Vector3Tuple, orbit: OrbitPose, zoom: number, w: number, h: number): PerspectiveCamera {
  const cam = new PerspectiveCamera(ORBIT_FOV_DEG, w / h, 0.05, 4000);
  const p = orbitCameraPosition(target, orbit, orbitDistance(zoom, h));
  cam.position.set(...p);
  cam.lookAt(...target);
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  return cam;
}

/** Screen px (relative to the view centre, +y down) of a world point. */
function toScreen(cam: PerspectiveCamera, p: Vector3Tuple, w: number, h: number): [number, number] {
  const v = new Vector3(...p).project(cam);
  return [(v.x * w) / 2, (-v.y * h) / 2];
}

/** Ground point (plane y = planeY) under a screen offset. */
function underCursor(cam: PerspectiveCamera, ox: number, oy: number, w: number, h: number, planeY: number): Vector3Tuple {
  const ray = new Raycaster();
  ray.setFromCamera(new Vector2((ox / w) * 2, (-oy / h) * 2), cam);
  const hit = new Vector3();
  expect(ray.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), -planeY), hit)).not.toBeNull();
  return [hit.x, hit.y, hit.z];
}

describe('view modes', () => {
  it('names the three modes and reads iso / 2d from the pose', () => {
    expect(isViewMode('3d')).toBe(true);
    expect(isViewMode('2.5d')).toBe(false);
    expect(poseViewMode(home)).toBe('iso');
    expect(poseViewMode(toggleTopDown(home, home.radius))).toBe('2d');
    expect(effectiveViewMode(undefined, home)).toBe('iso');
    expect(effectiveViewMode('2d', home)).toBe('iso'); // the pose decides between the ortho modes
    expect(effectiveViewMode('3d', toggleTopDown(home, home.radius))).toBe('3d');
  });

  it('iso -> 3d starts from the iso direction; the round trip returns the same pose', () => {
    const in3d = switchViewMode(iso, '3d', home);
    expect(in3d.mode).toBe('3d');
    expect(in3d.pose).toBe(home);
    expect(in3d.orbit.yaw).toBeCloseTo(home.yaw, 12);
    expect(in3d.orbit.elevation).toBeCloseTo(ISO_ELEVATION, 12);
    const back = switchViewMode(in3d, 'iso', home);
    expect(back.mode).toBe('iso');
    expect(back.pose.yaw).toBeCloseTo(home.yaw, 12);
    expect(back.pose.radius).toBeCloseTo(home.radius, 12);
    expect(back.pose.height).toBeCloseTo(home.height, 12);
  });

  it('iso direction and the orbit camera direction agree (nothing jumps on a switch)', () => {
    for (const pose of [home, rotatePose(home, 1), rotatePose(rotatePose(home, -1), -1)]) {
      const orbit = orbitFromPose(pose);
      const [x, y, z] = cameraOffset(pose);
      const len = Math.hypot(x, y, z);
      const dir = orbitCameraPosition([0, 0, 0], orbit, 1);
      expect(dir[0]).toBeCloseTo(x / len, 9);
      expect(dir[1]).toBeCloseTo(y / len, 9);
      expect(dir[2]).toBeCloseTo(z / len, 9);
    }
  });

  it('2d -> 3d tilts to the iso elevation with the same yaw; 3d -> 2d snaps back', () => {
    const flat: ViewState = { ...iso, mode: '2d', pose: toggleTopDown(home, home.radius) };
    const in3d = switchViewMode(flat, '3d', home);
    expect(in3d.orbit).toEqual({ yaw: flat.pose.yaw, elevation: ISO_ELEVATION });
    const back = switchViewMode(in3d, '2d', home);
    expect(back.pose.radius).toBe(0);
    expect(back.pose.yaw).toBeCloseTo(flat.pose.yaw, 12);
  });

  it('leaving 3d snaps to the nearest iso / 2d yaw of the orbit', () => {
    const orbited: ViewState = { mode: '3d', pose: home, orbit: { yaw: 2.2, elevation: 0.2 } };
    const toIso = switchViewMode(orbited, 'iso', home);
    expect(toIso.pose.yaw).toBeCloseTo((3 * Math.PI) / 4, 12); // 2.356 is the nearest pi/4 + k pi/2
    expect(toIso.pose.radius).toBe(home.radius);
    const to2d = switchViewMode(orbited, '2d', home);
    expect(to2d.pose.yaw).toBeCloseTo(Math.PI / 2, 12);
    expect(to2d.pose.radius).toBe(0);
    expect(snapYawToIso(0.1)).toBeCloseTo(Math.PI / 4, 12);
    expect(snapYawToIso(-0.1)).toBeCloseTo(-Math.PI / 4, 12);
    expect(snapYawToIso(4 * Math.PI + 0.1)).toBeCloseTo(4 * Math.PI + Math.PI / 4, 12);
    expect(snapYawTo2d(0.7)).toBeCloseTo(0, 12);
    expect(poseFromOrbit({ yaw: 0.9, elevation: 1 }, 'iso', home).yaw).toBeCloseTo(Math.PI / 4, 12);
  });

  it('iso <-> 2d is still toggleTopDown, and a same-mode switch is a no-op', () => {
    const to2d = switchViewMode(iso, '2d', home);
    expect(to2d.pose).toEqual(toggleTopDown(home, home.radius));
    expect(to2d.orbit).toBe(iso.orbit);
    expect(switchViewMode(iso, 'iso', home)).toBe(iso);
  });

  it('zoom limits: 3d allows closer than ortho, leaving 3d clamps back', () => {
    expect(clampZoomFor('3d', 200)).toBe(200);
    expect(clampZoomFor('3d', 10_000)).toBe(MAX_ZOOM_3D);
    expect(clampZoomFor('3d', 1)).toBe(MIN_ZOOM);
    expect(clampZoomFor('iso', 200)).toBe(MAX_ZOOM);
    expect(clampZoomFor('2d', 1)).toBe(MIN_ZOOM);
  });
});

describe('viewTransition (buttons and controlled viewMode prop changes)', () => {
  it('entering 3d after a rotation starts from the rotated pose, not a stale orbit', () => {
    const rotated: ViewState = { mode: 'iso', pose: rotatePose(home, 1), orbit: orbitFromPose(home) };
    const t = viewTransition(rotated, 30, '3d', home);
    expect(t.mode).toBe('3d');
    expect(t.orbit?.yaw).toBeCloseTo(home.yaw + Math.PI / 2, 12);
    expect(t.pose).toBeUndefined();
    expect(t.zoom).toBeUndefined();
  });

  it('leaving 3d snaps the pose and clamps a close-up zoom to the ortho range', () => {
    const orbited: ViewState = { mode: '3d', pose: home, orbit: { yaw: 2.2, elevation: 0.3 } };
    const t = viewTransition(orbited, 200, 'iso', home);
    expect(t.pose?.yaw).toBeCloseTo((3 * Math.PI) / 4, 12);
    expect(t.zoom).toBe(MAX_ZOOM);
    expect(t.orbit).toBeUndefined();
  });

  it('is idempotent for a host that already converted (no callbacks back)', () => {
    const converted: ViewState = { mode: 'iso', pose: home, orbit: orbitFromPose(home) };
    expect(viewTransition(converted, 30, '3d', home)).toEqual({ mode: '3d' });
    const snapped: ViewState = { mode: '3d', pose: poseFromOrbit({ yaw: 0.9, elevation: 0.5 }, 'iso', home), orbit: { yaw: 0.9, elevation: 0.5 } };
    expect(viewTransition(snapped, 40, 'iso', home)).toEqual({ mode: 'iso' });
    expect(viewTransition(iso, 30, 'iso', home)).toEqual({ mode: 'iso' });
  });

  it('a controlled 2d request toggles the pose', () => {
    const t = viewTransition(iso, 30, '2d', home);
    expect(t.pose?.radius).toBe(0);
  });
});

describe('orbit', () => {
  it('drag right turns the yaw, drag down raises the camera, elevation stays in limits', () => {
    const o = { yaw: 1, elevation: 0.5 };
    expect(orbitBy(o, 100, 0).yaw).toBeGreaterThan(1);
    expect(orbitBy(o, 0, 50).elevation).toBeGreaterThan(0.5);
    expect(orbitBy(o, 0, 10_000).elevation).toBe(MAX_ELEVATION);
    expect(orbitBy(o, 0, -10_000).elevation).toBe(MIN_ELEVATION);
    expect(rotateOrbit(o, -1)).toEqual({ yaw: 1 - Math.PI / 2, elevation: 0.5 });
  });

  it('drag right moves the content right on screen (turntable feel)', () => {
    const t: Vector3Tuple = [0, 0, 0];
    const w = 800;
    const h = 600;
    const o = orbitFromPose(home);
    // A point between the target and the camera (front of the scene).
    const front = orbitCameraPosition(t, { ...o, elevation: 0 }, 3);
    const offRight: Vector3Tuple = [front[0] + 0, 0, front[2]];
    const before = toScreen(orbitCamera(t, o, 30, w, h), offRight, w, h);
    const after = toScreen(orbitCamera(t, orbitBy(o, 40, 0), 30, w, h), offRight, w, h);
    expect(after[0]).toBeGreaterThan(before[0]);
  });

  it('the camera never goes below the floor and keeps zoom as the scale at the target', () => {
    const w = 900;
    const h = 600;
    for (const zoom of [MIN_ZOOM, 20, MAX_ZOOM_3D]) {
      const o = orbitBy({ yaw: 0.3, elevation: 0.4 }, 0, -10_000);
      const t: Vector3Tuple = [2, 1.3, -4];
      const cam = orbitCamera(t, o, zoom, w, h);
      expect(cam.position.y).toBeGreaterThan(t[1]);
      // One world unit along screen-right at the target spans `zoom` px.
      const a = toScreen(cam, t, w, h);
      const right: Vector3Tuple = [t[0] - Math.sin(o.yaw) * -1 * 0 + Math.sin(o.yaw), t[1], t[2] - Math.cos(o.yaw)];
      const b = toScreen(cam, right, w, h);
      expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeCloseTo(zoom, 6);
    }
    expect(zoomForDistance(orbitDistance(33, 720), 720)).toBeCloseTo(33, 9);
  });

  it('near / far planes keep the scene inside the frustum at any distance', () => {
    for (const d of [1, 10, 120, 900]) {
      const { near, far } = perspectiveClip(d);
      expect(near).toBeLessThan(d / 10);
      expect(far).toBeGreaterThan(d + 500);
    }
  });
});

describe('3d pan and dolly', () => {
  const w = 1000;
  const h = 700;
  const t: Vector3Tuple = [3, 1.2, -2];
  const o: OrbitPose = { yaw: 0.9, elevation: 0.6 };

  it('a pan moves the target on its horizontal plane; sideways it is exact, per-frame deltas follow the pointer', () => {
    const zoom = 25;
    // Sideways: the camera slides along screen-right, the old target stays at its depth.
    const side = panOrbitTarget(t, o, zoom, 120, 0);
    expect(side[1]).toBe(t[1]);
    const s = toScreen(orbitCamera(side, o, zoom, w, h), t, w, h);
    expect(s[0]).toBeCloseTo(120, 6);
    expect(s[1]).toBeCloseTo(0, 6);
    // Up / down changes the target's depth, so it is exact to first order: a
    // per-frame delta of a few px lands within a hundredth of a px.
    const step = panOrbitTarget(t, o, zoom, 4, -3);
    const s2 = toScreen(orbitCamera(step, o, zoom, w, h), t, w, h);
    expect(Math.abs(s2[0] - 4)).toBeLessThan(0.02);
    expect(Math.abs(s2[1] + 3)).toBeLessThan(0.02);
    // Same as the ortho pan with the orbit's direction.
    expect(step).toEqual(panTarget(t, { yaw: o.yaw, radius: Math.cos(o.elevation), height: Math.sin(o.elevation) }, zoom, 4, -3));
  });

  it('dolly keeps the floor point under the cursor fixed', () => {
    const zoom = 20;
    const [ox, oy] = [-180, 140];
    const before = orbitCamera(t, o, zoom, w, h);
    const pivot = underCursor(before, ox, oy, w, h, t[1]);
    const d = dollyAtScreenPoint(t, o, zoom, zoom * 1.6, ox, oy, h);
    expect(d.zoom).toBeCloseTo(32, 9);
    expect(d.target[1]).toBe(t[1]);
    const after = orbitCamera(d.target, o, d.zoom, w, h);
    const s = toScreen(after, pivot, w, h);
    expect(s[0]).toBeCloseTo(ox, 4);
    expect(s[1]).toBeCloseTo(oy, 4);
  });

  it('dolly at the limit changes nothing; above the horizon it dollies to the centre', () => {
    expect(dollyAtScreenPoint(t, o, MAX_ZOOM_3D, MAX_ZOOM_3D * 2, 50, 50, h)).toEqual({ zoom: MAX_ZOOM_3D, target: t });
    const low: OrbitPose = { yaw: 0, elevation: MIN_ELEVATION };
    const sky = dollyAtScreenPoint(t, low, 20, 30, 0, -h / 2, h);
    expect(sky.target).toEqual(t);
  });
});

describe('mode-switch animation frames', () => {
  it('starts near-orthographic and lands exactly on the target frame', () => {
    const from = flatFrameForPose(home);
    expect(from.fovDeg).toBe(FLAT_FOV_DEG);
    const to = orbitFrame(orbitFromPose(home));
    const mid = lerpFrame(from, to, 0.5);
    expect(mid.fovDeg).toBeGreaterThan(FLAT_FOV_DEG);
    expect(mid.fovDeg).toBeLessThan(ORBIT_FOV_DEG);
    const end = lerpFrame(from, to, 1);
    expect(end.yaw).toBeCloseTo(to.yaw, 12);
    expect(end.fovDeg).toBeCloseTo(ORBIT_FOV_DEG, 9);
    expect(lerpFrame(from, to, -1).fovDeg).toBeCloseTo(FLAT_FOV_DEG, 9);
  });

  it('turns the short way round even when the pose yaw has whole turns in it', () => {
    const from = frameFromOffset([1, 1, 1], FLAT_FOV_DEG); // yaw pi/4
    const to = { yaw: Math.PI / 4 + 4 * Math.PI, elevation: 0.6, fovDeg: ORBIT_FOV_DEG };
    for (const t of [0.25, 0.5, 0.75]) {
      const f = lerpFrame(from, to, t);
      expect(Math.abs(Math.sin(f.yaw - Math.PI / 4))).toBeLessThan(1e-9);
      expect(Math.cos(f.yaw - Math.PI / 4)).toBeGreaterThan(0);
    }
  });

  it('a top-down pose stays a hair off vertical so lookAt keeps the yaw', () => {
    const f = flatFrameForPose(toggleTopDown(home, home.radius) as IsoPose);
    expect(f.elevation).toBeLessThan(Math.PI / 2);
    expect(f.elevation).toBeGreaterThan(Math.PI / 2 - 1e-3);
  });
});

describe('pointer mapping', () => {
  const base: PressInput = { mode: 'iso', button: 0, shiftKey: false, forcePan: false, claimed: false, canPan: true, canOrbit: true };
  it('iso / 2d: left drag pans, claimed presses are left to the scene', () => {
    expect(pressGesture(base)).toBe('pan');
    expect(pressGesture({ ...base, mode: '2d' })).toBe('pan');
    expect(pressGesture({ ...base, claimed: true })).toBeNull();
    expect(pressGesture({ ...base, canPan: false })).toBeNull();
  });
  it('3d: left drag orbits, Shift / right / middle / Space pan', () => {
    const d3 = { ...base, mode: '3d' as const };
    expect(pressGesture(d3)).toBe('orbit');
    expect(pressGesture({ ...d3, shiftKey: true })).toBe('pan');
    expect(pressGesture({ ...d3, button: 2 })).toBe('pan');
    expect(pressGesture({ ...d3, button: 1 })).toBe('pan');
    expect(pressGesture({ ...d3, forcePan: true, claimed: true })).toBe('pan');
    expect(pressGesture({ ...d3, claimed: true })).toBeNull();
    // Orbit works without a pan-enabled host; without orbit it falls back to pan.
    expect(pressGesture({ ...d3, canPan: false })).toBe('orbit');
    expect(pressGesture({ ...d3, canOrbit: false })).toBe('pan');
    expect(pressGesture({ ...d3, button: 2, canPan: false })).toBeNull();
    expect(pressGesture({ ...d3, button: 3 })).toBeNull();
  });
});

describe('lerpFrame for an orbit turn (holodeck#355)', () => {
  it('Q Q Q pressed during a turn keeps turning the same way (no shortest-path reversal)', () => {
    const from = { yaw: 0.3, elevation: 0.6, fovDeg: 40 };
    const to = { yaw: 0.3 + (3 * Math.PI) / 2, elevation: 0.6, fovDeg: 40 };
    expect(lerpFrame(from, to, 0.5, false).yaw).toBeCloseTo(0.3 + (3 * Math.PI) / 4, 9);
    // The mode-switch default still takes the short way.
    const short = lerpFrame(from, to, 0.5).yaw;
    expect(Math.cos(short)).toBeCloseTo(Math.cos(0.3 - Math.PI / 4), 9);
    expect(Math.sin(short)).toBeCloseTo(Math.sin(0.3 - Math.PI / 4), 9);
    expect(lerpFrame(from, to, 1, false)).toEqual(to);
  });
});

describe('resetOrbit (holodeck#364 review)', () => {
  const pose = initialIsoPose(18);
  const home = orbitFromPose(pose);
  it('after four Q presses (one revolution) reset is a no-op turn, not a full spin', () => {
    let o = home;
    for (let i = 0; i < 4; i++) o = rotateOrbit(o, 1);
    expect(resetOrbit(o, pose).yaw).toBeCloseTo(o.yaw, 9);
  });
  it('lands on the home direction by the short way, keeping the home elevation', () => {
    const turned = { yaw: home.yaw + 6 * Math.PI + 0.7, elevation: 1.1 };
    const r = resetOrbit(turned, pose);
    expect(r.elevation).toBe(home.elevation);
    expect(Math.cos(r.yaw)).toBeCloseTo(Math.cos(home.yaw), 9);
    expect(Math.sin(r.yaw)).toBeCloseTo(Math.sin(home.yaw), 9);
    expect(Math.abs(r.yaw - turned.yaw)).toBeLessThanOrEqual(Math.PI);
  });
});
