/** `validate` and `info` for the three kinds of input. */
import { validateScene, type SceneFile } from '@holodeck/sdk';
import { importerFor, runImport, type Input } from './input';

// The editor stack (part libraries, three) loads only when a document is involved.
const documents = () => import('./documents');

export async function problemsOf(input: Input, type?: string): Promise<{ kind: string; problems: string[] }> {
  if (input.kind === 'document') {
    const { openDocumentStore } = await documents();
    const store = await openDocumentStore();
    return { kind: 'Holodeck document', problems: store.validateText(input.text) };
  }
  if (input.kind === 'scene') return { kind: 'scene file', problems: validateScene(input.scene).errors };
  const { importer } = await importerFor(input.path, type);
  const ok = importer.validate ? await importer.validate(input.text) : true;
  return { kind: `${importer.name} input`, problems: ok ? [] : [`not accepted by ${importer.name}`] };
}

const tally = (values: string[]): string[] => {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].map(([value, count]) => `     ${value}: ${count}`);
};

function sceneInfo(scene: SceneFile): string[] {
  const { metadata } = scene;
  // Importers keep the source's own type under metadata.<source>.resourceType.
  const resourceTypes = scene.scene.nodes.flatMap((node) =>
    Object.values(node.metadata ?? {}).flatMap((v) => {
      const type = (v as { resourceType?: unknown } | null)?.resourceType;
      return typeof type === 'string' ? [type] : [];
    }),
  );
  // What the importer recorded about the source (cloud provider, region, ...).
  const sourceFields = Object.values(metadata?.extensions ?? {}).flatMap((extension) =>
    Object.entries((extension as Record<string, unknown> | null) ?? {}).flatMap(([key, value]) =>
      typeof value === 'string' || typeof value === 'number' ? [`   ${key}: ${value}`] : [],
    ),
  );
  return [
    `   Name: ${metadata?.name ?? 'N/A'}`,
    `   Description: ${metadata?.description ?? 'N/A'}`,
    `   Author: ${metadata?.author ?? 'N/A'}`,
    `   Created: ${metadata?.created ?? 'N/A'}`,
    `   Updated: ${metadata?.updated ?? 'N/A'}`,
    `   Tags: ${metadata?.tags?.join(', ') || 'None'}`,
    ...sourceFields,
    `   Nodes: ${scene.scene.nodes.length}`,
    `   Edges: ${scene.scene.edges.length}`,
    '   Node Types:',
    ...tally(scene.scene.nodes.map((n) => n.type)),
    ...(resourceTypes.length ? ['   Resource Types:', ...tally(resourceTypes)] : []),
  ];
}

export async function infoLines(input: Input, type?: string): Promise<string[]> {
  if (input.kind === 'document') {
    const { openDocumentStore } = await documents();
    const store = await openDocumentStore();
    const { document } = store.parse(input.text, input.path);
    return [
      `   Name: ${document.name}`,
      `   Engine: ${document.engine}`,
      `   Objects: ${document.body.objects.length}`,
      '   Parts:',
      ...tally(document.body.objects.map((o) => o.object)),
    ];
  }
  if (input.kind === 'scene') return sceneInfo(input.scene);
  // A source file is described by what importing it produces.
  const found = await importerFor(input.path, type);
  const { scene } = await runImport(found, input.text, {});
  return [`   Importer: ${found.importer.name}`, ...sceneInfo(scene)];
}
