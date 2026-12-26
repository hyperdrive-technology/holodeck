import { writeFile } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';
import { Command } from 'commander';
import type { ImporterConfig } from '@holodeck/sdk';
import type { FoundImporter } from '../discovery';
import { importerFor, readInput, runImport } from '../input';

export interface ConfigOptions {
  config?: string;
  preset?: string;
  scale?: number;
  center?: boolean;
}

/** `--config` (JSON, or a preset name), then `--preset`, then the single-setting flags on top. */
export function importConfig(found: FoundImporter, options: ConfigOptions): ImporterConfig {
  let config: Record<string, unknown> = {};
  const preset = (name: string) => {
    const values = found.presets[name];
    if (!values) throw new Error(`Unknown preset '${name}'. ${found.packageName} has: ${Object.keys(found.presets).join(', ') || '(none)'}`);
    return values as Record<string, unknown>;
  };
  if (options.preset) config = { ...preset(options.preset) };
  if (options.config?.startsWith('{')) {
    try {
      config = { ...config, ...JSON.parse(options.config) };
    } catch {
      throw new Error('Invalid JSON configuration');
    }
  } else if (options.config) config = { ...preset(options.config), ...config };
  if (options.scale !== undefined) {
    if (!Number.isFinite(options.scale)) throw new Error('--scale must be a number');
    config.scale = options.scale;
  }
  if (options.center !== undefined) config.centerScene = options.center;
  return config as ImporterConfig;
}

export function generateCommand(): Command {
  return new Command('generate')
    .description('Generate a Holodeck scene from an input file')
    .argument('[input]', 'Input file path')
    .option('-i, --input <input>', 'Input file path (instead of the argument)')
    .option('-o, --output <output>', 'Output file path (default: <input>.holodeck.json)')
    .option('-t, --type <type>', 'Force an importer (auto-detected by default)')
    .option('-c, --config <config>', 'JSON configuration, or a preset name')
    .option('-p, --preset <preset>', 'Configuration preset of the importer')
    .option('--scale <scale>', 'Scale factor for positioning', Number)
    .option('--center', 'Center the scene')
    .option('--no-center', "Don't center the scene")
    .option('--dry-run', 'Print the scene without writing it')
    .option('--verbose', 'Verbose output')
    .action(async (argument: string | undefined, options) => {
      const input = options.input ?? argument;
      if (!input) throw new Error('generate needs an input file (argument or --input)');
      const source = await readInput(input);
      const found = await importerFor(source.path, options.type);
      const { scene, warnings } = await runImport(found, source.text, importConfig(found, options));
      for (const warning of warnings) console.warn(`warning: ${warning}`);
      const text = JSON.stringify(scene, null, 2);
      if (options.dryRun) return void console.log(text);
      const output = resolve(options.output ?? `${basename(source.path, extname(source.path))}.holodeck.json`);
      if (output === source.path) throw new Error('refusing to overwrite the input file; pass --output');
      await writeFile(output, text);
      if (options.verbose) console.log(`Importer: ${found.importer.name} (${found.packageName})`);
      console.log(`Generated: ${output}`);
      console.log(`  Nodes: ${scene.scene.nodes.length}`);
      console.log(`  Edges: ${scene.scene.edges.length}`);
    });
}
