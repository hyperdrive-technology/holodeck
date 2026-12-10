import { BufferGeometry, CylinderGeometry, LatheGeometry, Vector2 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Flange rings and nozzle stubs: the one ring shape shared by routed pipes
 * (pipe-geometry.ts end flanges), valves (valve-geometry.ts barrel flanges)
 * and vessel nozzles (NozzleStub.tsx).
 *
 * Everything is built along local +Y so the ring plane is perpendicular to
 * the run by construction; the caller rotates +Y onto the run axis
 * (flange-orientation.test.ts checks every caller). Pure geometry: no React.
 */

export type FlangeRingSpec = {
  /** Pipe radius the flange sits on. */
  radius: number;
  /** Flange radius / pipe radius. */
  scale: number;
  /** Ring thickness along the run. */
  length: number;
  sides: number;
  /** Ring centre along local Y. */
  y?: number;
};

/** One flange ring: a short fat cylinder centred at `y` on the local Y axis. */
export function flangeRingGeometry({ radius, scale, length, sides, y = 0 }: FlangeRingSpec): CylinderGeometry {
  const g = new CylinderGeometry(radius * scale, radius * scale, Math.max(1e-4, length), Math.max(3, Math.round(sides)));
  g.translate(0, y, 0);
  return g;
}

