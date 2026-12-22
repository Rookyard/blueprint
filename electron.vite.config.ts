import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
import { shippedPackages } from './packaging/shipped';

/** Packages with programs or WebAssembly in them stay outside the bundle. All others go in. */
const external = shippedPackages.flatMap(({ name }) => [name, new RegExp(`^${name}/`)]);

export default defineConfig({
  main: {
    build: {
      externalizeDeps: false,
      rollupOptions: { input: { index: 'src/main/index.ts' }, external },
    },
  },
  preload: {
    build: {
      externalizeDeps: false,
      rollupOptions: {
        input: { index: 'src/preload/index.ts' },
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: 'src/renderer',
    build: { rollupOptions: { input: 'src/renderer/index.html' } },
    plugins: [react()],
  },
});
