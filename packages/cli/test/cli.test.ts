import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { importConfig } from '../src/commands/generate';
import { startDevServer } from '../src/dev-server';
import { discoverImporters } from '../src/discovery';
import { openDocumentStore } from '../src/documents';
import { editDocument, parseOperations } from '../src/edit';
import { readInput, runImport } from '../src/input';
import { infoLines, problemsOf } from '../src/inspect';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'holodeck-cli-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const scene = {
  version: '1.0.0',
  metadata: { name: 'Plant', tags: ['a'] },
  scene: { nodes: [{ id: 'n1', type: 'compute', name: 'one', metadata: { src: { resourceType: 'vm' } } }], edges: [] },
};

/** A project with one CommonJS importer package, as tsup builds them. */
async function project() {
  await writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies: { 'demo-importer': '1.0.0', other: '1.0.0' } }));
  const pkg = join(dir, 'node_modules/demo-importer');
  await mkdir(pkg, { recursive: true });
  await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: 'demo-importer', main: 'index.js' }));
  await writeFile(
    join(pkg, 'index.js'),
    `exports.presets = { small: { scale: 0.5, heightSpacing: 1 } };
     exports.demo = { id: 'demo', name: 'Demo', supportedFormats: ['.demo'],
       validate: async (t) => t === 'ok',
       import: async (_t, config) => ({ scene: { ...${JSON.stringify(scene)}, config }, warnings: [] }) };`,
  );
}

describe('importers', () => {
  it('finds the project importers and applies preset, config and flags in that order', async () => {
    await project();
    const [found, ...rest] = await discoverImporters(dir);
    expect(rest).toEqual([]);
    expect(found!.importer.id).toBe('demo');
    expect(importConfig(found!, { preset: 'small', config: '{"heightSpacing":3}', scale: 2, center: false })).toEqual({
      scale: 2,
      heightSpacing: 3,
      centerScene: false,
    });
    expect(importConfig(found!, { config: 'small' })).toEqual({ scale: 0.5, heightSpacing: 1 });
    expect(() => importConfig(found!, { preset: 'nope' })).toThrow(/Unknown preset 'nope'.*small/);
    await expect(runImport(found!, 'bad', {})).rejects.toThrow(/validation failed/);
    expect((await runImport(found!, 'ok', {})).scene.metadata.name).toBe('Plant');
  });

  it('a folder without package.json has none', async () => {
    expect(await discoverImporters(dir)).toEqual([]);
  });
});

describe('scene files', () => {
  it('are recognised, validated and described', async () => {
    const path = join(dir, 'scene.json');
    await writeFile(path, JSON.stringify(scene));
    const input = await readInput(path);
    expect(input.kind).toBe('scene');
    expect(await problemsOf(input)).toEqual({ kind: 'scene file', problems: [] });
    expect((await infoLines(input)).join('\n')).toMatch(/Name: Plant[\s\S]*compute: 1[\s\S]*vm: 1/);
  });
});

describe('edit', () => {
  it('creates and edits a document through the editor, and writes nothing when an operation is refused', async () => {
    const store = await openDocumentStore(dir);
    const created = await editDocument(store, 'p.holodeck.json', parseOperations([{ op: 'add', part: 'tank', at: { x: 2, y: 2 } }]), true);
    const [tank] = created.added;
    expect(created.objects).toBe(1);
    const path = join(dir, 'p.holodeck.json');
    expect((await problemsOf(await readInput(path))).problems).toEqual([]);
    expect((await infoLines(await readInput(path))).join('\n')).toMatch(/Objects: 1[\s\S]*tank: 1/);

    await editDocument(store, 'p.holodeck.json', [{ op: 'move', id: tank!, to: { x: 6, y: 2 } }]);
    const before = await readFile(path, 'utf8');
    expect(JSON.parse(before).body.objects[0]).toMatchObject({ x: 6, y: 2 });

    await expect(
      editDocument(store, 'p.holodeck.json', [
        { op: 'move', id: tank!, to: { x: 9, y: 9 } },
        { op: 'remove', ids: ['missing'] },
      ]),
    ).rejects.toThrow(/no object "missing"/);
    expect(await readFile(path, 'utf8')).toBe(before);
    await expect(editDocument(store, 'p.holodeck.json', [{ op: 'remove', ids: [tank!] }], true)).rejects.toThrow();
  });

  it('refuses malformed operations before touching a file', () => {
    expect(() => parseOperations([])).toThrow(/non-empty/);
    expect(() => parseOperations([{ op: 'explode' }])).toThrow(/operations\[0\]\.op/);
    expect(() => parseOperations([{ op: 'move', id: 'a', too: 1 }])).toThrow(/to, too/);
  });
});

describe('dev server', () => {
  it('serves the scene on loopback, reloads it on change and stays inside the assets folder', async () => {
    const input = join(dir, 'scene.json');
    await writeFile(input, JSON.stringify(scene));
    const assets = join(dir, 'assets');
    await mkdir(assets);
    await writeFile(join(assets, 'index.html'), '<p>preview</p>');
    await writeFile(join(dir, 'secret.txt'), 'secret');
    const server = await startDevServer({ input, assets, port: 0, load: async () => JSON.parse(await readFile(input, 'utf8')) });
    try {
      expect(await (await fetch(server.url)).text()).toBe('<p>preview</p>');
      expect((await (await fetch(`${server.url}scene.json`)).json()).metadata.name).toBe('Plant');
      expect((await fetch(`${server.url}..%2Fsecret.txt`)).status).toBe(404);
      const events = (await fetch(`${server.url}events`)).body!.getReader();
      await events.read(); // ": connected"
      await writeFile(input, JSON.stringify({ ...scene, metadata: { name: 'Changed' } }));
      expect(new TextDecoder().decode((await events.read()).value)).toContain('changed');
      expect((await (await fetch(`${server.url}scene.json`)).json()).metadata.name).toBe('Changed');
      await events.cancel();
    } finally {
      await server.close();
    }
  });
});
