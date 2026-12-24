import systemTests from '../lib/system-tests'

describe('e2e experimental driver with a baseUrl on a domain', () => {
  systemTests.setup({
    servers: {
      port: 4477,
      onServer (app) {
        app.get('/', (_, res) => {
          res.send('<html><body><h1>Order history</h1></body></html>')
        })
      },
    },
  })

  // the runner is served from cypress-runner.foobar.com, an origin other than baseUrl's
  systemTests.it('runs the spec from the runner on baseUrl\'s site', {
    project: 'experimental-driver-base-url',
    spec: 'app.cy.ts',
    processEnv: {
      CYPRESS_INTERNAL_EXPERIMENTAL_DRIVER: '1',
    },
    expectedExitCode: 0,
  })
})
