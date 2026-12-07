import systemTests from '../lib/system-tests'

describe('e2e testTimeout', () => {
  systemTests.setup()

  systemTests.it('fails each hook or test that runs past its budget', {
    spec: 'test_timeout.cy.ts',
    snapshot: true,
    expectedExitCode: 10,
  })
})
