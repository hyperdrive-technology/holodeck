/**
 * Browser check that vessel cutaways face the camera (assets/process/
 * cutaway-facing.ts) with the real WebGPU canvas: one vessel alone
 * (`editor.html?scene=cutaway`), seen from all four iso sides (Q / E) and from
 * two 3D orbit angles including straight behind. The liquid is the only
 * blue in that scene (the shell is white / grey, the outlines near-black, the
 * floor grid grey), so "how much liquid shows" is the count of blue pixels
 * (`isLiquid`). With the window fixed (before this change) the view
 * from behind showed almost none; facing the camera, every side shows about
 * as much as the home view. Needs local Chromium + WebGPU like the other
 * *-render tests.
 *
 * Shots land in artifacts/render/cutaway-*.png; HOLODECK_CUTAWAY_SHOTS=<dir>
 * copies them there too (PR evidence).
 */
import { copyFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import type { Browser, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CHROMIUM } from '../test-support/chromium';
import { launchRenderBrowser, settle, startHarness, waitForRendered, type Harness } from '../test-support/render-harness';
import { artifactsDir } from '../visual/io';

const snapDir = artifactsDir('render');
const extraShots = process.env.HOLODECK_CUTAWAY_SHOTS;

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
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${harness.origin}/editor.html?${query}`);
  await page.getByTestId('process-editor').waitFor();
  await page.waitForSelector('canvas');
  await waitForRendered(page);
  return page;
}

async function shot(page: Page, name: string): Promise<Buffer> {
  const file = path.join(snapDir, `cutaway-${name}.png`);
  const buffer = await page.locator('canvas').screenshot({ path: file });
  if (extraShots) {
    mkdirSync(extraShots, { recursive: true });
    copyFileSync(file, path.join(extraShots, `${name}.png`));
  }
  return buffer;
}

/**
 * The style's liquid (#4aa3d9 and its lighter surface / translucent tones,
 * e.g. ~(170, 200, 225)) is clearly bluer than red; the grey shell, white
 * floor and black outlines are not.
 */
function isLiquid(data: Buffer, i: number): boolean {
  const r = data[i]!;
  const b = data[i + 2]!;
  return b - r > 25 && b > 110;
}

function liquidPixels(png: Buffer): number {
  const { data } = PNG.sync.read(png);
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (isLiquid(data, i)) n++;
  return n;
}

/**
 * Liquid pixels per vessel, left to right: columns with any liquid, grouped
 * into runs separated by at least `gap` empty columns (one run per vessel
 * when the vessels do not overlap on screen).
 */
function liquidPerVessel(png: Buffer, gap = 12): number[] {
  const { data, width } = PNG.sync.read(png);
  const cols = new Array<number>(width).fill(0);
  for (let i = 0; i < data.length; i += 4) if (isLiquid(data, i)) cols[(i / 4) % width]!++;
  const runs: number[] = [];
  let empty = gap;
  for (const c of cols) {
    if (c === 0) {
      empty++;
      continue;
    }
    if (empty >= gap) runs.push(0);
    runs[runs.length - 1]! += c;
    empty = 0;
  }
  return runs;
}

/** Q / E as the user presses them (ProcessEditor's view-rotate shortcuts), then wait for the turn to land. */
async function turn(page: Page, key: 'q' | 'e') {
  await page.keyboard.press(key);
  await settle(page);
}

async function orbitDrag(page: Page, dx: number) {
  const box = (await page.locator('canvas').boundingBox())!;
  const x = box.x + 40;
  const y = box.y + 40;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(x + (dx * i) / 8, y);
  await page.mouse.up();
  await settle(page);
}

const orbitYaw = async (page: Page) => {
  const raw = (await page.locator('[data-view-mode]').first().getAttribute('data-orbit')) ?? '';
  return Number(raw.split(/[ ,]/)[0]);
};

describe.skipIf(!CHROMIUM)('vessel cutaways face the camera', () => {
  for (const vessel of ['tank', 'mixer'] as const) {
    it(`${vessel}: iso from all four sides shows the liquid as much as the home view`, async () => {
      const page = await open(`scene=cutaway&vessel=${vessel}&mode=run`);
      try {
        // Keyboard shortcuts need focus inside the editor.
        await page.getByTestId('process-editor').focus();
        const home = liquidPixels(await shot(page, `${vessel}-iso-home`));
        expect(home).toBeGreaterThan(400);
        for (const [i, side] of ['left', 'behind', 'right'].entries()) {
          await turn(page, 'q');
          const n = liquidPixels(await shot(page, `${vessel}-iso-${i + 1}-${side}`));
          // Fixed window: from behind the liquid was hidden (well under half). Facing: about the same.
          expect(n, `${vessel} after ${i + 1} Q turn(s)`).toBeGreaterThan(home * 0.75);
          expect(n).toBeLessThan(home * 1.33);
        }
        // Full circle: back home, same picture as before (the turn wraps cleanly).
        await turn(page, 'q');
        expect(Math.abs(liquidPixels(await shot(page, `${vessel}-iso-home-again`)) - home)).toBeLessThan(home * 0.02);
      } finally {
        await page.close();
      }
    }, 120_000);
  }

  it('3d: orbiting to the side and straight behind keeps the liquid in view; the signal settles', async () => {
    const page = await open('scene=cutaway&mode=run&view=3d');
    try {
      const front = liquidPixels(await shot(page, '3d-front'));
      expect(front).toBeGreaterThan(400);
      const yaw0 = await orbitYaw(page);
      // ORBIT_RAD_PER_PX 0.008: ~196 px is a quarter turn, ~393 px half.
      await orbitDrag(page, 196);
      const side = liquidPixels(await shot(page, '3d-side'));
      await orbitDrag(page, 197);
      const yaw = await orbitYaw(page);
      if (Number.isFinite(yaw0) && Number.isFinite(yaw)) {
        expect(Math.abs(Math.abs(yaw - yaw0) - Math.PI)).toBeLessThan(0.2);
      }
      const behind = liquidPixels(await shot(page, '3d-behind'));
      expect(side).toBeGreaterThan(front * 0.7);
      expect(behind).toBeGreaterThan(front * 0.7);
      expect(await page.getByTestId('process-editor').getAttribute('data-render-state')).toBe('ready');
    } finally {
      await page.close();
    }
  }, 120_000);

  it('3d: vessels left and right of the screen centre each face the camera (per-vessel direction)', async () => {
    // Three tanks in a row; from behind every one of them shows its liquid.
    const page = await open('scene=routing&mode=run&view=3d');
    try {
      const front = await shot(page, '3d-row-front');
      await orbitDrag(page, 393);
      const behind = await shot(page, '3d-row-behind');
      // The orbit swaps the outer tanks on screen (levels 0.6 / 0.3 / 0.8), so compare sorted sizes.
      const f = liquidPerVessel(front);
      const b = liquidPerVessel(behind);
      expect(f, 'three tanks with liquid in view from the front').toHaveLength(3);
      expect(b, 'three tanks with liquid in view from behind').toHaveLength(3);
      for (const n of [...f, ...b]) expect(n).toBeGreaterThan(300);
      const total = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
      expect(total(b)).toBeGreaterThan(total(f) * 0.75);
    } finally {
      await page.close();
    }
  }, 120_000);
});
