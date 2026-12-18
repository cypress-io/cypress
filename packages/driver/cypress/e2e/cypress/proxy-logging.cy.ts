import { expect } from 'chai'
import { byDriver, isExperimentalDriver } from '../../support/driver'
import { defineWindowStub } from '../../support/utils'

// The default network path intercepts in the browser through CDP, which only
// Chromium-family browsers support; Firefox, Electron, and WebKit stay on the
// HTTP/1 proxy either way.
const usesBrowserNetworkPath = !Cypress.config('forceHttp1') && Cypress.isBrowser([{ name: '!electron', family: 'chromium' }])

// The spec's own requests go to its origin. The legacy driver serves the spec on baseUrl's origin;
// the experimental driver serves it apart, from the runner's.
const specOrigin = isExperimentalDriver() ? window.location.origin : 'http://localhost:3500'

describe('Proxy Logging', () => {
  const { _ } = Cypress

  const url = '/testFlag'
  const alias = 'aliasName'

  function testFlag (expectStatus, expectInterceptions, setupFn, getFn) {
    return () => {
      setupFn()

      let resolve
      const p = new Promise((_resolve) => resolve = _resolve)

      function testLog (log) {
        expect(log.alias).to.eq(expectInterceptions.length ? alias : undefined)
        expect(log.renderProps).to.deep.include({
          interceptions: expectInterceptions,
          ...(expectStatus ? { status: expectStatus } : {}),
        })

        resolve()
      }

      cy.then(() => {
        cy.on('log:changed', (log) => {
          if (['request', 'xhr'].includes(log.name)) {
            try {
              testLog(log)
              resolve()
            } catch (err) {
              // eslint-disable-next-line no-console
              console.error('assertions failed:', err)
            }
          }
        })

        getFn(url)
      }).then(() => p)

      if (expectStatus) {
        cy.wait(`@${alias}`)
      }
    }
  }

  context('request logging', () => {
    it('fetch log shows resource type, url, method, and status code and has expected snapshots and consoleProps', {
      // TODO(webkit): fix+unskip for webkit release
      browser: '!webkit',
      // eslint-disable-next-line mocha/handle-done-callback -- the listener calls done once the event it waits for arrives
    }, (done) => {
      byDriver({
        legacy: () => {
          // tslint:disable:no-floating-promises
          fetch('/some-url')

          // trigger: Cypress.Log() called
          cy.once('log:added', (log) => {
            expect(log.snapshots).to.be.undefined
            expect(log.displayName).to.eq('fetch')
            expect(log.renderProps).to.include({
              indicator: 'pending',
              message: 'GET /some-url',
            })

            expect(log.consoleProps.props).to.include({
              Method: 'GET',
              'Resource Type': 'fetch',
              'Request went to origin?': 'yes',
              'URL': 'http://localhost:3500/some-url',
            })

            // case depends on browser
            const refererKey = _.keys(log.consoleProps.props['Request Headers']).find((k) => k.toLowerCase() === 'referer') || 'referer'

            expect(log.consoleProps.props['Request Headers']).to.include({
              [refererKey]: window.location.href,
            })

            expect(log.consoleProps.props).to.not.have.property('Response Headers')
            expect(log.consoleProps.props).to.not.have.property('Matched `cy.intercept()`')

            // trigger: .snapshot('request')
            cy.on('log:changed', (log) => {
              try {
                expect(log.snapshots.map((v) => v.name)).to.deep.eq(['request', 'response'])
                expect(log.consoleProps.props['Response Headers']).to.include({
                  'x-powered-by': 'Express',
                })

                expect(log.consoleProps.props).to.not.have.property('Matched `cy.intercept()`')
                expect(log.renderProps).to.include({
                  indicator: 'bad',
                  message: 'GET 404 /some-url',
                })

                expect(Object.keys(log.consoleProps.props)).to.deep.eq(
                  ['Resource Type', 'Method', 'URL', 'Request went to origin?', 'Request Headers', 'Response Status Code', 'Response Headers'],
                )
              } catch (err) {
                // don't throw, eventually the log update will come in
                // eslint-disable-next-line no-console
                console.error('assertion error', err)

                return
              }

              done()
            })
          })
        },
        // the app's own request, which goes to baseUrl's origin; the spec's goes to the runner's
        experimental: () => {
          let logged = false

          cy.visit('/fixtures/generic.html').then(() => {
            cy.on('log:added', (log) => {
              if (logged || log.displayName !== 'fetch') return

              logged = true

              expect(log.snapshots).to.be.undefined
              expect(log.renderProps).to.include({
                indicator: 'pending',
                message: 'GET /some-url',
              })

              expect(log.consoleProps.props).to.include({
                Method: 'GET',
                'Resource Type': 'fetch',
                'Request went to origin?': 'yes',
                'URL': 'http://localhost:3500/some-url',
              })

              // case depends on browser
              const refererKey = _.keys(log.consoleProps.props['Request Headers']).find((k) => k.toLowerCase() === 'referer') || 'referer'

              expect(log.consoleProps.props['Request Headers']).to.include({
                [refererKey]: 'http://localhost:3500/fixtures/generic.html',
              })

              expect(log.consoleProps.props).to.not.have.property('Response Headers')
              expect(log.consoleProps.props).to.not.have.property('Matched `cy.intercept()`')

              cy.on('log:changed', (log) => {
                if (log.displayName !== 'fetch') return

                try {
                  expect(log.snapshots.map((v) => v.name)).to.deep.eq(['request', 'response'])
                  expect(log.consoleProps.props['Response Headers']).to.include({
                    'x-powered-by': 'Express',
                  })

                  expect(log.consoleProps.props).to.not.have.property('Matched `cy.intercept()`')
                  expect(log.renderProps).to.include({
                    indicator: 'bad',
                    message: 'GET 404 /some-url',
                  })

                  expect(Object.keys(log.consoleProps.props)).to.deep.eq(
                    ['Resource Type', 'Method', 'URL', 'Request went to origin?', 'Request Headers', 'Response Status Code', 'Response Headers'],
                  )
                } catch (err) {
                  // don't throw, eventually the log update will come in
                  // eslint-disable-next-line no-console
                  console.error('assertion error', err)

                  return
                }

                done()
              })
            })
          })

          cy.evaluate(() => {
            void fetch('/some-url')
          })
        },
      })
    })

    it('does not log an unintercepted non-xhr/fetch request', (done) => {
      byDriver({
        legacy: () => {
          const img = new Image()
          const logs: any[] = []
          let imgLoaded = false

          cy.on('log:added', (log) => {
            if (imgLoaded) return

            logs.push(log)
          })

          img.onload = () => {
            imgLoaded = true
            expect(logs).to.have.length(0)
            done()
          }

          img.src = `/fixtures/media/cypress.png?${Date.now()}`
        },
        // the fixture is served on baseUrl's origin, so the AUT requests it
        experimental: () => {
          const logs: any[] = []

          cy.visit('/fixtures/generic.html')
          defineWindowStub('onImageLoad', 'imageLoaded')
          cy.then(() => {
            cy.on('log:added', (log) => {
              if (log.name === 'request') logs.push(log)
            })
          })

          cy.evaluate({ args: { src: `/fixtures/media/cypress.png?${Date.now()}` } }, ({ src }) => {
            const img = new Image()

            img.onload = () => window['onImageLoad']()
            img.src = src
          })

          cy.get('@imageLoaded').should('be.called').then(() => {
            expect(logs).to.have.length(0)
            done()
          })
        },
      })
    })

    it('does not inherit the message of the currently running command', () => {
      const logs: any[] = []

      cy.on('log:added', (log) => {
        if (log.name !== 'request') return

        logs.push(log)
      })

      // delay the fetch call by 100ms to ensure it gets
      // triggered during the cy.wait() below
      // tslint:disable:no-floating-promises
      setTimeout(() => {
        fetch('/some-url')
      }, 100)

      // eslint-disable-next-line cypress/no-unnecessary-waiting -- the fetch has to fire while cy.wait() is running
      cy.wait(200).then(() => {
        expect(logs).to.have.length(1)
        expect(logs[0].message).to.eq('')
      })
    })

    context('with cy.intercept()', () => {
      it('shows non-xhr/fetch log if intercepted', (done) => {
        const src = `/fixtures/media/cypress.png?${Date.now()}`

        cy.intercept('/fixtures/**/*.png*')
        .then(() => {
          cy.once('log:added', (log) => {
            expect(log.displayName).to.eq('image')
            expect(log.renderProps).to.include({
              indicator: 'pending',
              message: `GET ${src}`,
            })

            done()
          })

          const img = new Image()

          img.src = src
        })
      })

      it('shows the response status of an intercepted non-xhr/fetch request', () => {
        const src = `/fixtures/media/cypress.png?${Date.now()}`
        const imageLogs: any[] = []

        cy.on('log:changed', (log) => {
          if (log.displayName === 'image') imageLogs.push(log)
        })

        byDriver({
          legacy: () => {
            cy.intercept('/fixtures/**/*.png*')
            .then(() => {
              const img = new Image()

              img.src = src
            })
          },
          // the fixture is served on baseUrl's origin, so the AUT requests it
          experimental: () => {
            cy.visit('/fixtures/generic.html')
            cy.intercept('/fixtures/**/*.png*')
            cy.evaluate({ args: { src } }, ({ src }) => {
              const img = new Image()

              img.src = src
            })
          },
        })

        cy.wrap(imageLogs).should((logs) => {
          expect(logs[logs.length - 1]?.renderProps).to.include({
            indicator: 'successful',
            message: `GET 200 ${src}`,
          })
        })
      })

      it('shows cy.visit if intercepted', () => {
        cy.intercept('/fixtures/empty.html')
        .then(() => {
          // trigger: cy.visit()
          cy.once('log:added', (log) => {
            expect(log.name).to.eq('visit')
            // trigger: intercept Cypress.Log
            cy.once('log:added', (log) => {
              expect(log.displayName).to.eq('document')
            })
          })
        })
        .visit('/fixtures/empty.html')
      })

      // eslint-disable-next-line mocha/handle-done-callback -- the listener calls done once the event it waits for arrives
      it('intercept log has consoleProps with intercept info', (done) => {
        cy.intercept('/some-url', 'stubbed response').as('alias')
        .then(() => {
          // tslint:disable:no-floating-promises
          fetch('/some-url')
        })

        cy.on('log:changed', (log) => {
          if (log.displayName !== 'fetch') return

          try {
            expect(log.renderProps).to.deep.include({
              message: 'GET 200 /some-url',
              indicator: 'successful',
              status: undefined,
              interceptions: [{
                alias: 'alias',
                command: 'intercept',
                type: 'stub',
              }],
            })

            expect(Object.keys(log.consoleProps.props)).to.deep.eq(
              ['Resource Type', 'Method', 'URL', 'Request went to origin?', 'Matched `cy.intercept()`', 'Request Headers', 'Response Status Code', 'Response Headers', 'Response Body'],
            )

            const interceptProps = log.consoleProps.props['Matched `cy.intercept()`']

            expect(interceptProps).to.deep.eq({
              Alias: 'alias',
              Request: {
                method: 'GET',
                url: `${specOrigin}/some-url`,
                body: '',
                // NOTE: accepted MITM → CDP drift (#34562): proxy-off there is no
                // browser→proxy hop to report, and the protocol negotiated with the
                // origin is not knowable while the request is paused, so httpVersion
                // is honestly absent rather than a fabricated 1.1.
                ...(usesBrowserNetworkPath ? {} : { httpVersion: '1.1' }),
                query: {},
                responseTimeout: Cypress.config('responseTimeout'),
                headers: interceptProps.Request.headers,
                resourceType: 'fetch',
              },
              Response: {
                body: 'stubbed response',
                statusCode: 200,
                url: `${specOrigin}/some-url`,
                headers: interceptProps.Response.headers,
              },
              RouteMatcher: {
                url: '/some-url',
              },
              RouteHandler: 'stubbed response',
              'RouteHandler Type': 'StaticResponse stub',
            })
          } catch (error) {
            // don't throw, eventually the log update will come in
            // eslint-disable-next-line no-console
            console.error('assertion error', error)

            return
          }

          done()
        })
      })

      // eslint-disable-next-line mocha/handle-done-callback -- the listener calls done once the event it waits for arrives
      it('shows successful indicator for 304 Not Modified responses', (done) => {
        cy.intercept('/some-url', { statusCode: 304 }).as('alias')
        .then(() => {
          // tslint:disable:no-floating-promises
          fetch('/some-url')
        })

        cy.on('log:changed', (log) => {
          if (log.displayName !== 'fetch') return

          try {
            expect(log.renderProps).to.deep.include({
              indicator: 'successful',
              message: 'GET 304 /some-url',
            })
          } catch (error) {
            // don't throw, eventually the log update will come in
            // eslint-disable-next-line no-console
            console.error('assertion error', error)

            return
          }

          done()
        })
      })

      it('works with forceNetworkError', () => {
        const logs = new Map()

        const logHandler = (log) => {
          if (log.displayName === 'fetch') {
            logs.set(log.id, log)
          }
        }

        cy.on('log:added', logHandler)
        cy.on('log:changed', logHandler)

        cy.intercept('/foo', { forceNetworkError: true }).as('alias')
        .then(() => {
          return fetch('/foo')
          .catch(() => {})
        })
        .wrap(logs)
        .should((logs) => {
          // retries...
          expect(logs).to.have.length.greaterThan(0)

          for (const entry of logs) {
            const log = entry[1]

            expect(log.err).to.include({ name: 'Error' })
            expect(log.consoleProps.error).to.include('forceNetworkError called')
            expect(log.snapshots.map((v) => v.name)).to.deep.eq(['request', 'error'])
            expect(log.state).to.eq('failed')
          }
        })
      })

      context('flags', () => {
        const testFlagFetch = (expectStatus, expectInterceptions, setupFn) => {
          return testFlag(expectStatus, expectInterceptions, setupFn, (url) => fetch(url))
        }

        it('is unflagged when not intercepted', testFlagFetch(
          undefined,
          [],
          () => {},
        ))

        it('spied flagged as expected', testFlagFetch(
          undefined,
          [{
            command: 'intercept',
            alias,
            type: 'spy',
          }],
          () => {
            cy.intercept(url).as(alias)
          },
        ))

        it('spy function flagged as expected', testFlagFetch(
          undefined,
          [{
            command: 'intercept',
            alias,
            type: 'function',
          }],
          () => {
            cy.intercept(url, () => {}).as(alias)
          },
        ))

        it('stubbed flagged as expected', testFlagFetch(
          undefined,
          [{
            command: 'intercept',
            alias,
            type: 'stub',
          }],
          () => {
            cy.intercept(url, 'stubbed response').as(alias)
          },
        ))

        it('stubbed flagged as expected with req.reply', testFlagFetch(
          undefined,
          [{
            command: 'intercept',
            alias,
            type: 'function',
          }],
          () => {
            cy.intercept(url, (req) => {
              req.headers.foo = 'bar'
              req.reply('stubby mc stub')
            }).as(alias)
          },
        ))

        it('req modified flagged as expected', testFlagFetch(
          'req modified',
          [{
            command: 'intercept',
            alias,
            type: 'function',
          }],
          () => {
            cy.intercept(url, (req) => {
              req.headers.foo = 'bar'
            }).as(alias)
          },
        ))

        it('res modified flagged as expected', testFlagFetch(
          'res modified',
          [{
            command: 'intercept',
            alias,
            type: 'function',
          }],
          () => {
            cy.intercept(url, (req) => {
              req.continue((res) => {
                res.headers.foo = 'bar'
              })
            }).as(alias)
          },
        ))

        it('req + res modified flagged as expected', testFlagFetch(
          'req + res modified',
          [{
            command: 'intercept',
            alias,
            type: 'function',
          }],
          () => {
            cy.intercept(url, (req) => {
              req.headers.foo = 'bar'
              req.continue((res) => {
                res.headers.foo = 'bar'
              })
            }).as(alias)
          },
        ))
      })

      context('with log prop', () => {
        it('can hide an intercepted request for an image', () => {
          const logs: any[] = []

          cy.intercept('**/cypress.png*', { log: false }).as('image')
          .then(() => {
            cy.on('log:added', (log) => {
              if (log.name !== 'request') return

              logs.push(log)
            })

            const img = new Image()

            img.src = `/fixtures/media/cypress.png?${Date.now()}`
          })
          .wait('@image')
          .then(() => {
            expect(logs).to.have.length(0)
          })
        })

        it('uses the final interceptor to determine if a log should be made', (done) => {
          const logs: any[] = []

          cy.on('log:added', (log) => {
            if (log.name !== 'request') return

            logs.push(log)
          })

          cy.intercept('**/cypress.png?*', { log: true }).as('log-me')
          .intercept('**/cypress.png?dont-log-me-*', { log: false }).as('dont-log-me')
          .then(() => {
            const img = new Image()

            img.src = `/fixtures/media/cypress.png?dont-log-me-${Date.now()}`
          })
          .wait('@dont-log-me')
          .then(() => {
            expect(logs).to.have.length(0)

            const img = new Image()

            img.src = `/fixtures/media/cypress.png?log-me-${Date.now()}`

            cy.once('log:added', (log) => {
              expect(log.name).to.eq('request')
              expect(log.displayName).to.eq('image')
              done()
            })
          })
        })

        it('can disable fetch logs', () => {
          const logs: any[] = []

          cy.intercept({ resourceType: 'fetch' }, { log: false }).as('fetch')
          .then(() => {
            cy.on('log:added', (log) => {
              if (log.name !== 'request') return

              logs.push(log)
            })

            return fetch(`/foo?${Date.now()}`)
          })
          .wait('@fetch')
          .then(() => {
            expect(logs).to.have.length(0)
          })
        })
      })
    })
  })
})
