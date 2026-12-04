import _ from 'lodash'
import { defineConfig } from 'vitest/config'
import unitConfig from './vitest.config'

// The sanitize-env global setup strips these, and the spec reads them in its
// workers: Chrome path overrides, capture tuning, and where CI collects HARs.
const proxyPerformanceEnv = _.pick(process.env, [
  'CHROME_PATH',
  'CIRCLE_ARTIFACTS',
  'DEBUG',
  'HTTPS_PROXY_PORT',
  'PROXY_PERF_CAPTURE_TIMEOUT',
  'PROXY_PERF_CHROME',
  'PROXY_PORT',
])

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
