import { describe, expect, it } from 'vitest';
import { OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import { heightPerPixel, heightUnderPointer } from './EditorLayer';
import { orbitCameraPosition, orbitDistance, ORBIT_FOV_DEG } from '../iso/view-mode';

/** Screen-y (px, +down) of a world point. */
function screenY(cam: PerspectiveCamera | OrthographicCamera, p: Vector3, h: number): number {
  return (-p.clone().project(cam).y * h) / 2;
}

describe('heightPerPixel (resize handle drag)', () => {
  it('orthographic: one px of vertical drag is 1 / (zoom * upY) world units, as before', () => {
    const cam = new OrthographicCamera(-400, 400, 300, -300, 0.5, 4000);
    cam.zoom = 40;
    cam.position.set(18, 18, 18);
    cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix();
    const upY = Math.sqrt(2 / 3); // true iso
    expect(heightPerPixel(cam)).toBeCloseTo(1 / (40 * upY), 9);
  });

  it('perspective: uses the scale at the dragged point, so the top handle follows the pointer', () => {
    const h = 700;
    const target = new Vector3(2, 0, -1);
    const orbit = { yaw: 0.8, elevation: 0.5 };
    const cam = new PerspectiveCamera(ORBIT_FOV_DEG, 1.5, 0.05, 4000);
    cam.position.set(...orbitCameraPosition([target.x, target.y, target.z], orbit, orbitDistance(30, h)));
    cam.lookAt(target);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    const top = new Vector3(target.x, 3, target.z);
    const perPx = heightPerPixel(cam, h, top);
    // Raising the point by perPx * 10 moves it ~10 px up on screen.
    const moved = screenY(cam, top, h) - screenY(cam, top.clone().setY(top.y + perPx * 10), h);
    expect(moved).toBeGreaterThan(9.9);
    expect(moved).toBeLessThan(10.1);
    // Without the point it falls back to zoom (1 on a perspective camera): wrong by a lot.
    expect(heightPerPixel(cam)).not.toBeCloseTo(perPx, 2);
  });
});

describe('heightUnderPointer (3D height handle, holodeck#357)', () => {
  const W = 1050;
  const H = 700;
  function rig(target: Vector3, orbit: { yaw: number; elevation: number }, zoom: number) {
    const cam = new PerspectiveCamera(ORBIT_FOV_DEG, W / H, 0.05, 4000);
    cam.position.set(...orbitCameraPosition([target.x, target.y, target.z], orbit, orbitDistance(zoom, H)));
    cam.lookAt(target);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    return cam;
  }
  const toPx = (cam: PerspectiveCamera, p: Vector3): [number, number] => {
    const n = p.clone().project(cam);
    return [((n.x + 1) / 2) * W, ((1 - n.y) / 2) * H];
  };

  it('the review case: a 200 px drag lands the handle on the cursor (the screen-delta drag overshot to ~224 px)', () => {
    const target = new Vector3(0, 0, 0);
    const cam = rig(target, { yaw: 0.8, elevation: 0.5 }, 30);
    const start = new Vector3(0, 3, 0);
    const [sx, sy] = toPx(cam, start);
    const y0 = heightUnderPointer(cam, { width: W, height: H }, sx, sy, 0, 0, 3)!;
    expect(y0).toBeCloseTo(3, 6);
    const y = heightUnderPointer(cam, { width: W, height: H }, sx, sy - 200, 0, 0, 3)!;
    const [, landed] = toPx(cam, new Vector3(0, 3 + (y - y0), 0));
    expect(Math.abs(landed - (sy - 200))).toBeLessThan(0.5);
    // The old drag: 200 px x the scale measured at the start height.
    const old = 3 + 200 * heightPerPixel(cam, H, start);
    const [, oldLanded] = toPx(cam, new Vector3(0, old, 0));
    expect(Math.abs(oldLanded - (sy - 200))).toBeGreaterThan(15);
  });

  it('off-centre parts (converging verticals), sideways pointer slop and long drags both ways stay on the cursor', () => {
    const cam = rig(new Vector3(1, 0, -2), { yaw: 2.4, elevation: 0.35 }, 45);
    for (const [wx, wz] of [[6, -1], [-4, 3], [1, -2]] as const) {
      const [sx, sy] = toPx(cam, new Vector3(wx, 2, wz));
      for (const drag of [-400, -120, 90, 160]) {
        const y = heightUnderPointer(cam, { width: W, height: H }, sx + 7, sy + drag, wx, wz, 2);
        expect(y).not.toBeNull();
        // The handle lands on the pointer's row along the projected line (sideways slop ignored).
        const [lx, ly] = toPx(cam, new Vector3(wx, y!, wz));
        const [ax, ay] = toPx(cam, new Vector3(wx, 2, wz));
        const [bx, by] = toPx(cam, new Vector3(wx, 3, wz));
        // Closest point of the screen line to the pointer.
        const dx = bx - ax;
        const dy = by - ay;
        const t = ((sx + 7 - ax) * dx + (sy + drag - ay) * dy) / (dx * dx + dy * dy);
        expect(Math.hypot(lx - (ax + t * dx), ly - (ay + t * dy))).toBeLessThan(0.5);
      }
    }
  });

  it('is null seen straight down (the caller falls back to the screen-delta drag)', () => {
    const cam = rig(new Vector3(0, 0, 0), { yaw: 0, elevation: Math.PI / 2 - 1e-4 }, 30);
    expect(heightUnderPointer(cam, { width: W, height: H }, W / 2, H / 2 - 50, 0, 0, 1)).toBeNull();
  });
});
