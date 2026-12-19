import systemTests from '../lib/system-tests'
import type { BrowserName } from '../lib/system-tests'

describe('e2e testTimeout', () => {
  systemTests.setup()

  systemTests.it('fails each hook or test that runs past its budget', {
    spec: 'test_timeout.cy.ts',
    snapshot: true,
    expectedExitCode: 8,
  })

  systemTests.it('gives before and after hooks a limit set with Cypress.config() while the spec loads', {
    spec: 'test_timeout_runtime_global.cy.ts',
    snapshot: true,
    expectedExitCode: 2,
  })

  // Firefox and WebKit print the config validation error without the `Error`
  // line Chromium adds after it
  const permutations: BrowserName[][] = [
    ['chrome', 'electron'],
    ['firefox', 'webkit'],
  ]

  permutations.forEach((browserList) => {
    systemTests.it(`fails with the validation error for a limit that isn't a number [${browserList}]`, {
      spec: 'test_timeout_invalid.cy.ts',
      snapshot: true,
      browser: browserList,
      expectedExitCode: 2,
    })
  })
})
