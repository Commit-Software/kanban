import fs from 'fs';
import path from 'path';
import { afterAll } from 'vitest';

// Remove the throwaway test database once all test files have run, so the
// live data directory only ever holds the production database.
afterAll(() => {
  const testDb = path.join(__dirname, '../data/test-kanban.db');
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.rmSync(testDb + suffix, { force: true });
    } catch {
      // best effort
    }
  }
});
