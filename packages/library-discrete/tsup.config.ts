import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts', 'src/holodeck-package.ts'],
  format: ['esm'],
  outDir: 'dist',
  // tsup's dts worker sets `baseUrl`, which TypeScript 6 deprecates (TS5101); same fix as packages/mcp.
  dts: { compilerOptions: { ignoreDeprecations: '6.0' } },
  clean: true,
  external: [/^@holodeck\//, 'react', 'react/jsx-runtime', 'three', /^three\//, '@react-three/fiber'],
});
