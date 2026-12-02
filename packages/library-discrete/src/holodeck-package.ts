import { defineHolodeckPackage, HOLODECK_KINDS, parseHolodeckPackageManifest, type HolodeckExtension } from '@holodeck/sdk';
import { PHYSICS_PART_KIND } from '@holodeck/physics';
import manifestJson from '../holodeck.package.json';
import { DISCRETE_ISO_PARTS } from './iso-parts';
import { DISCRETE_PHYSICS_PARTS } from './physics-parts';

export const DISCRETE_PACKAGE_MANIFEST = parseHolodeckPackageManifest(manifestJson);

/**
 * The `holodeck.discrete` extension: the parts' iso renderers
 * (`holodeck.iso.part`) and their physics (`holodeck.physics.part`). Hosts
 * that simulate register the physics kind (`PHYSICS_PART_KIND_DEF` from
 * @holodeck/physics); until then those contributions wait in the registry.
 */
export function createDiscreteExtension(): HolodeckExtension {
  return {
    id: DISCRETE_PACKAGE_MANIFEST.id,
    version: DISCRETE_PACKAGE_MANIFEST.version,
    label: DISCRETE_PACKAGE_MANIFEST.name,
    contributions: {
      [HOLODECK_KINDS.isoPart]: [...DISCRETE_ISO_PARTS],
      [PHYSICS_PART_KIND]: [...DISCRETE_PHYSICS_PARTS],
    },
  };
}

export const discretePackage = defineHolodeckPackage({
  manifest: DISCRETE_PACKAGE_MANIFEST,
  createExtension: () => createDiscreteExtension(),
});

export default discretePackage;
