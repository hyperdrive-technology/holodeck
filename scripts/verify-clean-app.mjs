#!/usr/bin/env node
// Verifies the release tarballs the way a user gets them:
//   publish dist-release/ to a LOOPBACK verification registry, install into an empty React app in a
//   temp directory (no file:/link:, no source aliases), `vite build`, and render the editors in Chrome.
//
//   pnpm run build && pnpm run release:pack && node scripts/verify-clean-app.mjs [screenshot.png]
//
// That is NOT a publication: the registry is this process's child, on 127.0.0.1, and deleted afterwards.
// After publishing, repeat against the real private registry (nothing is published; NODE_AUTH_TOKEN
// needs read:packages):
//
//   NODE_AUTH_TOKEN=… node scripts/verify-clean-app.mjs --published [screenshot.png]
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sdk = resolve(process.env.HOLODECK_SDK_DIR ?? join(root, '../holodeck-sdk'));
const args = process.argv.slice(2);
const published = args.includes('--published');
const screenshot = resolve(args.find((a) => a !== '--published') ?? join(root, 'dist-release/clean-app.png'));
const port = Number(process.env.VERIFY_PORT ?? 4873);
const registry = published ? 'https://npm.pkg.github.com' : `http://127.0.0.1:${port}`;
const token = published ? process.env.NODE_AUTH_TOKEN : randomBytes(24).toString('hex');
if (!token) throw new Error('--published needs NODE_AUTH_TOKEN (read:packages)');
const work = mkdtempSync(join(tmpdir(), 'holodeck-clean-app-'));
const app = join(work, 'app');
const release = JSON.parse(readFileSync(join(root, 'dist-release/release.json'), 'utf8'));
const version = (short) => release.find((p) => p.name.endsWith(`/holodeck-${short}`)).version;

const npmrc = `@hyperdrive-technology:registry=${registry}\n//${new URL(registry).host}/:_authToken=${token}\n`;
const userconfig = join(work, 'publish.npmrc');
writeFileSync(userconfig, npmrc);
const run = (cmd, args, cwd, env = {}) =>
  execFileSync(cmd, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env }, timeout: 600_000 });

const server = published ? undefined : spawn(process.execPath, [join(root, 'scripts/verification-registry.mjs'), join(work, 'registry'), String(port)], {
  env: { ...process.env, VERIFY_TOKEN: token },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let preview;
try {
  if (server) {
    await new Promise((ok, fail) => {
      server.stdout.once('data', ok);
      server.once('exit', (code) => fail(new Error(`registry exited ${code}`)));
    });
    server.stdout.resume();

    const denied = await fetch(`${registry}/@hyperdrive-technology%2fholodeck-sdk`);
    if (denied.status !== 401) throw new Error(`anonymous read was not refused: ${denied.status}`);
    run(process.execPath, [join(sdk, 'scripts/private-release.mjs'), 'publish', '--out', join(root, 'dist-release'),
      '--registry', registry, '--yes'], root, { NPM_CONFIG_USERCONFIG: userconfig });
  }

  // --- the empty app -------------------------------------------------------------------------------
  mkdirSync(join(app, 'src'), { recursive: true });
  const alias = (short) => `npm:@hyperdrive-technology/holodeck-${short}@${version(short)}`;
  const packages = ['sdk', 'editor-2.5d-react', 'editor-2d-react', 'viewer-3d-react', 'library-process', 'cli'];
  writeFileSync(join(app, 'package.json'), JSON.stringify({
    name: 'holodeck-clean-app',
    private: true,
    type: 'module',
    dependencies: {
      ...Object.fromEntries(packages.map((p) => [`@holodeck/${p}`, alias(p)])),
      react: '19.2.5',
      'react-dom': '19.2.5',
    },
    devDependencies: { vite: '^7.0.0', typescript: '^6.0.0', '@types/react': '^19.0.0', '@types/react-dom': '^19.0.0' },
  }, null, 2));
  writeFileSync(join(app, '.npmrc'), npmrc);
  writeFileSync(join(app, 'pnpm-workspace.yaml'),
    "packages:\n  - .\nallowBuilds:\n  esbuild: true\nminimumReleaseAgeExclude:\n  - '@hyperdrive-technology/*'\n");
  writeFileSync(join(app, 'index.html'),
    '<!doctype html><html><head><link rel="icon" href="data:,"></head><body style="margin:0"><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>');
  writeFileSync(join(app, 'tsconfig.json'), JSON.stringify({
    compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', jsx: 'react-jsx', strict: true,
      noEmit: true, skipLibCheck: true, types: ['vite/client'], resolveJsonModule: true },
    include: ['src'],
  }, null, 2));
  cpSync(join(root, 'scripts/verify-clean-app.main.tsx'), join(app, 'src/main.tsx'));
  const sample = JSON.parse(readFileSync(join(root, 'apps/studio/samples/process-line.holodeck.json'), 'utf8'));
  writeFileSync(join(app, 'src/scene.json'), JSON.stringify(sample.body));

  // A published check must not be satisfied by anything this machine cached from a loopback run.
  const fresh = published ? [`--config.store-dir=${join(work, 'store')}`] : ['--prefer-offline'];
  run('pnpm', ['install', ...fresh, `--config.cache-dir=${join(work, 'cache')}`], app);

  const lock = readFileSync(join(app, 'pnpm-lock.yaml'), 'utf8');
  if (/\b(file|link|workspace):/.test(lock)) throw new Error('the lockfile contains local links');
  for (const p of packages) {
    const installed = JSON.parse(readFileSync(join(app, 'node_modules/@holodeck', p, 'package.json'), 'utf8'));
    if (installed.name !== `@hyperdrive-technology/holodeck-${p}`) throw new Error(`@holodeck/${p} is ${installed.name}`);
  }
  const reacts = readdirSync(join(app, 'node_modules/.pnpm')).filter((d) => /^react@/.test(d));
  if (reacts.length !== 1) throw new Error(`expected one React, found ${reacts.join(', ')}`);

  // The CLI as installed: its bin edits a document through the editor, then reads it back.
  run('pnpm', ['exec', 'holodeck', 'edit', 'check.holodeck.json', '--new', '--ops', '[{"op":"add","part":"tank"}]'], app);
  run('pnpm', ['exec', 'holodeck', 'validate', 'check.holodeck.json'], app);
  if (!existsSync(join(app, 'node_modules/@holodeck/cli/dist/preview/index.html'))) throw new Error('the CLI has no preview page');

  run('pnpm', ['exec', 'tsc', '-p', '.'], app);
  run('pnpm', ['exec', 'vite', 'build'], app);
  preview = spawn('pnpm', ['exec', 'vite', 'preview', '--host', '127.0.0.1', '--port', String(port + 1), '--strictPort'],
    { cwd: app, stdio: 'ignore', detached: true });
  const url = `http://127.0.0.1:${port + 1}/`;
  for (let i = 0; ; i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) break;
    if (i > 100) throw new Error('vite preview did not start');
    await new Promise((r) => setTimeout(r, 300));
  }

  // --- render --------------------------------------------------------------------------------------
  const require = createRequire(join(root, 'packages/editor-2.5d-react/package.json'));
  const { chromium } = require('playwright');
  const executablePath = process.env.HOLODECK_CHROMIUM ?? '/usr/bin/google-chrome';
  const browser = await chromium.launch({
    executablePath: existsSync(executablePath) ? executablePath : undefined,
    args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--enable-features=WebGPU,Vulkan',
      '--use-vulkan=swiftshader', '--use-webgpu-adapter=swiftshader', '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    const errors = [];
    const glbs = new Map();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('response', (r) => {
      if (r.url().endsWith('.glb')) glbs.set(r.url(), r.status());
      if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`);
    });
    await page.goto(url);
    await page.waitForFunction(() => window.__rendered === true, null, { timeout: 180_000 }).catch((e) => {
      throw new Error(`editor never reported a render: ${errors.join(' | ') || e.message}`);
    });
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(8_000);
    mkdirSync(dirname(screenshot), { recursive: true });
    await page.screenshot({ path: screenshot });
    const bad = [...glbs].filter(([, status]) => status !== 200);
    if (!glbs.size || bad.length) throw new Error(`GLB assets: ${glbs.size} fetched, failures ${JSON.stringify(bad)}`);
    if (errors.length) throw new Error(`page errors: ${errors.join(' | ')}`);
    console.log(`verify-clean-app OK (${published ? 'PUBLISHED packages from GitHub Packages' : 'LOCAL VERIFICATION registry'}): ${glbs.size} GLB assets, screenshot ${screenshot}`);
  } finally {
    await browser.close();
  }
} finally {
  if (preview) process.kill(-preview.pid);
  server?.kill();
  if (!process.env.VERIFY_KEEP) rmSync(work, { recursive: true, force: true });
  else console.log(`kept ${work}`);
}
