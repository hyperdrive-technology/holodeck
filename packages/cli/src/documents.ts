/**
 * Holodeck documents, through the same code the MCP server uses: the studio's
 * document checks (DocumentStore) and the editor reducer (SceneEditor). Bundled
 * from packages/mcp/src so there is one implementation.
 */
import { DocumentStore } from '../../mcp/src/documents';
import { createMcpHost } from '../../mcp/src/host';
import { Workspace } from '../../mcp/src/workspace';

export { SceneEditor, type ConnectEnd } from '../../mcp/src/scene-editor';
export { ToolError } from '../../mcp/src/errors';
export { createIsoDocument } from '../../mcp/src/studio';
export type { IsoDoc } from '../../mcp/src/documents';
export { DocumentStore };

/** Document paths are relative to `root` and end in `.holodeck.json`. */
export async function openDocumentStore(root: string = process.cwd()): Promise<DocumentStore> {
  return new DocumentStore(await Workspace.open(root), await createMcpHost());
}
