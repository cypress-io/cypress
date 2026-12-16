import _ from 'lodash'
import { defineConfig } from 'vitest/config'
import unitConfig from './vitest.config'

// Hands DISPLAY and XAUTHORITY back to the workers after the sanitize-env
// global setup strips them. The Electron app that integration specs spawn needs
// both to reach the X server `xvfb-maybe` starts, since `xvfb-run` guards it
// with an auth cookie. This config loads before that setup runs, so both are
// still in `process.env` here.
const xDisplayEnv = _.pick(process.env, ['DISPLAY', 'XAUTHORITY'])

// The video capture specs run the host's ffmpeg, which can live outside the PATH
const ffmpegEnv = _.pick(process.env, ['FFMPEG_PATH'])

export default defineConfig({
  test: {
    ...unitConfig.test,
    env: {
      ...unitConfig.test?.env,
      ...xDisplayEnv,
      ...ffmpegEnv,
    },
    include: ['test/integration/**/*.spec.{js,ts}'],
    setupFiles: ['test/support/vitest-integration-setup.ts'],
    reporters: [
      'default',
      ['junit', { suiteName: 'Server integration tests (vitest)', outputFile: '/tmp/cypress/junit/server-integration-test-results.xml' }],
    ],
  },
})
