/**
 * Shared dimensions and param readers for the discrete parts. The physics
 * colliders (physics-parts.ts) and the drawn geometry (geometry.ts) both read
 * these, so what you see is what cartons collide with.
 *
 * Units: metres; one editor grid cell = 1 m. A part's local +X is its working
 * direction (a conveyor's travel), Y up; the placement origin is the floor
 * centre of its footprint.
 */

import { bool, num } from '@holodeck/physics';

type Params = Readonly<Record<string, unknown>>;

/** Default conveying height (deck top) for every discrete part, metres. */
export const DECK_HEIGHT = 0.75;
/** Belt / roller bed thickness. */
export const DECK_THICKNESS = 0.05;
/** Side guard height above the deck and thickness. */
export const GUARD_HEIGHT = 0.08;
export const GUARD_THICKNESS = 0.03;

export const MAX_CONVEYOR_LENGTH = 20;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export interface ConveyorDims {
  /** Along local X, metres (whole cells). */
  length: number;
  /** Bed width across local Z. */
  width: number;
  /** Deck top above the floor. */
  height: number;
  guards: boolean;
}

export function conveyorDims(p: Params): ConveyorDims {
  return {
    length: clamp(Math.round(num(p, 'length', 4)), 1, MAX_CONVEYOR_LENGTH),
    width: clamp(num(p, 'width', 0.6), 0.2, 0.95),
    height: clamp(num(p, 'height', DECK_HEIGHT), 0.2, 2),
    guards: bool(p, 'guards', true),
  };
}

export interface CartonDims {
  size: { x: number; y: number; z: number };
  mass: number;
}

export function cartonDims(p: Params): CartonDims {
  return {
    size: {
      x: clamp(num(p, 'cartonLength', 0.4), 0.05, 0.95),
      y: clamp(num(p, 'cartonHeight', 0.3), 0.05, 0.95),
      z: clamp(num(p, 'cartonWidth', 0.3), 0.05, 0.95),
    },
    mass: clamp(num(p, 'mass', 10), 0.1, 100),
  };
}

export interface BeamDims {
  /** Beam height above the floor. */
  height: number;
  /** Beam span across local Z (emitter to reflector). */
  span: number;
}

export function beamDims(p: Params): BeamDims {
  return {
    height: clamp(num(p, 'height', DECK_HEIGHT + 0.15), 0.05, 2.5),
    span: clamp(num(p, 'span', 0.8), 0.2, 2),
  };
}

export interface BladeDims {
  /** Deck top the blade rises through. */
  height: number;
  width: number;
  /** Blade rise above the deck. */
  rise: number;
  thickness: number;
}

export function bladeDims(p: Params): BladeDims {
  return {
    height: clamp(num(p, 'height', DECK_HEIGHT), 0.2, 2),
    width: clamp(num(p, 'width', 0.6), 0.2, 0.95),
    rise: clamp(num(p, 'rise', 0.12), 0.03, 0.5),
    thickness: 0.04,
  };
}

export interface ZoneDims {
  size: { x: number; y: number; z: number };
}

export function zoneDims(p: Params): ZoneDims {
  return {
    size: {
      x: clamp(num(p, 'zoneLength', 1), 0.2, 3),
      y: clamp(num(p, 'zoneHeight', 2), 0.2, 4),
      z: clamp(num(p, 'zoneWidth', 1), 0.2, 3),
    },
  };
}
