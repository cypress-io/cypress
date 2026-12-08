import systemTests from '../lib/system-tests'
import { currentRetry } from '../lib/currentRetry'

// https://github.com/cypress-io/cypress/issues/4313
context('cy.visit performance tests', function () {
  this.retries(3)

  systemTests.setup({
    servers: {
      port: 3434,
      onServer (app) {
        app.get('/keepalive', function (req, res) {
          res.type('html').send('hi')
        })

        app.get('/close', function (req, res) {
          res.set('connection', 'close').type('html').send('hi')
        })
      },
    },
  })

  const onStdout = (stdout) => {
    return stdout.replace(/^\d+%\s+of visits to \S+ finished in less than.*$/gm, 'histogram line')
  }

  systemTests.it('passes', {
    // chrome-for-testing is being skipped here because it isn't available in CI and we are performance testing in chrome. This can always be un-skipped if needed to performance test chrome for testing.
    browser: ['!webkit', '!chrome-for-testing'], // TODO(webkit): does this really need to run in all browsers? currently it's broken in webkit because we are missing deps
    configFile: 'cypress-performance.config.js',
    onStdout,
    spec: 'fast_visit.cy.js',
    snapshot: true,
    onRun (exec) {
      if (!this.test) {
        throw new Error('Mocha did not set this.test for onRun')
      }

      return exec({
        config: {
          video: false,
          env: {
            currentRetry: currentRetry(this.test),
          },
        },
      })
    },
  })
})
