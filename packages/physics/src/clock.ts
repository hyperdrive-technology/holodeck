/**
 * Fixed-step clock: turns variable frame times into a whole number of fixed
 * simulation ticks. Pure (no timers), so the React layer, a Worker host and
 * tests share it.
 *
 * Port of the accumulator in OIP `src/sim/worker.ts` + `src/sim/catchUp.ts`:
 * time accumulates; each call returns how many `dt` ticks are due, at most
 * `maxCatchUpTicks`. When a frame brings more than that (a stalled tab, a GC
 * pause) the backlog is shed instead of replayed, so the sim slows down
 * rather than spiralling. Frame rate therefore changes only how many ticks
 * run per frame, never what a tick computes: results stay deterministic.
 */

/** Default fixed step: 60 Hz, OIP's default and minimum rate. */
export const FIXED_DT = 1 / 60;

/** Ticks one frame may run before the backlog is dropped (~67 ms at 60 Hz). */
export const MAX_CATCH_UP_TICKS = 4;

/** Longest frame time accepted at all (a resumed background tab reports seconds). */
const MAX_FRAME_SECONDS = 0.25;

export class FixedStepClock {
  private accumulator = 0;

  constructor(
    readonly dt: number = FIXED_DT,
    readonly maxCatchUpTicks: number = MAX_CATCH_UP_TICKS,
  ) {
    if (!(dt > 0) || !Number.isFinite(dt)) throw new RangeError(`FixedStepClock: dt must be a positive number, got ${dt}`);
    if (!Number.isInteger(maxCatchUpTicks) || maxCatchUpTicks < 1) {
      throw new RangeError(`FixedStepClock: maxCatchUpTicks must be a positive integer, got ${maxCatchUpTicks}`);
    }
  }

  /** Seconds banked toward the next tick (always < dt after `advance`, unless shed). */
  get pending(): number {
    return this.accumulator;
  }

  /**
   * Add `seconds` of wall time (already scaled by any time scale) and return the
   * number of ticks to run now. Negative, NaN or infinite input adds nothing.
   */
  advance(seconds: number): number {
    if (!(seconds > 0) || !Number.isFinite(seconds)) return 0;
    this.accumulator += Math.min(seconds, MAX_FRAME_SECONDS);
    // The epsilon keeps 1/60 s frames from landing a hair under one tick through rounding.
    const due = Math.floor((this.accumulator + 1e-9) / this.dt);
    if (due > this.maxCatchUpTicks) {
      this.accumulator = 0; // shed the backlog (OIP catchUp.ts)
      return this.maxCatchUpTicks;
    }
    this.accumulator = Math.max(0, this.accumulator - due * this.dt);
    return due;
  }

  /** Forget banked time (after a pause or reset, so resuming does not burst). */
  reset(): void {
    this.accumulator = 0;
  }
}
