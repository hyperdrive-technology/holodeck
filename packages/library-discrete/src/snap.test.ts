import { describe, expect, it } from 'vitest';
import type { PhysicsPlacement } from '@holodeck/physics';
import { BELT_CONVEYOR, PHOTO_EYE, ROLLER_CONVEYOR } from './physics-parts';
import { discreteParams, discretePhysicsPart } from './scene';
import { buttedEnds, snapConveyor } from './snap';

const params = (p: PhysicsPlacement) => discreteParams(p);
const belt = (id: string, x: number, y: number, length = 4, rotation = 0, extra: Record<string, unknown> = {}): PhysicsPlacement => ({
  id,
  object: BELT_CONVEYOR,
  x,
  y,
  rotation,
  params: { length, ...extra },
});

describe('conveyor snapping', () => {
  it('pulls a conveyor so its in-end meets the out-end of the one before it', () => {
    const a = belt('a', 1.5, 0, 4); // world x 0..4
    const b = belt('b', 5.2, 0.3, 3); // in-end at 5.2 + 0.5 - 1.5 = 4.2, z off by 0.3
    expect(snapConveyor(b, [a], discretePhysicsPart, params)).toMatchObject({ x: 5, y: 0, end: 'in', to: { id: 'a', end: 'out' } });
  });

  it('works for odd lengths (half-cell positions) and turned lines', () => {
    const a = belt('a', 0, 0, 3, Math.PI / 2); // runs toward -Z: out-end at world z 0.5 - 1.5 = -1
    // b (length 2) at grid y -3: origin z -2.5, in-end (local -X = world +Z) at z -1.5; x off by 0.2.
    const b = belt('b', 0.2, -3, 2, Math.PI / 2);
    const s = snapConveyor(b, [a], discretePhysicsPart, params)!;
    expect(s).toMatchObject({ x: 0, y: -2.5, end: 'in', to: { id: 'a', end: 'out' } });
    // The result really butts (a half-cell position: odd + even lengths).
    expect(buttedEnds([a, { ...b, x: s.x, y: s.y }], discretePhysicsPart, params)).toHaveLength(1);
  });

  it('ignores ends that do not face each other, sit at another height, or are out of reach', () => {
    const a = belt('a', 1.5, 0, 4);
    expect(snapConveyor(belt('b', 5.5, 0, 4, Math.PI), [a], discretePhysicsPart, params)?.end).not.toBe('in');
    expect(snapConveyor(belt('b', 5.6, 0, 4, 0, { height: 1.2 }), [a], discretePhysicsPart, params)).toBeNull();
    expect(snapConveyor(belt('b', 7.5, 0, 4), [a], discretePhysicsPart, params)).toBeNull();
    expect(snapConveyor(belt('b', 5.5, 0, 4), [{ id: 'pe', object: PHOTO_EYE, x: 4, y: 0 }], discretePhysicsPart, params)).toBeNull();
  });

  it('nearest end wins; a roller butts to a belt; ties go to the smallest id', () => {
    const left = belt('z-left', 1.5, 0, 4); // out-end at world x 4
    const r: PhysicsPlacement = { id: 'r', object: ROLLER_CONVEYOR, x: 5.9, y: 0, params: { length: 4 } }; // ends 4.4 .. 8.4
    // right's in-end at 8.1: r's out-end is 0.3 away, nearer than left's 0.4.
    expect(snapConveyor(r, [left, belt('a-right', 9.6, 0, 4)], discretePhysicsPart, params)).toMatchObject({ x: 5.6, end: 'out', to: { id: 'a-right', end: 'in' } });
    expect(snapConveyor(r, [left], discretePhysicsPart, params)).toMatchObject({ x: 5.5, end: 'in', to: { id: 'z-left', end: 'out' } });
    // right's in-end at 8.0: both 0.4 away -> the smaller id wins.
    expect(snapConveyor(r, [left, belt('a-right', 9.5, 0, 4)], discretePhysicsPart, params)!.to.id).toBe('a-right');
  });

  it('never snaps to itself', () => {
    const a = belt('a', 1.5, 0, 4);
    expect(snapConveyor(a, [a], discretePhysicsPart, params)).toBeNull();
  });

  it('buttedEnds finds every seam in a line and nothing else', () => {
    const line = [belt('a', 1.5, 0), belt('b', 5.5, 0), belt('c', 9.5, 0), belt('far', 1.5, 3)];
    expect(buttedEnds(line, discretePhysicsPart, params)).toEqual([
      { a: { id: 'a', end: 'out' }, b: { id: 'b', end: 'in' } },
      { a: { id: 'b', end: 'out' }, b: { id: 'c', end: 'in' } },
    ]);
  });
});
