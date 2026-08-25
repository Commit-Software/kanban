import path from 'path';
import { defineConfig } from 'vitest/config';

// Tests must never touch the live database: point them at a throwaway
// file (created by initializeDb, removed after the run).
const TEST_DB_PATH = path.join(__dirname, 'data', 'test-kanban.db');

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    env: {
      DB_PATH: TEST_DB_PATH,
    },
    setupFiles: ['./src/test-teardown.ts'],
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
    },
  },
});
