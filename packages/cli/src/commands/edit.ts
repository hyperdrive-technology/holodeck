import { readFile } from 'node:fs/promises';
import { Command } from 'commander';

export function editCommand(): Command {
  return new Command('edit')
    .description('Edit a Holodeck document with the editor\'s own rules')
    .argument('<document>', 'Document path, relative to the current folder, ending in .holodeck.json')
    .requiredOption('--ops <ops>', 'JSON array of operations, or a file holding one')
    .option('--new', 'Start from an empty document (the file must not exist)')
    .action(async (document: string, options: { ops: string; new?: boolean }) => {
      // Loaded on use: the editor stack is not needed by the other commands.
      const { openDocumentStore } = await import('../documents');
      const { editDocument, parseOperations } = await import('../edit');
      const text = options.ops.trimStart().startsWith('[') ? options.ops : await readFile(options.ops, 'utf8');
      const operations = parseOperations(JSON.parse(text));
      const summary = await editDocument(await openDocumentStore(), document, operations, options.new);
      for (const notice of summary.notices) console.warn(`note: ${notice}`);
      console.log(`Saved: ${summary.path} (${summary.objects} objects)`);
      if (summary.added.length) console.log(`  Added: ${summary.added.join(', ')}`);
    });
}
