/**
 * `@holodeck/library-discrete` for the studio: conveyors, spawner,
 * despawner, photo-eye, blade stop (procedural) and the OIP robot / gantry /
 * AGV GLBs, emitted by Vite with hashed URLs (`?url`), as for the process
 * package. `discrete-package.test.ts` fails when this map and the package's
 * models disagree.
 */
import { discretePackage, DISCRETE_PACKAGE_MANIFEST } from '@holodeck/library-discrete/holodeck-package';
import type { StudioPackage } from './document-checks';
import agv from '@holodeck/library-discrete/assets/models/oip/agv.glb?url';
import gantry from '@holodeck/library-discrete/assets/models/oip/gantry.glb?url';
import sixAxisRobot from '@holodeck/library-discrete/assets/models/oip/six-axis-robot.glb?url';

/** Asset-relative path (as `createOipParts` names it) -> bundled URL. */
export const DISCRETE_ASSET_URLS: Readonly<Record<string, string>> = Object.freeze({
  'models/oip/agv.glb': agv,
  'models/oip/gantry.glb': gantry,
  'models/oip/six-axis-robot.glb': sixAxisRobot,
});

/** The bundled URL of a package asset; throws for anything not bundled. */
export function discreteAssetUrl(path: string): string {
  const url = Object.prototype.hasOwnProperty.call(DISCRETE_ASSET_URLS, path) ? DISCRETE_ASSET_URLS[path] : undefined;
  if (!url) throw new Error(`Unknown discrete asset: ${path}`);
  return url;
}

export const DISCRETE_PACKAGE: StudioPackage = {
  manifest: DISCRETE_PACKAGE_MANIFEST,
  module: {
    ...discretePackage,
    createExtension: (context) => discretePackage.createExtension({ ...context, assetUrl: discreteAssetUrl }),
  },
};
