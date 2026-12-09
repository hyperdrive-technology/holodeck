/**
 * Browser check for the Iso | 2D | 3D view toggle (iso/view-mode.ts) with the
 * real WebGPU canvas: a switch animates and then settles the rendered signal,
 * iso -> 3D -> iso lands on the same picture, an orbit drag turns the camera
 * and settles (no perpetual animation), Edit mode still drags parts in 3D,
 * and the PNG export captures the perspective view. Needs local Chromium +
 * WebGPU like the other *-render tests.
 *
 * Review shots land in artifacts/render/view-3d-*.png; set
 * HOLODECK_VIEW3D_SHOTS=<dir> to also copy them somewhere (the lane brief
 * wants them in /tmp/hd-shots/view-3d).
 */
import { copyFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import type { Browser, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CHROMIUM } from '../test-support/chromium';
import { launchRenderBrowser, settle, startHarness, waitForRendered, animationFrames, type Harness } from '../test-support/render-harness';
import { artifactsDir } from '../visual/io';
import type { IsoSceneFile } from '../iso/scene';

const snapDir = artifactsDir('render');
const extraShots = process.env.HOLODECK_VIEW3D_SHOTS;

let harness: Harness;
let browser: Browser;

beforeAll(async () => {
  if (!CHROMIUM) return;
  harness = await startHarness('editor');
  browser = await launchRenderBrowser();
}, 30_000);

afterAll(async () => {
  await browser?.close();
  await harness?.close();
});

async function open(query: string, viewport = { width: 1280, height: 760 }): Promise<Page> {
  const page = await browser.newPage({ viewport });
  await page.goto(`${harness.origin}/editor.html?${query}`);
  await page.getByTestId('process-editor').waitFor();
  await page.waitForSelector('canvas');
  await waitForRendered(page);
  return page;
}

async function shot(page: Page, name: string): Promise<Buffer> {
  const file = path.join(snapDir, `view-3d-${name}.png`);
  const buffer = await page.locator('canvas').screenshot({ path: file });
  if (extraShots) {
    mkdirSync(extraShots, { recursive: true });
    copyFileSync(file, path.join(extraShots, `${name}.png`));
  }
  return buffer;
}

const canvasAttr = (page: Page, name: string) => page.locator('[data-view-mode]').first().getAttribute(name).then((v) => v ?? '');
const scene = (page: Page) => page.evaluate(() => (window as unknown as { __scene: IsoSceneFile }).__scene);

/** Mean absolute RGB difference (0..255) of two same-size PNGs. */
function meanDiff(a: Buffer, b: Buffer): number {
  const pa = PNG.sync.read(a);
  const pb = PNG.sync.read(b);
  expect([pa.width, pa.height]).toEqual([pb.width, pb.height]);
  let sum = 0;
  for (let i = 0; i < pa.data.length; i += 4) {
    sum += Math.abs(pa.data[i]! - pb.data[i]!) + Math.abs(pa.data[i + 1]! - pb.data[i + 1]!) + Math.abs(pa.data[i + 2]! - pb.data[i + 2]!);
  }
  return sum / ((pa.data.length / 4) * 3);
}

async function drag(page: Page, from: [number, number], by: [number, number], button: 'left' | 'right' = 'left', steps = 6) {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down({ button });
  for (let i = 1; i <= steps; i++) await page.mouse.move(from[0] + (by[0] * i) / steps, from[1] + (by[1] * i) / steps);
  await page.mouse.up({ button });
  await settle(page);
}

/** Pixels of a PNG matching `match`, as canvas CSS-px coordinates (the screenshot is 1:1 at dpr 1). */
function pixels(png: Buffer, match: (r: number, g: number, b: number) => boolean): { x: number; y: number }[] {
  const img = PNG.sync.read(png);
  const out: { x: number; y: number }[] = [];
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      if (match(img.data[i]!, img.data[i + 1]!, img.data[i + 2]!)) out.push({ x, y });
    }
  }
  return out;
}

/**
 * Milliseconds the canvas's rendered signal stays pending after `act`: an
 * animated camera move holds it for the whole animation, so this is at least
 * the animation length however fast the machine is (a jump that only takes a
 * slow machine long to draw can pass, never fail, the >= check).
 */
async function pendingMs(page: Page, act: () => Promise<void>): Promise<number> {
  await page.evaluate(() => {
    const w = window as unknown as { __pending: { t: number; s: string | null }[]; __stopPending?: boolean };
    w.__pending = [];
    w.__stopPending = false;
    const el = document.querySelector('[data-view-mode]');
    const tick = () => {
      w.__pending.push({ t: performance.now(), s: el?.getAttribute('data-render-state') ?? null });
      if (!w.__stopPending) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await act();
  await settle(page);
  return page.evaluate(() => {
    const w = window as unknown as { __pending: { t: number; s: string | null }[]; __stopPending?: boolean };
    w.__stopPending = true;
    const first = w.__pending.findIndex((f) => f.s !== 'ready');
    if (first < 0) return 0;
    const back = w.__pending.findIndex((f, i) => i > first && f.s === 'ready');
    return (back < 0 ? w.__pending[w.__pending.length - 1]!.t : w.__pending[back]!.t) - w.__pending[first]!.t;
  });
}

const orbitYaw = async (page: Page) => Number((await canvasAttr(page, 'data-orbit')).split(',')[0]);
/** Same direction (yaw equal modulo whole turns). */
const expectSameYaw = (a: number, b: number) => expect(Math.cos(a - b)).toBeCloseTo(1, 6);

describe.skipIf(!CHROMIUM)('view modes (iso | 2d | 3d)', () => {
  it('iso -> 3d -> iso: animates, settles, and comes back to the same picture; 2D and 3D shots for review', async () => {
    const page = await open('mode=run');
    try {
      expect(await canvasAttr(page, 'data-view-mode')).toBe('iso');
      expect(await canvasAttr(page, 'data-projection')).toBe('orthographic');
      const isoShot = await shot(page, 'iso');

      await page.getByTestId('view-mode-3d').click();
      // The switch animates (render hold), then lands in perspective.
      await settle(page);
      expect(await canvasAttr(page, 'data-view-mode')).toBe('3d');
      expect(await canvasAttr(page, 'data-projection')).toBe('perspective');
      expect(await page.getByTestId('view-mode').getAttribute('data-view-mode')).toBe('3d');
      const d3 = await shot(page, '3d-entered');
      expect(meanDiff(isoShot, d3)).toBeGreaterThan(0.5); // perspective is visibly different

      await page.getByTestId('view-mode-iso').click();
      await settle(page);
      expect(await canvasAttr(page, 'data-projection')).toBe('orthographic');
      const back = await shot(page, 'iso-after-3d');
      expect(meanDiff(isoShot, back)).toBeLessThan(0.5);

      await page.getByTestId('view-mode-2d').click();
      await settle(page);
      expect(await canvasAttr(page, 'data-view-mode')).toBe('2d');
      await shot(page, '2d');
      const reported = await page.evaluate(() => (window as unknown as { __viewModes: string[] }).__viewModes);
      expect(reported).toEqual(['3d', 'iso', '2d']);
    } finally {
      await page.close();
    }
  }, 90_000);

  it('3d: left drag orbits (two angles), right drag pans, wheel dollies; the rendered signal settles each time', async () => {
    const page = await open('mode=run&view=3d');
    try {
      expect(await canvasAttr(page, 'data-projection')).toBe('perspective');
      const box = (await page.locator('canvas').boundingBox())!;
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      const orbit0 = await canvasAttr(page, 'data-orbit');
      const target0 = await canvasAttr(page, 'data-iso-target');
      await drag(page, [cx, cy], [220, -60]);
      const orbit1 = await canvasAttr(page, 'data-orbit');
      expect(orbit1).not.toBe(orbit0);
      expect(await canvasAttr(page, 'data-iso-target')).toBe(target0); // orbit does not pan
      await shot(page, '3d-angle-a');

      // Settled means settled: a few more frames change nothing (no damping / inertia loop).
      const rendered = await page.locator('[data-view-mode]').first().getAttribute('data-holodeck-rendered');
      await animationFrames(page, 6);
      expect(await page.locator('[data-view-mode]').first().getAttribute('data-holodeck-rendered')).toBe(rendered);
      expect(await page.getByTestId('process-editor').getAttribute('data-render-state')).toBe('ready');

      await drag(page, [cx, cy], [-420, 90]);
      await shot(page, '3d-angle-b');

      await drag(page, [cx, cy], [120, 40], 'right');
      expect(await canvasAttr(page, 'data-iso-target')).not.toBe(target0);

      const zoomBefore = Number(await page.getByTestId('process-editor').getAttribute('data-zoom'));
      await page.mouse.move(cx, cy);
      await page.mouse.wheel(0, -120);
      await settle(page);
      expect(Number(await page.getByTestId('process-editor').getAttribute('data-zoom'))).toBeGreaterThan(zoomBefore);
    } finally {
      await page.close();
    }
  }, 90_000);

  it('Edit mode in 3d: dragging a part still moves it; empty floor orbits', async () => {
    const page = await open('scene=routing&view=3d');
    try {
      const box = (await page.locator('canvas').boundingBox())!;
      const tankBefore = (await scene(page)).objects.find((o) => o.id === 'tank-2')!;
      // Fit centres the scene, so the middle tank's body is at the canvas centre (as in iso).
      await drag(page, [box.x + box.width / 2, box.y + box.height / 2], [160, 0]);
      const tankAfter = (await scene(page)).objects.find((o) => o.id === 'tank-2')!;
      expect([tankAfter.x, tankAfter.y]).not.toEqual([tankBefore.x, tankBefore.y]);

      const orbit0 = await canvasAttr(page, 'data-orbit');
      await drag(page, [box.x + 60, box.y + 60], [120, 0]);
      expect(await canvasAttr(page, 'data-orbit')).not.toBe(orbit0);
    } finally {
      await page.close();
    }
  }, 90_000);

  it('3d zoom above the ortho range survives a host that echoes the camera back (Studio)', async () => {
    const page = await open('mode=run&view=3d&echoCamera=1');
    try {
      const box = (await page.locator('canvas').boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      for (let i = 0; i < 11; i++) await page.mouse.wheel(0, -120); // fit ~27 * 1.2^11 ~ 200, room for + below MAX_ZOOM_3D
      await settle(page);
      const zoomed = Number(await page.getByTestId('process-editor').getAttribute('data-zoom'));
      expect(zoomed).toBeGreaterThan(150);
      // The debounced report arrives and is fed back as the `camera` prop.
      await page.waitForFunction(() => {
        const cams = (window as unknown as { __cameras: { zoom: number }[] }).__cameras;
        return cams.length > 0 && cams[cams.length - 1]!.zoom > 150;
      });
      await settle(page);
      expect(Number(await page.getByTestId('process-editor').getAttribute('data-zoom'))).toBeCloseTo(zoomed, 1);
      // The +/- buttons keep the 3D range too (review of holodeck#353).
      await page.getByRole('button', { name: '+', exact: true }).click();
      await settle(page);
      const plus = Number(await page.getByTestId('process-editor').getAttribute('data-zoom'));
      expect(plus).toBeGreaterThan(zoomed);
      await page.getByRole('button', { name: '−', exact: true }).click();
      await settle(page);
      expect(Number(await page.getByTestId('process-editor').getAttribute('data-zoom'))).toBeCloseTo(zoomed, 0);
      // Leaving 3D clamps to the ortho range.
      await page.getByTestId('view-mode-iso').click();
      await settle(page);
      expect(Number(await page.getByTestId('process-editor').getAttribute('data-zoom'))).toBe(80);
    } finally {
      await page.close();
    }
  }, 90_000);

  it('3d: Q / E and reset view animate (holodeck#355), instantly under reduced motion; shots of the labels from four sides (holodeck#358)', async () => {
    const page = await open('mode=run&view=3d');
    try {
      const yaw0 = await orbitYaw(page);
      const box0 = (await page.locator('canvas').boundingBox())!;
      await shot(page, 'labels-side-0');
      // E turns the orbit by -90 degrees and animates: the rendered signal is held for the whole turn.
      const held = await pendingMs(page, () => page.keyboard.press('KeyE'));
      expect(await orbitYaw(page)).toBeCloseTo(yaw0 - Math.PI / 2, 4);
      expect(held).toBeGreaterThanOrEqual(360); // VIEW_ANIM_SECONDS = 0.45 s, minus frame slop
      await shot(page, 'labels-side-1');
      await page.keyboard.press('KeyE');
      await settle(page);
      await shot(page, 'labels-side-2'); // behind the home side: labels must read left-to-right
      await page.keyboard.press('KeyE');
      await settle(page);
      await shot(page, 'labels-side-3');
      const turned = await shot(page, 'reset-before');

      // Reset view animates back to the direction 3D was entered from.
      const beforeReset = await orbitYaw(page);
      const heldReset = await pendingMs(page, () => page.getByRole('button', { name: 'reset view' }).click());
      expectSameYaw(await orbitYaw(page), yaw0);
      // The short way back (90 degrees after three E presses), not 270 the long way round.
      expect(Math.abs((await orbitYaw(page)) - beforeReset)).toBeCloseTo(Math.PI / 2, 4);
      expect(heldReset).toBeGreaterThanOrEqual(360);

      // A drag started mid-turn takes over from the orientation on screen, not the turn's destination
      // (review of holodeck#364: it jumped ~90 degrees). The drag starts within a frame or two of E, so
      // the camera has turned only a little; the destination would be yaw - pi/2 + the drag.
      {
        const cx = box0.x + box0.width / 2;
        const cy = box0.y + box0.height / 2;
        const dragged = 10 * 0.008; // ORBIT_RAD_PER_PX
        // The turn lasts 0.45 s of wall time; on a loaded CI sandbox the Playwright round trips can
        // outlast it (boat CI, 2026-12-08: the drag started after the turn had landed, so "not the
        // destination" could not hold). Precondition, not a sleep: the drag must start < 250 ms after E
        // (the turn is a linear 450 ms); if it started later, reset and retry.
        let midTurn = false;
        let yawBefore = 0;
        for (let attempt = 0; attempt < 8 && !midTurn; attempt++) {
          yawBefore = await orbitYaw(page);
          // Page-side clock: E keydown to pointerdown, in the page's own time (the render state is not a
          // reliable "still turning" signal: it also reads busy for frames after the turn lands; boat CI
          // 2026-12-08 passed that check and still got the landed orbit).
          await page.evaluate(() => {
            const w = window as unknown as { __kd?: number; __pd?: number };
            w.__kd = undefined;
            w.__pd = undefined;
            window.addEventListener('keydown', () => (w.__kd ??= performance.now()), { capture: true, once: true });
            window.addEventListener('pointerdown', () => (w.__pd ??= performance.now()), { capture: true, once: true });
          });
          await page.keyboard.press('KeyE');
          await animationFrames(page, 1);
          await page.mouse.move(cx, cy);
          await page.mouse.down();
          await page.mouse.move(cx + 5, cy);
          await page.mouse.move(cx + 10, cy);
          await page.mouse.up();
          midTurn = await page.evaluate(() => {
            const w = window as unknown as { __kd?: number; __pd?: number };
            return w.__kd !== undefined && w.__pd !== undefined && w.__pd - w.__kd < 250; // linear 450 ms turn: at 250 ms it is ~0.7 rad short of landing (the assertion needs > 0.15)
          });
          await settle(page);
          if (!midTurn) {
            await page.getByRole('button', { name: 'reset view' }).click();
            await settle(page);
          }
        }
        expect(midTurn, 'could not start a drag inside the 0.45 s turn in 8 attempts').toBe(true);
        // Not the destination (fails if the drag jumped), and the drag itself applied.
        expect(await orbitYaw(page)).toBeGreaterThan(yawBefore - Math.PI / 2 + dragged + 0.15);
        // Back to the home direction for the reduced-motion checks below.
        await page.getByRole('button', { name: 'reset view' }).click();
        await settle(page);
      }

      // Fit during a turn is absolute: it lands on the home direction, it is not re-based like a
      // drag (review of holodeck#364: Fit stayed up to 90 degrees off).
      await page.keyboard.press('KeyE');
      await animationFrames(page, 1);
      await page.getByRole('button', { name: 'fit', exact: true }).click();
      await settle(page);
      expectSameYaw(await orbitYaw(page), yaw0);

      // An orbit drag is not animated: it settles as soon as the drag ends (glued to the pointer).
      const box = box0;
      await drag(page, [box.x + box.width / 2, box.y + box.height / 2], [80, 0]);

      // Reduced motion switched on mid-turn: the next (instant) turn releases the cut-short turn's
      // render hold, so the signal settles (review of holodeck#364; it stayed pending before).
      await page.keyboard.press('KeyE');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.keyboard.press('KeyQ');
      await settle(page, 5_000);
      await page.emulateMedia({ reducedMotion: 'no-preference' });

      // Reduced motion: the same turn lands without the hold, on the same picture.
      await page.getByRole('button', { name: 'reset view' }).click();
      await settle(page);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      for (let i = 0; i < 3; i++) {
        await page.keyboard.press('KeyE');
        await settle(page);
      }
      expectSameYaw(await orbitYaw(page), yaw0 - (3 * Math.PI) / 2);
      expect(meanDiff(turned, await shot(page, 'reset-before-reduced'))).toBeLessThan(0.5);
    } finally {
      await page.close();
    }
  }, 90_000);

  it('3d fit keeps a large flat plant in frame (holodeck#356): all four corner pads visible, inside the margin', async () => {
    // Wide and short, like the review case (1200 x 600): the ortho fit x 0.8 cut off the near corner here.
    const page = await open('mode=run&view=3d&scene=flat', { width: 1400, height: 640 });
    try {
      const png = await shot(page, 'fit-flat');
      const { width, height } = PNG.sync.read(png);
      const red = pixels(png, (r, g, b) => r > 200 && g < 90 && b < 90);
      expect(red.length).toBeGreaterThan(40);
      const xs = red.map((p) => p.x);
      const ys = red.map((p) => p.y);
      const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      // Inside the frame with room to spare (the fit keeps a 6% margin; allow for the pads' own size).
      expect(minX).toBeGreaterThan(width * 0.02);
      expect(maxX).toBeLessThan(width * 0.98);
      expect(minY).toBeGreaterThan(height * 0.02);
      expect(maxY).toBeLessThan(height * 0.98);
      // All four pads: red in every quadrant of the pads' bounding box.
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        expect(red.some((p) => Math.sign(p.x - cx) === sx && Math.sign(p.y - cy) === sy)).toBe(true);
      }
      // And it is a fit, not a zoomed-out view: the pads span most of one dimension.
      expect(Math.max((maxX - minX) / width, (maxY - minY) / height)).toBeGreaterThan(0.6);
    } finally {
      await page.close();
    }
  }, 90_000);

  it('3d: the height handle stays on the cursor through a long drag (holodeck#357)', async () => {
    const page = await open('scene=resize&view=3d');
    try {
      const box = (await page.locator('canvas').boundingBox())!;
      // Select the column (fit centres it) so its handles show, then dolly out so a long drag stays on the canvas.
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 + 20);
      await settle(page);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.8);
      for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 120);
      await settle(page);
      // The handles are drawn in the accent colour with no depth test: find the top one.
      const isHandle = (r: number, g: number, b: number) => Math.abs(r - 0x18) < 40 && Math.abs(g - 0xba) < 40 && Math.abs(b - 0xe6) < 40;
      const topHandle = (png: Buffer) => {
        const hits = pixels(png, isHandle);
        expect(hits.length).toBeGreaterThan(10);
        const top = Math.min(...hits.map((p) => p.y));
        const blob = hits.filter((p) => p.y < top + 14);
        return { x: blob.reduce((a, p) => a + p.x, 0) / blob.length, y: blob.reduce((a, p) => a + p.y, 0) / blob.length };
      };
      const start = topHandle(await shot(page, 'height-before'));
      const h0 = Number((await scene(page)).objects.find((o) => o.id === 'column-1')!.params!.h);
      const travel = Math.min(260, start.y - 30);
      expect(travel).toBeGreaterThan(150);
      await drag(page, [box.x + start.x, box.y + start.y], [0, -travel], 'left', 26);
      const end = topHandle(await shot(page, 'height-after'));
      const h1 = Number((await scene(page)).objects.find((o) => o.id === 'column-1')!.params!.h);
      expect(h1).toBeGreaterThan(h0 + 1);
      // The handle ends under the pointer (the screen-delta drag drifted tens of px over this distance).
      // Sideways the handle stays on its vertical line, which perspective tilts slightly.
      expect(Math.abs(end.y - (start.y - travel))).toBeLessThan(6);
      expect(Math.abs(end.x - start.x)).toBeLessThan(12);
    } finally {
      await page.close();
    }
  }, 90_000);

  it('a host that remembers 2D opens in 2D without animating from iso', async () => {
    const page = await open('mode=run&view=2d');
    try {
      expect(await canvasAttr(page, 'data-view-mode')).toBe('2d');
      const reported = await page.evaluate(() => (window as unknown as { __viewModes: string[] }).__viewModes);
      expect(reported).toEqual([]);
    } finally {
      await page.close();
    }
  }, 90_000);

  it('export in 3d captures the perspective view (tiles line up, not blank)', async () => {
    const page = await open('mode=run&view=3d');
    try {
      const result = await page.evaluate(async () => {
        const editor = (window as unknown as { __editor: { exportImage: (o: object) => Promise<{ width: number; height: number; tiles: number; blob: Blob }> } }).__editor;
        const image = await editor.exportImage({ scale: 2, tileSize: 512 });
        const bytes = new Uint8Array(await image.blob.arrayBuffer());
        let binary = '';
        for (const b of bytes) binary += String.fromCharCode(b);
        return { width: image.width, height: image.height, tiles: image.tiles, png: btoa(binary) };
      });
      expect(result.tiles).toBeGreaterThan(1);
      const png = PNG.sync.read(Buffer.from(result.png, 'base64'));
      expect([png.width, png.height]).toEqual([result.width, result.height]);
      // Downscale-compare against the live canvas: same picture, so tiling maths held for the perspective camera.
      const live = PNG.sync.read(await shot(page, '3d-live-for-export'));
      const sx = png.width / live.width;
      const sy = png.height / live.height;
      let sum = 0;
      let n = 0;
      let nonWhite = 0;
      for (let y = 4; y < live.height - 4; y += 7) {
        for (let x = 4; x < live.width - 4; x += 7) {
          const li = (y * live.width + x) * 4;
          const ei = (Math.round(y * sy) * png.width + Math.round(x * sx)) * 4;
          sum += Math.abs(live.data[li]! - png.data[ei]!) + Math.abs(live.data[li + 1]! - png.data[ei + 1]!) + Math.abs(live.data[li + 2]! - png.data[ei + 2]!);
          if (png.data[ei]! < 230) nonWhite++;
          n++;
        }
      }
      // Not blank. (0.01: the exact 3D fit of holodeck#356 frames the plant smaller than the old ortho fit x 0.8.)
      expect(nonWhite / n).toBeGreaterThan(0.01);
      expect(sum / (n * 3)).toBeLessThan(12);
    } finally {
      await page.close();
    }
  }, 90_000);
});
