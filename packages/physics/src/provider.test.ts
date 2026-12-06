import { describe, expect, it } from 'vitest';
import { createProviderContext, isHolodeckProvider, parseHolodeckPackageManifest, runProviderConformance, type Sample } from '@holodeck/sdk';
import { PHYSICS_PACKAGE_MANIFEST, physicsProviderPackage } from './holodeck-package';
import { PhysicsScene, definePhysicsPart } from './parts';
import { PHYSICS_PROVIDER_ID, createPhysicsProvider, createPhysicsSceneRegistry } from './provider';
import { SimWorld } from './world';

/** A part whose `on` output follows a `flip` tick schedule. */
const blinker = definePhysicsPart({
  id: 'toy:blinker',
  label: 'Blinker',
  outputs: { on: { type: 'boolean', label: 'On' }, n: { type: 'number', label: 'Ticks', unit: 'ticks' } },
  build: () => ({
    step(s) {
      s.output('on', Math.floor(s.tick / 5) % 2 === 1);
      s.output('n', s.tick);
    },
  }),
});

async function sceneWorld() {
  const scene = new PhysicsScene({ placements: [{ id: 'b1', object: 'toy:blinker', x: 0, y: 0 }], part: () => blinker, params: () => ({}) });
  const world = await SimWorld.create({ setup: scene.setup, floor: false });
  return { scene, world };
}

describe('holodeck.physics provider', () => {
  it('passes the SDK provider conformance kit', async () => {
    const scenes = createPhysicsSceneRegistry();
    const { scene, world } = await sceneWorld();
    scenes.register('default', scene);
    await runProviderConformance(() => createPhysicsProvider({ scenes }), { sources: ['b1.on', 'b1.n'] }, (ok, message) => expect(ok, message).toBe(true));
    world.dispose();
  });

  it('delivers current values on subscribe, then only subscribed changes', async () => {
    const scenes = createPhysicsSceneRegistry();
    const { scene, world } = await sceneWorld();
    scenes.register('default', scene);
    const session = await createPhysicsProvider({ scenes }).connect({}, createProviderContext({ now: () => 42 }));
    expect(session.status().state).toBe('live');
    const batches: Sample[][] = [];
    const stop = session.subscribe(['b1.on'], (s) => batches.push([...s]));
    expect(batches[0]).toEqual([{ source: 'b1.on', value: false, ts: 42 }]);
    world.stepN(12); // on flips at tick 5 (true) and 10 (false); n changes every tick but is not subscribed
    expect(batches.slice(1).map((b) => b.map((s) => s.value))).toEqual([[true], [false]]);
    stop();
    world.stepN(10);
    expect(batches).toHaveLength(3);
    await session.close();
    world.dispose();
  });

  it('waits for a scene (connecting), goes live when one registers, and follows a rebuild', async () => {
    const scenes = createPhysicsSceneRegistry();
    const session = await createPhysicsProvider({ scenes }).connect({ scene: 'line' }, createProviderContext());
    expect(session.status()).toMatchObject({ state: 'connecting', message: expect.stringContaining('"line"') });
    const states: string[] = [];
    session.onStatus((s) => states.push(s.state));
    const got: Sample[] = [];
    session.subscribe(['b1.n'], (s) => got.push(...s));
    expect(got[0]).toMatchObject({ source: 'b1.n', value: null, quality: 'bad' });
    const { scene, world } = await sceneWorld();
    const off = scenes.register('line', scene);
    expect(states).toEqual(['live']);
    expect(got.at(-1)).toMatchObject({ value: 0 });
    world.stepN(3);
    expect(got.at(-1)).toMatchObject({ value: 2 });
    // A rebuilt scene replaces the old one under the same name.
    const next = await sceneWorld();
    scenes.register('line', next.scene);
    next.world.stepN(1);
    world.stepN(5); // the old scene no longer reaches the session
    expect(got.at(-1)).toMatchObject({ value: 0 });
    off(); // stale unregister: no effect, the new scene stays
    expect(scenes.get('line')).toBe(next.scene);
    await session.close();
    expect(states.at(-1)).toBe('disconnected');
    world.dispose();
    next.world.dispose();
  });

  it('reads, browses outputs by placement, and returns bad quality for unknown sources', async () => {
    const scenes = createPhysicsSceneRegistry();
    const { scene, world } = await sceneWorld();
    scenes.register('default', scene);
    const session = await createPhysicsProvider({ scenes }).connect({}, createProviderContext({ now: () => 1 }));
    world.stepN(7);
    expect(await session.read!(['b1.on', 'zz.on'])).toEqual([
      { source: 'b1.on', value: true, ts: 1 },
      { source: 'zz.on', value: null, ts: 1, quality: 'bad' },
    ]);
    expect(await session.browse!()).toEqual([{ path: 'b1', label: 'b1', hasChildren: true }]);
    expect(await session.browse!('b1')).toEqual([
      { path: 'b1.on', label: 'On', source: 'b1.on', type: 'boolean', unit: undefined, writable: false },
      { path: 'b1.n', label: 'Ticks', source: 'b1.n', type: 'number', unit: 'ticks', writable: false },
    ]);
    await session.close();
    expect(session.subscribe(['b1.on'], () => {})).toBeTypeOf('function');
    world.dispose();
  });

  it('closes when the context aborts', async () => {
    const controller = new AbortController();
    const session = await createPhysicsProvider({ scenes: createPhysicsSceneRegistry() }).connect({}, createProviderContext({ signal: controller.signal }));
    controller.abort();
    await Promise.resolve();
    expect(session.status().state).toBe('disconnected');
  });

  it('ships as a Holodeck package contributing exactly that provider', async () => {
    expect(PHYSICS_PACKAGE_MANIFEST).toEqual(parseHolodeckPackageManifest(PHYSICS_PACKAGE_MANIFEST));
    const ext = await physicsProviderPackage.createExtension({ assetUrl: (p: string) => p } as never);
    const providers = (ext.contributions as Record<string, unknown[]>)['holodeck.provider']!;
    expect(providers).toHaveLength(1);
    expect(isHolodeckProvider(providers[0])).toBe(true);
    expect((providers[0] as { id: string }).id).toBe(PHYSICS_PROVIDER_ID);
    expect(PHYSICS_PACKAGE_MANIFEST.providers).toEqual([PHYSICS_PROVIDER_ID]);
  });
});
