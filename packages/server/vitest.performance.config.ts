import _ from 'lodash'
import { defineConfig } from 'vitest/config'
import unitConfig from './vitest.config'

// The sanitize-env global setup strips these, and the spec reads them in its
// workers: Chrome path overrides, capture tuning, DEBUG, and what `track()` sends
// to the performance API (its key and URL, and CircleCI's build and commit details).
const proxyPerformanceEnv = _.pickBy(process.env, (value, key) => {
  return /^(?:CIRCLE|PERF_API_|PROXY_PERF_)/.test(key) || [
    'CHROME_PATH',
    'DEBUG',
    'HTTPS_PROXY_PORT',
    'PROXY_PORT',
  ].includes(key)
})

export default defineConfig({
  test: {
    ...unitConfig.test,
    env: {
      ...unitConfig.test?.env,
      ...proxyPerformanceEnv,
      // `app_data.path()` bakes this into the app-data folder at module load; keeps the suite out of `cy/test`
      CYPRESS_INTERNAL_ENV: 'development',
    },
    include: ['test/performance/**/*.spec.{js,ts}'],
    setupFiles: ['test/support/vitest-integration-setup.ts'],
    reporters: [
      'default',
      ['junit', { suiteName: 'Server performance tests (vitest)', outputFile: '/tmp/cypress/junit/server-performance-test-results.xml' }],
    ],
  },
})
