/**
 * Two `holodeck.iso.animator`s for jointed library models, contributed by
 * this package (the editor's built-in `turn` / `travel` map a 0..scale value,
 * so a signed joint angle such as -45° cannot be passed straight in).
 *
 * - `discrete:joint`: the param IS the joint angle in degrees, clamped to
 *   [min, max]; `sign` flips the direction (an axis authored the other way).
 * - `discrete:slide`: the param IS the travel in metres, clamped; optionally
 *   read from another param × `ratio` (an AGV mast stage following its forks).
 *
 * Both write relative to the node's authored pose, remembered on first use
 * (the same convention as the built-in `turn`).
 */

import type { Euler, Vector3 } from 'three';
import type { IsoAnimator } from '@holodeck/editor-2.5d-react';

const JOINT_BASE = 'discreteJointBase';
const SLIDE_BASE = 'discreteSlideBase';

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const axisOf = (v: unknown): 'x' | 'y' | 'z' => (v === 'x' || v === 'z' ? v : 'y');
const signOf = (v: unknown) => (num(v, 1) < 0 ? -1 : 1);

/** Clamp to [min, max] (either order); a non-number value is 0, then clamped. */
export function clampToRange(value: unknown, min: number, max: number): number {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  return Math.min(hi, Math.max(lo, num(value, 0)));
}

export const JOINT_ANIMATOR: IsoAnimator = {
  id: 'discrete:joint',
  label: 'Joint angle (degrees)',
  param: 'angle',
  settings: {
    axis: { type: 'enum', label: 'Axis', default: 'y', options: ['x', 'y', 'z'] },
    sign: { type: 'number', label: 'Direction (1 or -1)', default: 1, min: -1, max: 1, step: 2 },
    min: { type: 'number', label: 'Lower limit', default: -180, min: -720, max: 720, step: 1, unit: '°' },
    max: { type: 'number', label: 'Upper limit', default: 180, min: -720, max: 720, step: 1, unit: '°' },
  },
  apply({ node, value, settings }) {
    const base = (node.userData[JOINT_BASE] ??= node.rotation.clone()) as Euler;
    const deg = clampToRange(value, num(settings.min, -180), num(settings.max, 180)) * signOf(settings.sign);
    node.rotation.copy(base);
    node.rotation[axisOf(settings.axis)] += (deg * Math.PI) / 180;
  },
};

export const SLIDE_ANIMATOR: IsoAnimator = {
  id: 'discrete:slide',
  label: 'Linear axis (metres)',
  param: 'position',
  settings: {
    axis: { type: 'enum', label: 'Axis', default: 'x', options: ['x', 'y', 'z'] },
    sign: { type: 'number', label: 'Direction (1 or -1)', default: 1, min: -1, max: 1, step: 2 },
    min: { type: 'number', label: 'Lower limit', default: 0, min: -20, max: 20, step: 0.01, unit: 'm' },
    max: { type: 'number', label: 'Upper limit', default: 1, min: -20, max: 20, step: 0.01, unit: 'm' },
    sourceParam: { type: 'string', label: 'Follow param (empty = own value)', default: '' },
    ratio: { type: 'number', label: 'Ratio to the followed param', default: 1, min: -10, max: 10, step: 0.01 },
  },
  apply({ node, value, settings, params }) {
    const base = (node.userData[SLIDE_BASE] ??= node.position.clone()) as Vector3;
    const source = typeof settings.sourceParam === 'string' && settings.sourceParam ? params?.[settings.sourceParam] : value;
    const raw = num(source, 0) * num(settings.ratio, 1);
    const m = clampToRange(raw, num(settings.min, 0), num(settings.max, 1)) * signOf(settings.sign);
    node.position.copy(base);
    node.position[axisOf(settings.axis)] += m;
  },
};

export const DISCRETE_ANIMATORS: readonly IsoAnimator[] = [JOINT_ANIMATOR, SLIDE_ANIMATOR];
