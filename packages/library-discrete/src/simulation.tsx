/**
 * `useIsoSimulation`: run the physics of an iso scene's discrete parts in a
 * host (the studio playground, the `/render` route, later core's UI).
 *
 *   const sim = useIsoSimulation({ objects: scene.objects, registry, metrics, enabled: viewing });
 *   <ProcessEditor ... metrics={sim.metrics} sceneChildren={sim.layer} />
 *
 * - Parts simulate when the registry has a `holodeck.physics.part` with their
 *   id (the host registers `PHYSICS_PART_KIND_DEF`). No such parts: inactive,
 *   nothing is loaded (Rapier is fetched on first use only).
 * - Params resolve exactly like the editor's (`resolveParams`: spec defaults,
 *   placement params, live `metrics`), read every tick, so a binding (a PLC
 *   tag, a `holodeck.sim` square wave) drives a blade or a belt live.
 * - The world is rebuilt only when the simulated shape changes
 *   (`physicsSceneKey`: placements and non-input params); live values never
 *   rebuild it.
 * - The running scene is registered with the `holodeck.physics` provider
 *   (`physicsScenes`) under `sceneName`, so bindings to its outputs work.
 * - `metrics` comes back with each part's own outputs merged in (for display
 *   on the part); the host's values win where both exist. The simulation
 *   itself never reads that merged map (no feedback).
 */

import { useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { HOLODECK_KINDS, type ContributionRegistry, type SignalValue } from '@holodeck/sdk';
import { resolveParams, type IsoMetrics, type IsoPartDefinition, type IsoPlacement } from '@holodeck/editor-2.5d-react';
import {
  DEFAULT_PHYSICS_SCENE,
  PHYSICS_PART_KIND,
  PhysicsScene,
  physicsSceneKey,
  physicsScenes,
  type PhysicsPartDefinition,
  type PhysicsSceneRegistry,
  type SimWorld,
} from '@holodeck/physics';
import { PhysicsLayer, useSimStatus, useSimWorld } from '@holodeck/physics/react';

export interface IsoSimulationOptions {
  objects: readonly IsoPlacement[];
  registry: ContributionRegistry;
  /** Live values (provider hub); override placement params, as in the editor. */
  metrics?: IsoMetrics;
  /** False = no world (e.g. the Edit tab). Default true. */
  enabled?: boolean;
  /** Seconds of simulation to run before the first frame (deterministic renders). */
  preroll?: number;
  /** Start paused (after the preroll). */
  startPaused?: boolean;
  /** `holodeck.physics` scene name to register under. Default `default`. */
  sceneName?: string;
  /** Scene registry (tests). Default: the process-wide `physicsScenes`. */
  scenes?: PhysicsSceneRegistry;
  onError?: (error: unknown) => void;
}

export interface IsoSimulation {
  /** The scene has physics parts. */
  active: boolean;
  /** The world, once Rapier has loaded and the preroll has run. */
  world: SimWorld | null;
  scene: PhysicsScene | null;
  /** Host metrics with each part's own outputs merged in (host values win). */
  metrics: IsoMetrics;
  /** `<PhysicsLayer>` for `ProcessEditor`'s `sceneChildren`, or null. */
  layer: ReactNode;
  paused: boolean;
}

const EMPTY: IsoMetrics = Object.freeze({});
const noSubscribe = () => () => {};

/** Host metrics with `outputs` merged under them (host values win). Pure; exported for tests. */
export function mergeOutputs(metrics: IsoMetrics | undefined, outputs: ReadonlyMap<string, Readonly<Record<string, SignalValue>>>): IsoMetrics {
  if (outputs.size === 0) return metrics ?? EMPTY;
  const out: IsoMetrics = { ...metrics };
  for (const [id, values] of outputs) out[id] = { ...values, ...metrics?.[id] };
  return out;
}

export function useIsoSimulation(options: IsoSimulationOptions): IsoSimulation {
  const { objects, registry, metrics, enabled = true, preroll = 0, startPaused = false, sceneName = DEFAULT_PHYSICS_SCENE, onError } = options;
  const scenes = options.scenes ?? physicsScenes;
  const metricsRef = useRef(metrics);
  metricsRef.current = metrics;

  const physicsPart = useMemo(() => (id: string) => registry.get<PhysicsPartDefinition>(PHYSICS_PART_KIND, id), [registry]);
  const isoPart = useMemo(() => (id: string) => registry.get<IsoPartDefinition>(HOLODECK_KINDS.isoPart, id), [registry]);
  const staticParams = (p: IsoPlacement) => {
    const def = isoPart(p.object);
    return def ? resolveParams(def, p) : { ...p.params };
  };
  const key = physicsSceneKey(objects, physicsPart, (p) => staticParams(p as IsoPlacement));
  const active = enabled && objects.some((o) => physicsPart(o.object));

  const objectsRef = useRef(objects);
  objectsRef.current = objects;
  const scene = useMemo(() => {
    if (!active) return null;
    return new PhysicsScene({
      placements: objectsRef.current.filter((o) => physicsPart(o.object)),
      part: physicsPart,
      params: (p) => {
        const def = isoPart(p.object);
        return def ? resolveParams(def, p as IsoPlacement, metricsRef.current) : { ...p.params };
      },
    });
    // `key` stands for the simulated shape of `objects`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key, physicsPart, isoPart]);

  const worldOptions = useMemo(() => (scene ? { setup: scene.setup } : null), [scene]);
  const world = useSimWorld(worldOptions, onError, (w) => {
    // Synchronous and deterministic: the first frame shows the preroll's end state.
    if (preroll > 0) w.stepN(Math.round(preroll / w.dt));
    if (startPaused) w.pause();
  });

  useEffect(() => {
    if (!world || !scene) return;
    return scenes.register(sceneName, scene);
  }, [world, scene, scenes, sceneName]);

  // Re-render on output changes (a photo-eye toggling); the snapshot is a counter.
  const version = useRef(0);
  const subscribe = useMemo(
    () =>
      scene
        ? (listener: () => void) =>
            scene.subscribe(() => {
              version.current += 1;
              listener();
            })
        : noSubscribe,
    [scene],
  );
  const outputsVersion = useSyncExternalStore(subscribe, () => version.current, () => version.current);
  const merged = useMemo(() => {
    if (!scene || !world) return metrics ?? EMPTY;
    const outputs = new Map(scene.partIds.map((id) => [id, scene.outputsOf(id) ?? {}] as const));
    return mergeOutputs(metrics, outputs);
    // outputsVersion: recompute when the scene published new values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metrics, scene, world, outputsVersion]);

  const status = useSimStatus(world);
  const layer = useMemo(() => (world ? <PhysicsLayer world={world} /> : null), [world]);
  return { active, world, scene: world ? scene : null, metrics: merged, layer, paused: status.paused };
}
