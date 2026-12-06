/**
 * Conveyor end-to-end snapping (docs/DISCRETE_SIM.md §6). Ends are physics
 * `ends` (local point + outward heading), not pipe ports. Butting rules from
 * OIP `src/sim/conveyorSeams.ts` (`buttedPairs`): ends facing each other
 * (headings opposed, dot ≤ -0.9) at the same height (± 5 cm).
 *
 *   const snapped = snapConveyor(moving, others, lookup, params);
 *   if (snapped) move(moving.id, snapped.x, snapped.y);
 */

import { worldEnds, type PartLookup, type PhysicsPlacement } from '@holodeck/physics';

/** Ends this close (metres, in plan) are butted: OIP BUTT_TOL. */
export const BUTT_TOLERANCE = 0.05;
/** Facing ends: cos of the angle between headings ≤ this (OIP OPPOSED_DOT). */
export const OPPOSED_DOT = -0.9;
/** Largest pull (metres per axis) a snap may add to a move. */
export const SNAP_RADIUS = 1;

type ParamsOf = (p: PhysicsPlacement) => Readonly<Record<string, unknown>>;

const opposed = (a: number, b: number) => Math.cos(a) * Math.cos(b) + Math.sin(a) * Math.sin(b) <= OPPOSED_DOT;

export interface SnapResult {
  /** New grid position for the moving placement. */
  x: number;
  y: number;
  /** Which ends met. */
  end: string;
  to: { id: string; end: string };
  /** Pull distance in metres. */
  distance: number;
}

/**
 * Where to put `moving` so one of its ends meets a facing end of another
 * conveyor within `SNAP_RADIUS`, or null. Nearest pull wins; ties go to the
 * other placement with the smallest id (deterministic).
 */
export function snapConveyor(
  moving: PhysicsPlacement,
  others: readonly PhysicsPlacement[],
  part: PartLookup,
  paramsOf: ParamsOf,
): SnapResult | null {
  const def = part(moving.object);
  const mine = worldEnds(moving, def, paramsOf(moving));
  let best: SnapResult | null = null;
  const sorted = [...others].filter((o) => o.id !== moving.id).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const other of sorted) {
    const theirs = worldEnds(other, part(other.object), paramsOf(other));
    for (const [endName, end] of Object.entries(mine)) {
      for (const [otherName, target] of Object.entries(theirs)) {
        if (!opposed(end.heading, target.heading)) continue;
        if (Math.abs(end.at.y - target.at.y) > BUTT_TOLERANCE) continue;
        const dx = target.at.x - end.at.x;
        const dz = target.at.z - end.at.z;
        if (Math.abs(dx) > SNAP_RADIUS || Math.abs(dz) > SNAP_RADIUS) continue;
        const distance = Math.hypot(dx, dz);
        if (best && distance >= best.distance) continue;
        best = { x: round(moving.x + dx), y: round(moving.y + dz), end: endName, to: { id: other.id, end: otherName }, distance };
      }
    }
  }
  return best;
}

/** Pairs of butted conveyor ends in a scene (seams), for checks and tooling. */
export function buttedEnds(
  placements: readonly PhysicsPlacement[],
  part: PartLookup,
  paramsOf: ParamsOf,
): Array<{ a: { id: string; end: string }; b: { id: string; end: string } }> {
  const all = placements
    .filter((p) => part(p.object)?.ends)
    .flatMap((p) => Object.entries(worldEnds(p, part(p.object), paramsOf(p))).map(([end, e]) => ({ id: p.id, end, e })))
    .sort((a, b) => (a.id + a.end < b.id + b.end ? -1 : 1));
  const out: Array<{ a: { id: string; end: string }; b: { id: string; end: string } }> = [];
  for (let i = 0; i < all.length; i += 1) {
    for (let j = i + 1; j < all.length; j += 1) {
      const a = all[i]!;
      const b = all[j]!;
      if (a.id === b.id || !opposed(a.e.heading, b.e.heading)) continue;
      if (Math.hypot(a.e.at.x - b.e.at.x, a.e.at.z - b.e.at.z) > BUTT_TOLERANCE || Math.abs(a.e.at.y - b.e.at.y) > BUTT_TOLERANCE) continue;
      out.push({ a: { id: a.id, end: a.end }, b: { id: b.id, end: b.end } });
    }
  }
  return out;
}

/** Grid coordinates to 1e-6 (kills float noise from the yaw rotation). */
const round = (v: number) => Math.round(v * 1e6) / 1e6 + 0;
