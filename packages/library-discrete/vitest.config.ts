import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // Same arrangement as library-process: the SDK from this package's own
    // node_modules, and the editor's dependency-light `./contracts` entry from
    // source. Tests never import the editor's main entry (React / WebGPU); the
    // components that do are covered by type-check and the studio screenshots.
    alias: {
      '@holodeck/sdk': fileURLToPath(new URL('./node_modules/@holodeck/sdk', import.meta.url)),
      '@holodeck/editor-2.5d-react/contracts': fileURLToPath(new URL('../editor-2.5d-react/src/contracts.ts', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    testTimeout: 30_000,
  },
});
