import react from '@vitejs/plugin-react';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import { dependencies } from './package.json';
import { packed } from './packaging/packed.ts';
import { shippedPackages } from './packaging/shipped';

/** Packages with programs or WebAssembly in them stay outside the bundle. All others go in. */
const shipped = shippedPackages.map((p) => p.name);
const outside = { include: shipped, exclude: Object.keys(dependencies).filter((d) => !shipped.includes(d)) };

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin(outside), packed()],
    build: {
      // `bridge` is the small program agents start to leave notes. See src/bridge.
      rollupOptions: { input: { index: 'src/main/index.ts', bridge: 'src/bridge/process.ts' } },
    },
  },
  preload: {
    build: {
      rollupOptions: {
        input: { index: 'src/preload/index.ts', stage: 'src/preload/stage.ts' },
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: 'src/renderer',
    // electron-vite leaves code as long as it was written. Shorter code starts faster.
    build: {
      minify: true,
      // `stage` is the film of the very first start, in a window of its own.
      rollupOptions: { input: { index: 'src/renderer/index.html', stage: 'src/renderer/stage.html' } },
    },
    plugins: [react()],
  },
});
