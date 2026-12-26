import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Same as tsconfig.json `paths`: resolve the bundled MCP / studio sources' imports from this package.
const fromHere = resolve(import.meta.dirname, 'src/index.ts');

export default defineConfig({
  plugins: [
    {
      name: 'resolve-shared-from-cli',
      enforce: 'pre',
      resolveId(id) {
        return /^@holodeck\//.test(id) ? this.resolve(id, fromHere, { skipSelf: true }) : null;
      },
    },
  ],
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
  },
});
