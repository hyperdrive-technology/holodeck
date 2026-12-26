import { resolve } from 'node:path';
import { defineConfig } from 'vite';

/** The `holodeck dev` page: the 2D editor, built once into dist/preview and served as static files. */
export default defineConfig({
  root: resolve(import.meta.dirname, 'src/preview'),
  base: './',
  resolve: { dedupe: ['react', 'react-dom'] },
  build: {
    outDir: resolve(import.meta.dirname, 'dist/preview'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 1000,
  },
});
