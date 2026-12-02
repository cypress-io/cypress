import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globalSetup: ['@packages/vitest-setup/sanitize-env'],
    name: 'internal-scripts',
    environment: 'node',
    // Specs and the CommonJS scripts they load require TypeScript modules through Node, which vite doesn't transform
    setupFiles: ['@packages/ts/register'],
    include: ['unit/**/*.spec.{js,ts}'],
    // Matches the globals `vitestConfig` declares to ESLint for these specs
    globals: true,
  },
})
