import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'tests/node/**/*.test.ts'],
    environment: 'node',
    // Screen tests start with: // @vitest-environment happy-dom
    maxWorkers: Number(process.env.TEST_WORKERS ?? 2),
  },
});
