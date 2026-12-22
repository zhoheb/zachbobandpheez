import { defineConfig } from 'vitest/config'

// Both test files share one local database, so they take turns.
export default defineConfig({
  test: { environment: 'node', fileParallelism: false, hookTimeout: 30_000, testTimeout: 15_000 },
})
