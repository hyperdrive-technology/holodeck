/**
 * `holodeck.physics`: a local, read-only provider publishing the outputs of
 * running `PhysicsScene`s (a photo-eye's `blocked`, a despawner's `count`) as
 * ordinary signals, so scenes and hosts consume them through the same
 * binding contract as any other provider (@holodeck/sdk `HolodeckProvider`).
 * A PLC (core's `hyperdrive.runtime`) reads them the same way; Holodeck itself
 * stays PLC-free.
 *
 *   Sources:  <placementId>.<output>      e.g. `pe1.blocked`, `out1.count`
 *   Config:   { scene?: string }          which registered scene (default "default")
 *
 * Scenes live in a `PhysicsSceneRegistry` (in-process): the host registers the
 * scene it is stepping (`physicsScenes.register('default', scene)`) and
 * re-registers after a rebuild; sessions follow the swap and re-deliver.
 */

import type {
  HolodeckProvider,
  ProviderSession,
  ProviderStatus,
  Sample,
  SignalNode,
  SignalValue,
} from '@holodeck/sdk';
import type { PhysicsScene } from './parts';

export const PHYSICS_PROVIDER_ID = 'holodeck.physics';
export const DEFAULT_PHYSICS_SCENE = 'default';
export const PHYSICS_SOURCE_SYNTAX = '<placementId>.<output>  (e.g. pe1.blocked)';

export interface PhysicsSceneRegistry {
  get(name: string): PhysicsScene | undefined;
  /** Register (or replace) a scene; returns an unregister function that only removes this scene. */
  register(name: string, scene: PhysicsScene): () => void;
  /** Notified with the scene name whenever a scene is registered, replaced or removed. */
  subscribe(listener: (name: string) => void): () => void;
}

export function createPhysicsSceneRegistry(): PhysicsSceneRegistry {
  const scenes = new Map<string, PhysicsScene>();
  const listeners = new Set<(name: string) => void>();
  const notify = (name: string) => {
    for (const listener of [...listeners]) listener(name);
  };
  return {
    get: (name) => scenes.get(name),
    register(name, scene) {
      scenes.set(name, scene);
      notify(name);
      return () => {
        if (scenes.get(name) !== scene) return;
        scenes.delete(name);
        notify(name);
      };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The process-wide registry the default provider reads. */
export const physicsScenes: PhysicsSceneRegistry = createPhysicsSceneRegistry();

export function createPhysicsProvider(options: { scenes?: PhysicsSceneRegistry } = {}): HolodeckProvider {
  const registry = options.scenes ?? physicsScenes;
  return {
    id: PHYSICS_PROVIDER_ID,
    label: 'Physics simulation',
    description: 'Outputs of the running discrete-part simulation (sensors, counters), read-only.',
    capabilities: { read: true, browse: true },
    sourceSyntax: PHYSICS_SOURCE_SYNTAX,
    configSchema: {
      type: 'object',
      properties: { scene: { type: 'string', title: 'Simulation', default: DEFAULT_PHYSICS_SCENE } },
      additionalProperties: false,
    },
    async connect(config, ctx) {
      const sceneName = typeof config.scene === 'string' && config.scene ? config.scene : DEFAULT_PHYSICS_SCENE;
      const statusListeners = new Set<(s: ProviderStatus) => void>();
      const subscriptions = new Set<() => void>();
      const statusFor = (): ProviderStatus =>
        registry.get(sceneName)
          ? { state: 'live', since: ctx.now() }
          : { state: 'connecting', since: ctx.now(), message: `no simulation "${sceneName}" is running` };
      let status = statusFor();
      let closed = false;
      const setStatus = (next: ProviderStatus) => {
        if (next.state === status.state && next.message === status.message) return;
        status = next;
        for (const listener of [...statusListeners]) listener(next);
      };
      const sample = (source: string, ts: number): Sample => {
        const value: SignalValue | undefined = registry.get(sceneName)?.read(source);
        // Unknown source (or no scene yet): null with bad quality, as the sim provider does.
        return value === undefined ? { source, value: null, ts, quality: 'bad' } : { source, value, ts };
      };
      const offRegistry = registry.subscribe((name) => {
        if (name === sceneName && !closed) setStatus(statusFor());
      });

      const session: ProviderSession = {
        status: () => status,
        onStatus(listener) {
          statusListeners.add(listener);
          return () => statusListeners.delete(listener);
        },
        subscribe(sources, onSamples) {
          if (closed) return () => {};
          const wanted = new Set(sources);
          const list = [...wanted];
          let active = true;
          let offScene: (() => void) | undefined;
          const emitAll = () => {
            if (active) onSamples(list.map((s) => sample(s, ctx.now())));
          };
          const attach = () => {
            offScene?.();
            const scene = registry.get(sceneName);
            offScene = scene?.subscribe((changes) => {
              if (!active) return;
              const ts = ctx.now();
              const samples = changes
                .map((c) => `${c.placementId}.${c.name}`)
                .filter((source, i, all) => wanted.has(source) && all.indexOf(source) === i)
                .map((source) => sample(source, ts));
              if (samples.length) onSamples(samples);
            });
          };
          const offSwap = registry.subscribe((name) => {
            if (name !== sceneName || !active) return;
            attach();
            emitAll(); // a rebuilt scene starts from reset values
          });
          attach();
          emitAll();
          const stop = () => {
            if (!active) return;
            active = false;
            offScene?.();
            offSwap();
            subscriptions.delete(stop);
          };
          subscriptions.add(stop);
          return stop;
        },
        async read(sources) {
          const ts = ctx.now();
          return sources.map((s) => sample(s, ts));
        },
        async browse(path) {
          const scene = registry.get(sceneName);
          if (!scene) return [];
          const all = scene.sources();
          if (!path) {
            const ids = [...new Set(all.map((s) => s.placementId))];
            return ids.map((id): SignalNode => ({ path: id, label: id, hasChildren: true }));
          }
          return all
            .filter((s) => s.placementId === path)
            .map((s): SignalNode => ({ path: s.source, label: s.spec.label, source: s.source, type: s.spec.type, unit: s.spec.unit, writable: false }));
        },
        async close() {
          if (closed) return;
          closed = true;
          for (const stop of [...subscriptions]) stop();
          offRegistry();
          status = { state: 'disconnected', since: ctx.now() };
          for (const listener of [...statusListeners]) listener(status);
        },
      };
      ctx.signal.addEventListener('abort', () => void session.close(), { once: true });
      return session;
    },
  };
}
