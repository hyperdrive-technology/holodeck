/**
 * Loads Rapier once per process.
 *
 * We use `@dimforge/rapier3d-deterministic-compat` directly, not `@react-three/rapier`
 * (docs/DISCRETE_SIM.md §1: its last release, 2025-11-03, is past our 12-month
 * maintenance bar and it pins Rapier 0.19). The `-deterministic` build is compiled
 * with Rapier's `enhanced-determinism` feature, so a scene steps bit-identically on
 * every platform. The `-compat` build inlines its WASM as base64 (~4.3 MB of JS):
 * it needs no bundler WASM config and runs in Node tests, and the dynamic `import()`
 * below keeps it out of the main bundle of hosts whose scenes have no physics.
 */

export type RapierModule = typeof import('@dimforge/rapier3d-deterministic-compat');

let loading: Promise<RapierModule> | null = null;

/** The initialised Rapier module (memoised; concurrent callers share one load). */
export function loadRapier(): Promise<RapierModule> {
  loading ??= (async () => {
    const mod = await import('@dimforge/rapier3d-deterministic-compat');
    // The package's ESM build exports the API as the default export; type it as the namespace.
    const rapier = ((mod as unknown as { default?: RapierModule }).default ?? mod) as RapierModule;
    await rapier.init();
    return rapier;
  })().catch((error: unknown) => {
    loading = null; // let a later call retry (e.g. a transient chunk-load failure)
    throw error;
  });
  return loading;
}
