import {
  defineHolodeckPackage,
  HOLODECK_KINDS,
  parseHolodeckPackageManifest,
  type HolodeckExtension,
  type HolodeckPackageContext,
} from '@holodeck/sdk';
import type { IsoPartDefinition } from '@holodeck/editor-2.5d-react';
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
 *
 * The OIP parts need their GLBs served, so they come only from a host that
 * can resolve package assets (`installPackage(…, { manifestUrl | assetBase })`).
 * Without one the package still installs its procedural parts, as it did
 * before the OIP models existed (holodeck#341 GPT review): the host's
 * resolver throws `INVALID_MANIFEST` for "no asset base", and only that error
 * is swallowed. An asset path that escapes the package still throws. Called
 * with no context (no `assetUrl` at all) it leaves the OIP parts out too,
 * rather than handing the renderer page-relative GLB paths (holodeck#362).
 */
export function createDiscreteExtension(context?: Pick<HolodeckPackageContext, 'assetUrl'>): HolodeckExtension {
  return {
    id: DISCRETE_PACKAGE_MANIFEST.id,
    version: DISCRETE_PACKAGE_MANIFEST.version,
    label: DISCRETE_PACKAGE_MANIFEST.name,
    contributions: {
      [HOLODECK_KINDS.isoPart]: [...DISCRETE_ISO_PARTS, ...oipPartsOrNone(context?.assetUrl)],
      [HOLODECK_KINDS.isoAnimator]: [...DISCRETE_ANIMATORS],
      [PHYSICS_PART_KIND]: [...DISCRETE_PHYSICS_PARTS],
    },
  };
}

function oipPartsOrNone(assetUrl: ((path: string) => string) | undefined): IsoPartDefinition[] {
  if (!assetUrl) return [];
  try {
    return createOipParts(assetUrl);
  } catch (error) {
    // Matched by name + code, not `instanceof`: a bundle can hold two copies of
    // @holodeck/sdk (host's and ours), and the class identity differs between them.
    if (error instanceof Error && error.name === 'HolodeckHostError' && (error as { code?: unknown }).code === 'INVALID_MANIFEST') {
      return [];
    }
    throw error;
  }
}

export const discretePackage = defineHolodeckPackage({
  manifest: DISCRETE_PACKAGE_MANIFEST,
  createExtension: (context) => createDiscreteExtension(context),
});

export default discretePackage;
