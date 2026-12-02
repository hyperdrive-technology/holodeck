/**
 * Pure three.js side of the cargo renderer, split from the component so Node
 * tests can check it without a GPU: carton poses -> InstancedMesh matrices
 * and colours.
 */

import { BoxGeometry, BufferAttribute, Color, Matrix4, Quaternion, Vector3, type InstancedMesh } from 'three';
import { POSE_STRIDE } from '../world';

/** Default carton colour (kraft cardboard). */
export const CARGO_COLOR = '#c8a27a';

/**
 * Per-face shade baked into vertex colours for the flat iso look the Holodeck
 * style uses (unlit fills, lighter top): +Y top, ±X and ±Z sides, bottom.
 * Multiplied by each instance's colour.
 */
export const FACE_SHADES = Object.freeze({ top: 1, x: 0.82, z: 0.68, bottom: 0.5 });

/** Unit cube (scaled per instance to the carton size) with face shades in its vertex colours. */
export function createCargoGeometry(): BoxGeometry {
  const geometry = new BoxGeometry(1, 1, 1);
  // BoxGeometry groups faces in the order +x, -x, +y, -y, +z, -z; 4 vertices each.
  const order = [FACE_SHADES.x, FACE_SHADES.x, FACE_SHADES.top, FACE_SHADES.bottom, FACE_SHADES.z, FACE_SHADES.z];
  const colors = new Float32Array(24 * 3);
  order.forEach((shade, face) => {
    for (let v = 0; v < 4; v += 1) colors.set([shade, shade, shade], (face * 4 + v) * 3);
  });
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  return geometry;
}

const m = new Matrix4();
const p = new Vector3();
const q = new Quaternion();
const s = new Vector3();
const c = new Color();

/**
 * Copy `count` poses (`SimWorld.writePoses` layout) into `mesh`, colour each
 * instance (`colors[i]`, else `fallback`), and set `mesh.count`. Instances
 * beyond `count` are hidden by `count`, not zero-scaled.
 */
export function writeCargoInstances(
  mesh: InstancedMesh,
  poses: Float32Array,
  count: number,
  colors: ReadonlyArray<string | undefined>,
  fallback: string = CARGO_COLOR,
): void {
  const n = Math.min(count, mesh.instanceMatrix.count);
  for (let i = 0; i < n; i += 1) {
    const o = i * POSE_STRIDE;
    p.set(poses[o]!, poses[o + 1]!, poses[o + 2]!);
    q.set(poses[o + 3]!, poses[o + 4]!, poses[o + 5]!, poses[o + 6]!);
    s.set(poses[o + 7]!, poses[o + 8]!, poses[o + 9]!);
    mesh.setMatrixAt(i, m.compose(p, q, s));
    mesh.setColorAt(i, c.set(colors[i] ?? fallback));
  }
  mesh.count = n;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}
