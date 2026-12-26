import { Command } from 'commander';
import { readInput } from '../input';
import { infoLines } from '../inspect';

export function infoCommand(): Command {
  return new Command('info')
    .description('Show information about a document, a scene file or an importer input file')
    .argument('<input>', 'Input file path')
    .option('-t, --type <type>', 'Force an importer')
    .action(async (path: string, options: { type?: string }) => {
      console.log((await infoLines(await readInput(path), options.type)).join('\n'));
    });
}
