import _ from 'lodash'
import { defineConfig } from 'vitest/config'
import unitConfig from './vitest.config'

// The sanitize-env global setup strips the X display variables, so the Electron
// app that integration specs spawn can't reach the X server `xvfb-maybe`
// started and exits with code 1. `xvfb-run` guards that server with an auth
// cookie, so XAUTHORITY is needed as well as DISPLAY. This config loads before
// the setup runs, so it can read both and hand them back to the workers.
const xDisplayEnv = _.pickBy(_.pick(process.env, ['DISPLAY', 'XAUTHORITY']), _.isString)

export default defineConfig({
  test: {
    ...unitConfig.test,
    env: {
      ...unitConfig.test?.env,
      ...xDisplayEnv,
    },
    include: ['test/integration/**/*.spec.{js,ts}'],
    setupFiles: ['test/support/vitest-integration-setup.ts'],
    reporters: [
      'default',
      ['junit', { suiteName: 'Server integration tests (vitest)', outputFile: '/tmp/cypress/junit/server-integration-test-results.xml' }],
    ],
  },
})
