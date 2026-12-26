#!/usr/bin/env node
import { createRequire } from 'node:module';
import { Command } from 'commander';
import { devCommand } from './commands/dev';
import { editCommand } from './commands/edit';
import { generateCommand } from './commands/generate';
import { infoCommand } from './commands/info';
import { validateCommand } from './commands/validate';

const { version } = createRequire(import.meta.url)('../package.json') as { version: string };

const program = new Command().name('holodeck').description('Holodeck command line').version(version);
for (const command of [generateCommand(), validateCommand(), infoCommand(), devCommand(), editCommand()]) program.addCommand(command);

try {
  await program.parseAsync(process.argv);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  // ToolError lists everything wrong with an edit.
  for (const problem of (error as { problems?: string[] }).problems ?? []) console.error(`  - ${problem}`);
  process.exitCode = 1;
}
