/**
 * Headless test harness: build a world, run N fixed ticks, read poses.
 * No renderer, no timers, so the same assertions run in Node tests, a
 * future Rust-parity check and CI.
 *
 *   const run = await runHeadless({ setup, ticks: 120 });
 *   expect(run.cargo[0].position.y).toBeCloseTo(0.15, 3);
 */

import { SimWorld, type CargoState, type SimWorldOptions } from './world';

export interface HeadlessRunOptions extends SimWorldOptions {
  /** Fixed ticks to run. */
  ticks: number;
  /** Called after every tick with the world (sample a trace, flip an input at a tick). */
  onTick?: (world: SimWorld) => void;
  /** Keep the world alive for further stepping (caller must `dispose()`). Default false. */
  keep?: boolean;
}

export interface HeadlessRun {
  /** Cargo snapshots after the last tick, in spawn order. */
  cargo: CargoState[];
  tick: number;
  simTime: number;
  /** Only when `keep: true`; otherwise disposed. */
  world?: SimWorld;
}

export async function runHeadless(options: HeadlessRunOptions): Promise<HeadlessRun> {
  const { ticks, onTick, keep = false, ...worldOptions } = options;
  const world = await SimWorld.create(worldOptions);
  try {
    for (let i = 0; i < ticks; i += 1) {
      world.step();
      onTick?.(world);
    }
    return { cargo: world.cargo(), tick: world.tick, simTime: world.simTime, world: keep ? world : undefined };
  } finally {
    if (!keep) world.dispose();
  }
}

/**
 * A compact, exact fingerprint of every carton's pose (hex of the float64
 * bits), for determinism tests: two runs are identical iff the strings are.
 */
export function poseFingerprint(cargo: readonly CargoState[]): string {
  const view = new DataView(new ArrayBuffer(8));
  const hex = (n: number) => {
    view.setFloat64(0, n);
    return view.getBigUint64(0).toString(16);
  };
  return cargo
    .map((c) => [c.id, ...[c.position.x, c.position.y, c.position.z, c.quaternion.x, c.quaternion.y, c.quaternion.z, c.quaternion.w].map(hex)].join(':'))
    .join('|');
}
