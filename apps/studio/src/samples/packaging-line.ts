/**
 * The packaging-line sample (`samples/packaging-line.holodeck.json`): the
 * `@holodeck/library-discrete` parts as a small line that runs with no PLC.
 *
 *   spawner -> infeed belt (photo-eye pe1) -> accumulation rollers ->
 *   outfeed belt (blade stop stop1) -> despawner bin, with the OIP six-axis
 *   robot beside the stop and a fork AGV at the end.
 *
 * Grid row y = 0, one cell = 1 m; each 4 m conveyor is centred on its
 * placement (x = 1.5, 5.5, 9.5 -> world x 0..4, 4..8, 8..12), so their ends
 * butt. Two connections, both secret-free:
 * - `sim` (holodeck.sim): `square:20` raises the blade for 10 s and drops it
 *   for 10 s, so cartons queue behind it and are then released;
 * - `physics` (holodeck.physics): the line's own outputs, shown on labels
 *   (`pe1.count`, `out.count`), the same contract a PLC would use.
 */
import type { HolodeckDocument } from '@holodeck/sdk';
import type { IsoSceneFile } from '@holodeck/editor-2.5d-react';
import sample from '../../samples/packaging-line.holodeck.json';
import { withDocumentId, withDocumentName } from '../documents/document-ops';
import { newDocumentId } from '../documents/new-document';

export const PACKAGING_LINE_SAMPLE_NAME = 'Packaging line';

/** Independent copy: edits and repeated creation must never mutate the bundled sample. */
export function createPackagingLineDocument(id = newDocumentId()): HolodeckDocument<IsoSceneFile> {
  return withDocumentId(structuredClone(sample) as HolodeckDocument<IsoSceneFile>, id);
}

/** The sample as the playground's one document (its fixed id and name). */
export function createPackagingLinePlayground(id: string, name: string): HolodeckDocument<IsoSceneFile> {
  return withDocumentName(createPackagingLineDocument(id), name);
}
