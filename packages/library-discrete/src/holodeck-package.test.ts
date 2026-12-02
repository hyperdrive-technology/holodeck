import { describe, expect, it } from 'vitest';
import { HolodeckHost, checkExtensionMatchesManifest, validateHolodeckPackageManifest } from '@holodeck/sdk';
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
    expect(manifest.contributes).toEqual(['holodeck.iso.part', PHYSICS_PART_KIND]);
    expect(npmPackage.exports['./holodeck-package'].import).toBe(`./${manifest.entry}`);
    expect(entry).toBe(discretePackage);
    expect(checkExtensionMatchesManifest(DISCRETE_PACKAGE_MANIFEST, createDiscreteExtension())).toEqual([]);
    expect(main.discretePackage).toBe(discretePackage);
  });

  it('installs into a host: iso parts at once, physics parts once a host registers the physics kind', async () => {
    const host = new HolodeckHost({ name: 'test' });
    host.registerEngine(engine);
    const report = await host.installPackage(manifest, entry);
    expect(report.unresolvedEngines).toEqual(['holodeck.physics']);
    expect(host.registry.list('holodeck.iso.part').map((p) => (p as { id: string }).id)).toHaveLength(6);
    host.registry.registerKind(PHYSICS_PART_KIND_DEF);
    expect(host.registry.list(PHYSICS_PART_KIND).map((p) => (p as { id: string }).id)).toEqual(
      host.registry.list('holodeck.iso.part').map((p) => (p as { id: string }).id),
    );
    await host.uninstallPackage(manifest.id);
    expect(host.registry.list('holodeck.iso.part')).toHaveLength(0);
    expect(host.registry.list(PHYSICS_PART_KIND)).toHaveLength(0);
  });
});
