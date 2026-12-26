import { fileURLToPath } from 'node:url';
import { Command } from 'commander';
import { startDevServer } from '../dev-server';
import { importerFor, readInput, runImport } from '../input';
import { importConfig } from './generate';

export function devCommand(): Command {
  return new Command('dev')
    .description('Preview a scene file or importer input in the 2D viewer, reloading when the file changes')
    .argument('[input]', 'Input file path')
    .option('-i, --input <input>', 'Input file path (instead of the argument)')
    .option('--port <port>', 'Port', Number, 3000)
    .option('-t, --type <type>', 'Force an importer')
    .option('-c, --config <config>', 'JSON configuration, or a preset name')
    .option('-p, --preset <preset>', 'Configuration preset of the importer')
    .action(async (argument: string | undefined, options) => {
      const input = options.input ?? argument;
      if (!input) throw new Error('dev needs an input file (argument or --input)');
      const load = async () => {
        const source = await readInput(input);
        if (source.kind === 'scene') return source.scene;
        if (source.kind === 'document') throw new Error('dev previews scene files and importer inputs; open a .holodeck.json document in Holodeck Studio');
        const found = await importerFor(source.path, options.type);
        return (await runImport(found, source.text, importConfig(found, options))).scene;
      };
      const server = await startDevServer({
        input: (await readInput(input)).path,
        load,
        // dist/cli.js -> dist/preview
        assets: fileURLToPath(new URL('./preview', import.meta.url)),
        port: options.port,
        onError: (error) => console.error(error instanceof Error ? error.message : String(error)),
      });
      console.log(`Preview: ${server.url} (Ctrl+C to stop)`);
    });
}
