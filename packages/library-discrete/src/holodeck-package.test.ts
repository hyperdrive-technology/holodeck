import { describe, expect, it } from 'vitest';
import { HolodeckHost, HolodeckHostError, HolodeckPackageError, checkExtensionMatchesManifest, validateHolodeckPackageManifest } from '@holodeck/sdk';
import { ISO_KINDS } from '@holodeck/editor-2.5d-react/contracts';
import { PHYSICS_PART_KIND, PHYSICS_PART_KIND_DEF } from '@holodeck/physics';
import manifest from '../holodeck.package.json';
import npmPackage from '../package.json';
import entry, { createDiscreteExtension, DISCRETE_PACKAGE_MANIFEST, discretePackage } from './holodeck-package';
import * as main from './index';

const engine = { id: 'holodeck.iso', label: 'Iso contract', apiVersion: '1.0.0', documentFormat: 'holodeck.iso.scene.v1', kinds: ISO_KINDS };

describe('discrete package contract', () => {
  it('validates with the SDK and matches the published entry and version', () => {
    expect(validateHolodeckPackageManifest(manifest)).toEqual([]);
    expect(manifest.id).toBe('holodeck.discrete');
    expect(manifest.version).toBe(npmPackage.version);
    expect(manifest.contributes).toEqual(['holodeck.iso.part', 'holodeck.iso.animator', PHYSICS_PART_KIND]);
    expect(manifest.assets).toBe('assets');
    expect(npmPackage.files).toEqual(expect.arrayContaining(['assets/**/*', 'THIRD_PARTY_NOTICES.md']));
    expect(npmPackage.exports['./holodeck-package'].import).toBe(`./${manifest.entry}`);
    expect(entry).toBe(discretePackage);
    expect(checkExtensionMatchesManifest(DISCRETE_PACKAGE_MANIFEST, createDiscreteExtension({ assetUrl: (p) => p }))).toEqual([]);
    expect(main.discretePackage).toBe(discretePackage);
  });

  it('installs into a host: iso parts at once, physics parts once a host registers the physics kind', async () => {
    const host = new HolodeckHost({ name: 'test' });
    host.registerEngine(engine);
    const report = await host.installPackage(manifest, entry, { manifestUrl: 'https://assets.example.test/discrete/holodeck.package.json' });
    expect(report.unresolvedEngines).toEqual(['holodeck.physics']);
    const parts = host.registry.list<{ id: string; model?: string }>('holodeck.iso.part');
    expect(parts).toHaveLength(9);
    expect(parts.filter((p) => p.model).map((p) => p.model)).toEqual([
      'https://assets.example.test/discrete/assets/models/oip/six-axis-robot.glb',
      'https://assets.example.test/discrete/assets/models/oip/gantry.glb',
      'https://assets.example.test/discrete/assets/models/oip/agv.glb',
    ]);
    expect(host.registry.list<{ id: string }>('holodeck.iso.animator').map((a) => a.id)).toEqual(['discrete:joint', 'discrete:slide']);
    host.registry.registerKind(PHYSICS_PART_KIND_DEF);
    // The procedural parts simulate; the OIP models are static (no physics part).
    expect(host.registry.list<{ id: string }>(PHYSICS_PART_KIND).map((p) => p.id)).toEqual(parts.filter((p) => !p.model).map((p) => p.id));
    await host.uninstallPackage(manifest.id);
    expect(host.registry.list('holodeck.iso.part')).toHaveLength(0);
    expect(host.registry.list('holodeck.iso.animator')).toHaveLength(0);
    expect(host.registry.list(PHYSICS_PART_KIND)).toHaveLength(0);
  });

  // holodeck#341 GPT review: the pre-OIP call shape must keep working.
  it('installs without asset options: the procedural parts, no OIP models', async () => {
    const host = new HolodeckHost({ name: 'test' });
    host.registerEngine(engine);
    const report = await host.installPackage(manifest, entry);
    expect(report.unresolvedEngines).toEqual(['holodeck.physics']);
    const parts = host.registry.list<{ id: string; model?: string }>('holodeck.iso.part');
    expect(parts).toHaveLength(6);
    expect(parts.every((p) => p.model === undefined)).toBe(true);
    expect(host.registry.list<{ id: string }>('holodeck.iso.animator').map((a) => a.id)).toEqual(['discrete:joint', 'discrete:slide']);
    host.registry.registerKind(PHYSICS_PART_KIND_DEF);
    expect(host.registry.list<{ id: string }>(PHYSICS_PART_KIND).map((p) => p.id)).toEqual(parts.map((p) => p.id));
    await host.uninstallPackage(manifest.id);
    expect(host.registry.list('holodeck.iso.part')).toHaveLength(0);
  });

  it('installs the OIP models from an explicit assetBase', async () => {
    const host = new HolodeckHost({ name: 'test' });
    host.registerEngine(engine);
    await host.installPackage(manifest, entry, { assetBase: 'https://cdn.example.test/discrete/assets/' });
    const models = host.registry.list<{ id: string; model?: string }>('holodeck.iso.part').flatMap((p) => (p.model ? [p.model] : []));
    expect(models).toEqual([
      'https://cdn.example.test/discrete/assets/models/oip/six-axis-robot.glb',
      'https://cdn.example.test/discrete/assets/models/oip/gantry.glb',
      'https://cdn.example.test/discrete/assets/models/oip/agv.glb',
    ]);
  });

  // holodeck#362: no context = no resolver, so no OIP parts (not page-relative GLB paths).
  it('a direct createDiscreteExtension() with no context installs the procedural parts only', async () => {
    const ext = createDiscreteExtension();
    const parts = ext.contributions['holodeck.iso.part'] as Array<{ id: string; model?: string }>;
    expect(parts).toHaveLength(6);
    expect(parts.every((p) => p.model === undefined)).toBe(true);
    expect(checkExtensionMatchesManifest(DISCRETE_PACKAGE_MANIFEST, ext)).toEqual([]);
    const host = new HolodeckHost({ name: 'test' });
    host.registerEngine(engine);
    await host.installPackage(manifest, { createExtension: () => createDiscreteExtension() });
    expect(host.registry.list<{ id: string; model?: string }>('holodeck.iso.part').filter((p) => p.model)).toEqual([]);
  });

  it('only swallows the "no asset base" error: other resolver errors still fail the install', () => {
    const noBase = () => { throw new HolodeckHostError('no asset base', 'INVALID_MANIFEST'); };
    expect(createDiscreteExtension({ assetUrl: noBase }).contributions['holodeck.iso.part']).toHaveLength(6);
    const escapes = () => { throw new HolodeckPackageError('escapes', 'ASSET_ESCAPES_PACKAGE'); };
    expect(() => createDiscreteExtension({ assetUrl: escapes })).toThrow(/escapes/);
    const otherHostError = () => { throw new HolodeckHostError('busy', 'BUSY'); };
    expect(() => createDiscreteExtension({ assetUrl: otherHostError })).toThrow(/busy/);
    const plain = () => { throw new Error('boom'); };
    expect(() => createDiscreteExtension({ assetUrl: plain })).toThrow(/boom/);
  });
});
