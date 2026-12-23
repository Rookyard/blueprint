import { realpathSync } from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { packed } from './packaging/packed.ts';

/** The app in a normal browser, with a practice project kept in memory. */
export default defineConfig({
  root: 'src/web',
  base: './',
  // Work trees share node_modules, so each keeps its own cache.
  cacheDir: path.resolve('.tmp/vite'),
  plugins: [react(), packed()],
  build: { outDir: '../../out/web', emptyOutDir: true },
  server: {
    port: Number(process.env.PORT ?? 5180),
    strictPort: true,
    // Work trees share one node_modules through a link.
    fs: { allow: ['.', realpathSync('node_modules')] },
  },
});
