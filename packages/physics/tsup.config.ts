import { defineConfig } from 'tsup';

export default defineConfig({
  entry: { index: 'src/index.ts', 'react/index': 'src/react/index.ts', 'holodeck-package': 'src/holodeck-package.ts' },
  format: ['esm'],
  outDir: 'dist',
  // tsup's dts worker sets `baseUrl`, which TypeScript 6 deprecates (TS5101); same fix as packages/mcp.
  dts: { compilerOptions: { ignoreDeprecations: '6.0' } },
  clean: true,
  // Rapier stays a runtime dependency (loaded with a dynamic import, see src/rapier.ts),
  // and the React entry's peers are never bundled.
  external: ['@dimforge/rapier3d-deterministic-compat', 'react', 'react/jsx-runtime', 'three', '@react-three/fiber'],
});
