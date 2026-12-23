import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { packed } from './packaging/packed.ts';

export default defineConfig({
  plugins: [react(), packed()],
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'tests/node/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['tests/page.ts'],
    // Words and keys are those of Windows on every computer. Tests about a Mac ask for one themselves.
    env: { BLUEPRINT_SYSTEM: 'windows' },
    // Screen tests start with: // @vitest-environment happy-dom
    // The first test that needs types reads all of TypeScript's own, which takes seconds on a busy computer.
    testTimeout: 20_000,
    // Stylesheets are empty in tests. These are read as words, and have to be whole.
    css: { include: [/resources\/baseplates/] },
    maxWorkers: Number(process.env.TEST_WORKERS ?? 2),
  },
});
