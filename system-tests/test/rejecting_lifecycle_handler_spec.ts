import { stripVTControlCharacters } from 'util'
import systemTests, { expect } from '../lib/system-tests'
import type { ItOptions } from '../lib/system-tests'

const expectBothTestsPassAndErrorLogged = (loggedError: string): Pick<ItOptions, 'processEnv' | 'onRun'> => {
  return {
    // Forwards Electron's browser console to stderr, where the logged error shows up.
    processEnv: { ELECTRON_ENABLE_LOGGING: 1 },
    async onRun (exec, browserName) {
      const { stdout, stderr } = await exec()
      const output = stripVTControlCharacters(stdout)

      expect(output).to.include('✓ first test')
      expect(output).to.include('✓ second test')

      if (browserName === 'electron') {
        expect(stderr).to.include(loggedError)
      }
    },
  }
}

// https://github.com/cypress-io/cypress-internal/issues/859
describe('rejecting lifecycle event handler', () => {
  systemTests.setup()

  systemTests.it('fails each test whose test:before:run:async handler rejects, and still runs the next test', {
    spec: 'rejecting_lifecycle_handler.cy.ts',
    config: {
      screenshotOnRunFailure: false,
      expose: { LIFECYCLE_EVENT: 'test:before:run:async' },
    },
    expectedExitCode: 2,
    onStdout (stdout) {
      const output = stripVTControlCharacters(stdout)

      expect(output).to.include('1) first test')
      expect(output).to.include('2) second test')
      expect(output).to.include('handler on test:before:run:async rejected')
    },
  })

  // The handler rejects after both tests: the first test's events fire in the
  // afterEach wrapper and the last test's in the afterAll wrapper.
  ;['test:before:after:run:async', 'test:after:run:async'].forEach((event) => {
    systemTests.it(`logs the error, finishes the run and runs the next test when a ${event} handler rejects`, {
      spec: 'rejecting_lifecycle_handler.cy.ts',
      config: {
        screenshotOnRunFailure: false,
        expose: { LIFECYCLE_EVENT: event },
      },
      ...expectBothTestsPassAndErrorLogged(`handler on ${event} rejected`),
    })
  })

  // The React adapter unmounts the previous test's component on test:before:after:run:async.
  systemTests.it('logs the error, finishes the run and runs the next test when a component throws while unmounting', {
    project: 'react-vite-ts-configured',
    testingType: 'component',
    spec: 'src/ThrowsOnUnmount.cy.tsx',
    config: { screenshotOnRunFailure: false },
    ...expectBothTestsPassAndErrorLogged('CartSummary could not unsubscribe from the cart store'),
  })
})
