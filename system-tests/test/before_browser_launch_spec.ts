import Fixtures from '../lib/fixtures'
import systemTests from '../lib/system-tests'
import browserUtils from '@packages/server/lib/browsers/utils'

const browser = {
  name: 'chrome',
  channel: 'stable',
}
const isTextTerminal = true // we're always in run mode
const PATH_TO_CHROME_PROFILE = browserUtils.getProfileDir(browser, isTextTerminal)

describe('e2e before:browser:launch', () => {
  systemTests.setup()

  systemTests.it('modifies preferences on disk if DNE', {
    browser: 'chrome',
    config: {
      env: {
        PATH_TO_CHROME_PROFILE,
      },
    },
    project: 'chrome-browser-preferences',
    snapshot: true,
    spec: 'spec.cy.js',
  })

  systemTests.it('can add extensions', {
    // as of Chrome 137, --load-extension does not work in chrome branded. In order to test this, we need to use the chrome-for-testing browser or chromium.
    browser: ['!webkit', '!chrome'], // TODO(webkit): fix+unskip, or skip and add a test that this fails with WebKit
    spec: 'spec.cy.js',
    headed: true,
    project: 'browser-extensions',
    sanitizeScreenshotDimensions: true,
    snapshot: true,
    onRun: async (exec) => {
      await Fixtures.scaffoldProject('plugin-extension')
      await exec()
    },
  })

  systemTests.it('warns and runs the spec when an extension cannot be loaded', {
    browser: 'electron',
    project: 'electron-extension-not-found',
    spec: 'spec.cy.ts',
    snapshot: true,
  })
})
