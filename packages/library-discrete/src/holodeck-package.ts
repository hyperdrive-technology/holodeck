import {
  defineHolodeckPackage,
  HOLODECK_KINDS,
  parseHolodeckPackageManifest,
  type HolodeckExtension,
  type HolodeckPackageContext,
} from '@holodeck/sdk';
import { PHYSICS_PART_KIND } from '@holodeck/physics';
import manifestJson from '../holodeck.package.json';
import { DISCRETE_ANIMATORS } from './animators';
import { DISCRETE_ISO_PARTS } from './iso-parts';
import { createOipParts } from './oip-parts';
import { DISCRETE_PHYSICS_PARTS } from './physics-parts';

export const DISCRETE_PACKAGE_MANIFEST = parseHolodeckPackageManifest(manifestJson);

/**
 * The `holodeck.discrete` extension: the parts' iso renderers
 * (`holodeck.iso.part`: procedural conveyors and attachments, plus the OIP
 * robot / gantry / AGV GLBs resolved through `context.assetUrl`), the two
 * joint animators those GLBs use (`holodeck.iso.animator`), and the physics
 * (`holodeck.physics.part`). Hosts that simulate register the physics kind
 * (`PHYSICS_PART_KIND_DEF` from @holodeck/physics); until then those
 * contributions wait in the registry.
 */
export function createDiscreteExtension(context?: Pick<HolodeckPackageContext, 'assetUrl'>): HolodeckExtension {
  return {
    id: DISCRETE_PACKAGE_MANIFEST.id,
    version: DISCRETE_PACKAGE_MANIFEST.version,
    label: DISCRETE_PACKAGE_MANIFEST.name,
    contributions: {
      [HOLODECK_KINDS.isoPart]: [...DISCRETE_ISO_PARTS, ...createOipParts(context?.assetUrl)],
      [HOLODECK_KINDS.isoAnimator]: [...DISCRETE_ANIMATORS],
      [PHYSICS_PART_KIND]: [...DISCRETE_PHYSICS_PARTS],
    },
  };
}

export const discretePackage = defineHolodeckPackage({
  manifest: DISCRETE_PACKAGE_MANIFEST,
  createExtension: (context) => createDiscreteExtension(context),
});

export default discretePackage;
