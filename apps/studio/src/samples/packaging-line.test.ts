/**
 * The packaging-line sample: valid on the real studio host, a line whose
 * conveyors butt end to end, attachments on the belts, and (simulated
 * headless with the host's own physics parts and param resolution) cartons
 * that pass the photo-eye and queue at the raised blade.
 */
import { HOLODECK_KINDS } from '@holodeck/sdk';
import { resolveParams, type IsoPartDefinition, type IsoPlacement } from '@holodeck/editor-2.5d-react';
import { PHYSICS_PART_KIND, PhysicsScene, SimWorld, type PhysicsPartDefinition } from '@holodeck/physics';
import { buttedEnds } from '@holodeck/library-discrete';
import { describe, expect, it } from 'vitest';
import sample from '../../samples/packaging-line.holodeck.json';
import { parseDocumentText } from '../documents/io';
import { createStudioHost, hostDocumentProblems } from '../host/studio-host';
import { playgroundPackagingSample } from '../playground/playground-state';
import { PLAYGROUND_DOCUMENT_ID, PLAYGROUND_DOCUMENT_NAME } from '../playground/starter';
import { createPackagingLineDocument } from './packaging-line';

const objects = () => createPackagingLineDocument('t').body.objects;

describe('Packaging line sample', () => {
  it('imports through the real host with every part installed', async () => {
    const host = await createStudioHost();
    const result = parseDocumentText(JSON.stringify(sample), host);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(hostDocumentProblems(host, createPackagingLineDocument())).toEqual([]);
    for (const o of objects()) expect(host.registry.get(HOLODECK_KINDS.isoPart, o.object), o.object).toBeDefined();
    expect(createPackagingLineDocument('x').connections!.map((c) => c.provider)).toEqual(['holodeck.sim', 'holodeck.physics']);
  });

  it('loads as the playground document with requires filled in', async () => {
    const host = await createStudioHost();
    const doc = playgroundPackagingSample(host);
    expect(doc.id).toBe(PLAYGROUND_DOCUMENT_ID);
    expect(doc.name).toBe(PLAYGROUND_DOCUMENT_NAME);
    expect(doc.requires).toMatchObject({ 'holodeck.discrete': expect.any(String), 'holodeck.sim': expect.any(String) });
    expect(hostDocumentProblems(host, doc)).toEqual([]);
  });

  it('is one continuous line: infeed -> accumulation -> outfeed butt end to end', async () => {
    const host = await createStudioHost();
    const part = (id: string) => host.registry.get<PhysicsPartDefinition>(PHYSICS_PART_KIND, id);
    const params = (p: { object: string }) => resolveParams(host.registry.get<IsoPartDefinition>(HOLODECK_KINDS.isoPart, p.object)!, p as IsoPlacement);
    expect(buttedEnds(objects(), part, params)).toEqual([
      { a: { id: 'accumulation', end: 'in' }, b: { id: 'infeed', end: 'out' } },
      { a: { id: 'accumulation', end: 'out' }, b: { id: 'outfeed', end: 'in' } },
    ]);
  });

  it('runs headless on the host’s parts: cartons pass pe1 and queue at the raised stop1', async () => {
    const host = await createStudioHost();
    const scene = new PhysicsScene({
      placements: objects(),
      part: (id) => host.registry.get<PhysicsPartDefinition>(PHYSICS_PART_KIND, id),
      params: (p) => resolveParams(host.registry.get<IsoPartDefinition>(HOLODECK_KINDS.isoPart, p.object)!, p as IsoPlacement),
    });
    const world = await SimWorld.create({ setup: scene.setup });
    try {
      world.stepN(60 * 40);
      expect(scene.read('pe1.count')).toBeGreaterThanOrEqual(5);
      expect(scene.read('stop1.bladeUp')).toBe(true);
      expect(scene.read('stop1.holding')).toBe(true);
      const queued = world.cargo().filter((c) => c.position.x > 8 && c.position.x < 10.5);
      expect(queued.length).toBeGreaterThanOrEqual(3);
      expect(world.cargo().every((c) => c.position.x < 10.5)).toBe(true);
    } finally {
      world.dispose();
    }
  });
});
