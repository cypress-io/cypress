import systemTests from '../lib/system-tests'
import type { BrowserName } from '../lib/system-tests'

describe('idle backstop', () => {
  systemTests.setup()

  const browsers: BrowserName[] = ['chrome', 'electron', 'firefox', 'webkit']

  browsers.forEach((browser) => {
    context(`when the page freezes in ${browser}`, () => {
      systemTests.it('fails the test and skips the remaining specs', {
        browser,
        spec: 'idle_backstop_frozen_page.cy.ts,simple.cy.js',
        processEnv: {
          CYPRESS_IDLE_TIMEOUT: 5000,
        },
        snapshot: true,
        expectedExitCode: 1,
        onStdout (stdout) {
          const running = stdout.split('Running:').length - 1

          expect(running).to.eq(1)
        },
      })
    })
  })
})
