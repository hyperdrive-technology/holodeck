import { Command } from 'commander';
import { readInput } from '../input';
import { problemsOf } from '../inspect';

export function validateCommand(): Command {
  return new Command('validate')
    .description('Validate a document, a scene file or an importer input file')
    .argument('<input>', 'Input file path')
    .option('-t, --type <type>', 'Force an importer')
    .action(async (path: string, options: { type?: string }) => {
      const { kind, problems } = await problemsOf(await readInput(path), options.type);
      if (problems.length) throw new Error(`Invalid ${kind}:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
      console.log(`Valid ${kind}`);
    });
}
