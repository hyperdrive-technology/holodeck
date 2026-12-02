import { useEffect, useState, useSyncExternalStore } from 'react';
import { SimWorld, type SimStatus, type SimWorldOptions } from '../world';

const IDLE: SimStatus = Object.freeze({ paused: true, generation: -1, manualSteps: 0 });
const noSubscribe = () => () => {};

/**
 * Create a `SimWorld` for the component's lifetime. Returns `null` while
 * Rapier loads (first use only) and after an error (reported to `onError`).
 * A new `options` object identity rebuilds the world: memoise it.
 */
export function useSimWorld(options: SimWorldOptions, onError?: (error: unknown) => void): SimWorld | null {
  const [world, setWorld] = useState<SimWorld | null>(null);
  useEffect(() => {
    let live = true;
    let created: SimWorld | null = null;
    SimWorld.create(options).then(
      (w) => {
        if (!live) {
          w.dispose();
          return;
        }
        created = w;
        setWorld(w);
      },
      (error: unknown) => {
        if (live) onError?.(error);
      },
    );
    return () => {
      live = false;
      created?.dispose();
      setWorld(null);
    };
    // onError is a reporting callback; a new identity must not rebuild the world.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options]);
  return world;
}

/** Paused / generation of a world, re-rendering on pause, resume, step and reset (never per tick). */
export function useSimStatus(world: SimWorld | null): SimStatus {
  return useSyncExternalStore(world?.subscribe ?? noSubscribe, world?.getStatus ?? (() => IDLE), world?.getStatus ?? (() => IDLE));
}
