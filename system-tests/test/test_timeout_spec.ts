import systemTests from '../lib/system-tests'

describe('e2e testTimeout', () => {
  systemTests.setup()

  systemTests.it('fails each hook or test that runs past its budget', {
    spec: 'test_timeout.cy.ts',
    snapshot: true,
    expectedExitCode: 10,
  })

  systemTests.it('gives before and after hooks a limit set with Cypress.config() while the spec loads', {
    spec: 'test_timeout_runtime_global.cy.ts',
    snapshot: true,
    expectedExitCode: 2,
  })
})
