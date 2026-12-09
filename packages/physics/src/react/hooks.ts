import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { SimWorld, type SimStatus, type SimWorldOptions } from '../world';

const IDLE: SimStatus = Object.freeze({ paused: true, generation: -1, manualSteps: 0 });
const noSubscribe = () => () => {};

/**
 * Create a `SimWorld` for the component's lifetime. Returns `null` while
 * Rapier loads (first use only), after an error (reported to `onError`), and
 * when `options` is null (no world; Rapier is never loaded). A new `options`
 * object identity rebuilds the world: memoise it. `prepare` runs once on each
 * new world before it is returned (a deterministic preroll, start paused).
 */
export function useSimWorld(
  options: SimWorldOptions | null,
  onError?: (error: unknown) => void,
  prepare?: (world: SimWorld) => void,
): SimWorld | null {
  const [world, setWorld] = useState<SimWorld | null>(null);
  const prepareRef = useRef(prepare);
  prepareRef.current = prepare;
  useEffect(() => {
    if (!options) return;
    let live = true;
    let created: SimWorld | null = null;
    SimWorld.create(options).then(
      (w) => {
        if (!live) {
          w.dispose();
          return;
        }
        try {
          prepareRef.current?.(w);
        } catch (error) {
          w.dispose();
          onError?.(error);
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
  return options ? world : null;
}

/** Paused / generation of a world, re-rendering on pause, resume, step and reset (never per tick). */
export function useSimStatus(world: SimWorld | null): SimStatus {
  return useSyncExternalStore(world?.subscribe ?? noSubscribe, world?.getStatus ?? (() => IDLE), world?.getStatus ?? (() => IDLE));
}
