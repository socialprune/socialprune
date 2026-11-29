import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  root: fileURLToPath(new URL('../../../', import.meta.url)),
  test: {
    environment: 'node',
    include: [
      'apps/cli/e2e/delete-instagram.test.ts',
      // B1: the list deletion mode against the generated list route.
      'apps/cli/e2e/delete-instagram-list.test.ts',
    ],
    fileParallelism: false,
    maxWorkers: 1,
    retry: 0,
    testTimeout: 90000,
    hookTimeout: 30000,
  },
});
