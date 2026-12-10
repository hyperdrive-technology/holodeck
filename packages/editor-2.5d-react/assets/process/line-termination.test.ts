/**
 * Des 2026-10-30: "make sure [vertical lines] always terminate on a horizontal
 * ring". Unit tests of the termination check itself; it runs over mixer.glb's
 * creases in src/models/glb-line-termination.test.ts. (The procedural Tank's
 * own lines follow the rule through tank-params / tank-geometry.test.ts.)
 */
import { describe, expect, it } from 'vitest';
import { CylinderGeometry } from 'three';
import { danglingLineEnds, edgeLineSegments } from './line-termination';

function concat(parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of parts) {
    out.set(a, o);
    o += a.length;
  }
  return out;
}

describe('danglingLineEnds', () => {
  it('flags a vertical line with a free end and accepts one that ends on a ring', () => {
    const ring = new Float32Array([-1, 1, 0, 1, 1, 0]);
    const ok = new Float32Array([0, 0, 0, 0, 1, 0]);
    expect(danglingLineEnds(concat([ok, ring, new Float32Array([-1, 0, 0, 1, 0, 0])]))).toEqual([]);
    const loose = danglingLineEnds(concat([ok, ring]));
    expect(loose).toHaveLength(1);
    expect(loose[0].y).toBe(0);
    // A polyline's interior joints and a shared apex are not free ends.
    const v = new Float32Array([0, 0, 0, 0, 1, 0, 0, 1, 0, 0.1, 2, 0, 0.1, 2, 0, 0.2, 2.5, 0, 0.3, 2, 0, 0.2, 2.5, 0]);
    expect(danglingLineEnds(concat([v, new Float32Array([-1, 0, 0, 1, 0, 0, -1, 2, 0, 1, 2, 0])]))).toEqual([]);
    // `allow` admits e.g. the floor boundary.
    expect(danglingLineEnds(concat([ok, ring]), { allow: (p) => p.y === 0 })).toEqual([]);
  });

  it('edgeLineSegments: a closed hex prism has no free vertical ends', () => {
    const prism = new CylinderGeometry(0.1, 0.1, 1, 6);
    expect(danglingLineEnds(edgeLineSegments(prism, 15))).toEqual([]);
    // An open-ended one does too (EdgesGeometry keeps boundary edges) -- unless the boundary is hidden,
    // which is why the flat-lid hatch gets an explicit base ring.
    prism.dispose();
  });
});
