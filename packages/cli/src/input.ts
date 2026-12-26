/**
 * What a command was given: a Holodeck document, an SDK scene file, or a source
 * file an installed importer understands.
 */
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import type { ImporterConfig, SceneFile } from '@holodeck/sdk';
import { discoverImporters, type FoundImporter } from './discovery';

export type Input =
  | { kind: 'document'; path: string; text: string; value: Record<string, unknown> }
  | { kind: 'scene'; path: string; text: string; scene: SceneFile }
  | { kind: 'source'; path: string; text: string };

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export async function readInput(input: string): Promise<Input> {
  const path = resolve(input);
  const text = await readFile(path, 'utf8');
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { kind: 'source', path, text };
  }
  if (isRecord(value)) {
    if (typeof value.engine === 'string' && 'body' in value) return { kind: 'document', path, text, value };
    const scene = value.scene;
    if (isRecord(scene) && Array.isArray(scene.nodes) && Array.isArray(scene.edges)) {
      return { kind: 'scene', path, text, scene: value as unknown as SceneFile };
    }
  }
  return { kind: 'source', path, text };
}

/** The importer for `path`: the one named by `type`, else the only one (or first) accepting its extension. */
export async function importerFor(path: string, type?: string): Promise<FoundImporter> {
  const found = await discoverImporters();
  if (found.length === 0) throw new Error('No importers found. Install an importer package in this project.');
  if (type) {
    const named = found.find((f) => f.importer.id === type);
    if (!named) throw new Error(`Importer '${type}' not found. Installed: ${found.map((f) => f.importer.id).join(', ')}`);
    return named;
  }
  const ext = extname(path).toLowerCase();
  const match = found.find((f) => f.importer.supportedFormats.includes(ext) || f.importer.supportedFormats.includes('*'));
  if (!match) throw new Error(`No importer found for file extension '${ext}'. Installed: ${found.map((f) => `${f.importer.id} (${f.importer.supportedFormats.join(', ')})`).join('; ')}`);
  return match;
}

/** Validate, then import. Importer errors are thrown; warnings are returned. */
export async function runImport(found: FoundImporter, text: string, config: ImporterConfig): Promise<{ scene: SceneFile; warnings: string[] }> {
  const { importer } = found;
  if (importer.validate && !(await importer.validate(text))) throw new Error(`Input validation failed (${importer.name})`);
  const result = await importer.import(text, config);
  if (result.errors?.length) throw new Error(`Import failed:\n${result.errors.map((e) => `  - ${e}`).join('\n')}`);
  return { scene: result.scene, warnings: result.warnings ?? [] };
}
