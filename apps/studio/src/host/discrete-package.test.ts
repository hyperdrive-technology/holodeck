import { HOLODECK_KINDS } from '@holodeck/sdk';
import type { IsoPartDefinition } from '@holodeck/editor-2.5d-react';
import { PHYSICS_PART_KIND, PHYSICS_PROVIDER_ID } from '@holodeck/physics';
import { createOipParts, DISCRETE_ISO_PARTS, DISCRETE_PHYSICS_PARTS } from '@holodeck/library-discrete';
import { describe, expect, it } from 'vitest';
import { DISCRETE_ASSET_URLS, discreteAssetUrl } from './discrete-package';
import { createStudioHost } from './studio-host';

describe('studio discrete package', () => {
  it('bundles exactly the GLBs the package parts reference', () => {
    expect(Object.keys(DISCRETE_ASSET_URLS).sort()).toEqual(createOipParts().map((p) => p.model!).sort());
    for (const [path, url] of Object.entries(DISCRETE_ASSET_URLS)) expect(url, path).toMatch(new RegExp(path.slice('models/oip/'.length).replace('.', '\\.')));
    expect(Object.isFrozen(DISCRETE_ASSET_URLS)).toBe(true);
  });

  it('installs every part, the animators and (with the physics kind registered by the host) the physics parts', async () => {
    const host = await createStudioHost();
    const parts = host.registry.list<IsoPartDefinition>(HOLODECK_KINDS.isoPart).filter((p) => p.id.startsWith('discrete:'));
    expect(parts.map((p) => p.id)).toEqual([...DISCRETE_ISO_PARTS.map((p) => p.id), ...createOipParts().map((p) => p.id)]);
    for (const p of parts.filter((x) => x.model)) expect(Object.values(DISCRETE_ASSET_URLS)).toContain(p.model);
    expect(host.registry.list<{ id: string }>(HOLODECK_KINDS.isoAnimator).map((a) => a.id)).toEqual(expect.arrayContaining(['discrete:joint', 'discrete:slide']));
    expect(host.registry.hasKind(PHYSICS_PART_KIND)).toBe(true);
    expect(host.registry.list<{ id: string }>(PHYSICS_PART_KIND).map((p) => p.id)).toEqual(DISCRETE_PHYSICS_PARTS.map((p) => p.id));
    expect(host.registry.get(HOLODECK_KINDS.provider, PHYSICS_PROVIDER_ID)).toBeDefined();
  });

  it('refuses an asset path it did not bundle', () => {
    expect(discreteAssetUrl('models/oip/agv.glb')).toBe(DISCRETE_ASSET_URLS['models/oip/agv.glb']);
    expect(() => discreteAssetUrl('models/oip/robot.glb')).toThrow(/Unknown discrete asset/);
    expect(() => discreteAssetUrl('toString')).toThrow(/Unknown discrete asset/);
  });
});
