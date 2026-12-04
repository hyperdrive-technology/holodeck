import { describe, expect, it } from 'vitest';
import { OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import { heightPerPixel } from './EditorLayer';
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
