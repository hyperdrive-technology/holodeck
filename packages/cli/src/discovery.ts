/**
 * Importers installed in the current project: dependencies of ./package.json
 * whose name contains `importer`. Every export that implements the SDK's
 * `Importer` counts. A package may also export named configuration presets
 * (`presets` or `DEFAULT_CONFIGS`) for `generate --preset`.
 */
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Importer, ImporterConfig } from '@holodeck/sdk';

export interface FoundImporter {
  packageName: string;
  importer: Importer;
  presets: Readonly<Record<string, ImporterConfig>>;
}

const isImporter = (v: unknown): v is Importer => {
  const i = v as Partial<Importer> | null;
  return !!i && typeof i === 'object' && typeof i.id === 'string' && typeof i.import === 'function' && Array.isArray(i.supportedFormats);
};

export async function discoverImporters(cwd: string = process.cwd()): Promise<FoundImporter[]> {
  let manifest: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  try {
    manifest = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const names = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }).filter((n) => n.includes('importer'));
  const require = createRequire(join(cwd, 'package.json'));
  const found: FoundImporter[] = [];
  for (const name of names.sort()) {
    let loaded: Record<string, unknown>;
    try {
      loaded = await import(pathToFileURL(require.resolve(name)).href);
    } catch (error) {
      throw new Error(`Could not load importer package ${name} (is it built?): ${error instanceof Error ? error.message : String(error)}`);
    }
    // A CommonJS build arrives as `default` = module.exports.
    const inner = loaded.default && typeof loaded.default === 'object' && !isImporter(loaded.default) ? loaded.default : {};
    const exports = { ...(inner as Record<string, unknown>), ...loaded };
    const presets = (exports.presets ?? exports.DEFAULT_CONFIGS ?? {}) as Record<string, ImporterConfig>;
    const seen = new Set<string>();
    for (const value of Object.values(exports)) {
      if (!isImporter(value) || seen.has(value.id)) continue;
      seen.add(value.id);
      found.push({ packageName: name, importer: value, presets });
    }
  }
  return found;
}
