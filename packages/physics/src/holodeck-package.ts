/**
 * Entry module of the `holodeck.physics` Holodeck package: contributes the
 * read-only `holodeck.physics` provider (provider.ts) over the process-wide
 * scene registry `physicsScenes`.
 *
 *   await host.installPackage(PHYSICS_PACKAGE_MANIFEST, physicsProviderPackage);
 *   physicsScenes.register('default', scene);   // the host that steps the world
 */

import {
  defineHolodeckPackage,
  HOLODECK_KINDS,
  parseHolodeckPackageManifest,
  type HolodeckExtension,
  type HolodeckPackageManifest,
} from '@holodeck/sdk';
import manifestJson from '../holodeck.package.json';
import { createPhysicsProvider, type PhysicsSceneRegistry } from './provider';

export const PHYSICS_PACKAGE_MANIFEST: HolodeckPackageManifest = parseHolodeckPackageManifest(manifestJson);

export function createPhysicsProviderExtension(options: { scenes?: PhysicsSceneRegistry } = {}): HolodeckExtension {
  return {
    id: PHYSICS_PACKAGE_MANIFEST.id,
    version: PHYSICS_PACKAGE_MANIFEST.version,
    label: PHYSICS_PACKAGE_MANIFEST.name,
    description: PHYSICS_PACKAGE_MANIFEST.description,
    contributions: {
      [HOLODECK_KINDS.provider]: [createPhysicsProvider(options)],
    },
  };
}

export const physicsProviderPackage = defineHolodeckPackage({
  manifest: PHYSICS_PACKAGE_MANIFEST,
  createExtension: () => createPhysicsProviderExtension(),
});

export default physicsProviderPackage;
