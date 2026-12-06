import { describe, expect, it } from 'vitest';
import { FIXED_DT, FixedStepClock, MAX_CATCH_UP_TICKS } from './clock';

describe('FixedStepClock', () => {
  it('runs one tick per 60 Hz frame, without drifting over many frames', () => {
    const clock = new FixedStepClock();
    let ticks = 0;
    for (let i = 0; i < 600; i += 1) ticks += clock.advance(1 / 60);
    expect(ticks).toBe(600);
    expect(clock.pending).toBeLessThan(FIXED_DT);
  });

  it('banks partial frames: a 120 Hz display ticks every other frame', () => {
    const clock = new FixedStepClock();
    const per = Array.from({ length: 6 }, () => clock.advance(1 / 120));
    expect(per.reduce((a, b) => a + b, 0)).toBe(3);
    expect(per.every((n) => n === 0 || n === 1)).toBe(true);
  });

  it('runs a 30 Hz frame as two ticks', () => {
    const clock = new FixedStepClock();
    expect(clock.advance(1 / 30)).toBe(2);
  });

  it('caps catch-up and sheds the backlog instead of spiralling', () => {
    const clock = new FixedStepClock(FIXED_DT, MAX_CATCH_UP_TICKS);
    expect(clock.advance(0.2)).toBe(MAX_CATCH_UP_TICKS);
    expect(clock.pending).toBe(0);
    // A resumed background tab reporting 30 s is capped too.
    expect(clock.advance(30)).toBe(MAX_CATCH_UP_TICKS);
  });

  it('ignores zero, negative, NaN and infinite frame times', () => {
    const clock = new FixedStepClock();
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(clock.advance(bad)).toBe(0);
    expect(clock.pending).toBe(0);
  });

  it('reset forgets banked time', () => {
    const clock = new FixedStepClock();
    clock.advance(FIXED_DT * 0.9);
    expect(clock.pending).toBeGreaterThan(0);
    clock.reset();
    expect(clock.pending).toBe(0);
  });

  it('rejects a bad dt or catch-up limit', () => {
    expect(() => new FixedStepClock(0)).toThrow(RangeError);
    expect(() => new FixedStepClock(Number.NaN)).toThrow(RangeError);
    expect(() => new FixedStepClock(FIXED_DT, 0)).toThrow(RangeError);
    expect(() => new FixedStepClock(FIXED_DT, 1.5)).toThrow(RangeError);
  });
});
