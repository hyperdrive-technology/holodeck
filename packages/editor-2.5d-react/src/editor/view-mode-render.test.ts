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

async function open(query: string): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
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

async function drag(page: Page, from: [number, number], by: [number, number], button: 'left' | 'right' = 'left') {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down({ button });
  for (let i = 1; i <= 6; i++) await page.mouse.move(from[0] + (by[0] * i) / 6, from[1] + (by[1] * i) / 6);
  await page.mouse.up({ button });
  await settle(page);
}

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
      expect(nonWhite / n).toBeGreaterThan(0.02);
      expect(sum / (n * 3)).toBeLessThan(12);
    } finally {
      await page.close();
    }
  }, 90_000);
});
