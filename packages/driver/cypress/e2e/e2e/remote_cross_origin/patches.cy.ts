const credentialOptions: (RequestCredentials | undefined)[] = [undefined, 'same-origin', 'omit', 'include']

// The AUT script sends each fetch / XHR's credentials mode to an internal route on the page's origin, which
// cy.intercept doesn't see, so these check what the proxy does with it: a request on the page's own origin gets
// the page's cookies from the proxy's jar, as top would, unless its credentials mode is 'omit'.
const setAppCookie = () => {
  cy.evaluate(() => fetch('/set-cookie?cookie=session_id=8f2c1e9a40b7; Path=/').then(() => undefined))
}

const shouldHaveSentAppCookie = (alias: `@${string}`, credentialStatus: string | boolean) => {
  const cookie = cy.wait(alias).its('request.headers.cookie')

  if (credentialStatus === 'omit') {
    cookie.should('be.undefined')
  } else {
    cookie.should('eq', 'session_id=8f2c1e9a40b7')
  }
}

const isNative = () => {
  return cy.evaluate(() => [window.fetch, window.XMLHttpRequest.prototype.send].map((fn) => Function.prototype.toString.call(fn).includes('[native code]')))
}

// Each request waits for its credentials mode to reach Cypress, so the default command timeout is longer to avoid flake.
describe('experimental driver: patches in a cross-origin AUT', { browser: '!webkit', defaultCommandTimeout: 10000 }, () => {
  context('submit', () => {
    beforeEach(() => {
      cy.visit('/fixtures/primary-origin.html')
      cy.get('a[data-cy="cross-origin-secondary-link"]').click()
    })

    it('correctly submits a form when the target is _top for HTMLFormElement', () => {
      cy.get('form').should('have.attr', 'target', '_top')
      cy.get('form').evaluate(([form]: HTMLFormElement[]) => {
        form.submit()
      })

      cy.contains('Some generic content')
    })
  })

  context('setAttribute', () => {
    beforeEach(() => {
      cy.visit('/fixtures/primary-origin.html')
      cy.get('a[data-cy="cross-origin-secondary-link"]').click()
    })

    it('renames integrity to cypress-stripped-integrity for HTMLScriptElement', () => {
      cy.evaluate(() => {
        const script = document.createElement('script')

        script.setAttribute('integrity', 'sha-123')

        return [script.getAttribute('integrity'), script.getAttribute('cypress-stripped-integrity')]
      }).should('deep.equal', [null, 'sha-123'])
    })

    it('renames integrity to cypress-stripped-integrity for HTMLLinkElement', () => {
      cy.evaluate(() => {
        const script = document.createElement('link')

        script.setAttribute('integrity', 'sha-123')

        return [script.getAttribute('integrity'), script.getAttribute('cypress-stripped-integrity')]
      }).should('deep.equal', [null, 'sha-123'])
    })

    it('doesn\'t rename integrity for other elements', () => {
      cy.get('button[data-cy="alert"]').invoke('setAttribute', 'integrity', 'sha-123')
      cy.get('button[data-cy="alert"]').should('have.attr', 'integrity', 'sha-123')
      .and('not.have.attr', 'cypress-stripped-integrity')
    })
  })

  // el.integrity = … (the webpack-subresource-integrity pattern) is set via the reflected
  // property; a regex can't rewrite a non-literal value, so the setter is overridden at runtime.
  context('integrity property', () => {
    beforeEach(() => {
      cy.visit('/fixtures/primary-origin.html')
      cy.get('a[data-cy="cross-origin-secondary-link"]').click()
    })

    it('redirects the reflected integrity property to cypress-stripped-integrity for HTMLScriptElement', () => {
      cy.evaluate(() => {
        const script = document.createElement('script')

        script.integrity = 'sha-123'

        // the getter still reflects the value back so app code reading it is unaffected
        return [script.getAttribute('integrity'), script.getAttribute('cypress-stripped-integrity'), script.integrity]
      }).should('deep.equal', [null, 'sha-123', 'sha-123'])
    })

    it('redirects the reflected integrity property to cypress-stripped-integrity for HTMLLinkElement', () => {
      cy.evaluate(() => {
        const link = document.createElement('link')

        link.integrity = 'sha-123'

        return [link.getAttribute('integrity'), link.getAttribute('cypress-stripped-integrity'), link.integrity]
      }).should('deep.equal', [null, 'sha-123', 'sha-123'])
    })
  })

  context('fetch', () => {
    describe('from the AUT', () => {
      beforeEach(() => {
        cy.intercept('/test-request').as('testRequest')

        cy.visit('/fixtures/primary-origin.html')
        cy.get('a[data-cy="xhr-fetch-requests"]').click()
        setAppCookie()
      })

      describe('patches fetch in the AUT when going cross origin and sends credential status to server socket', () => {
        credentialOptions.forEach((credentialOption) => {
          describe(`for credential option ${credentialOption || 'default'}`, () => {
            const postfixedSelector = !credentialOption || credentialOption === 'same-origin' ? '' : `-${credentialOption}`
            const assertCredentialStatus = credentialOption || 'same-origin'

            it('with a url string', () => {
              cy.get(`[data-cy="trigger-fetch${postfixedSelector}"]`).click()

              shouldHaveSentAppCookie('@testRequest', assertCredentialStatus)
            })

            it('with a request object', () => {
              cy.get(`[data-cy="trigger-fetch-with-request-object${postfixedSelector}"]`).click()

              shouldHaveSentAppCookie('@testRequest', assertCredentialStatus)
            })

            it('with a url object', () => {
              cy.get(`[data-cy="trigger-fetch-with-url-object${postfixedSelector}"]`).click()

              shouldHaveSentAppCookie('@testRequest', assertCredentialStatus)
            })
          })
        })

        it('fails gracefully if fetch is called with Bad arguments and we don\'t single to the socket (must match the fetch api spec), but fetch request still proceeds', () => {
          cy.intercept('/fixtures/null').as('badRequest')
          cy.on('uncaught:exception', (err) => {
            expect(err.message).to.contain('404')

            return false
          })

          cy.get(`[data-cy="trigger-fetch-with-bad-options"]`).click()

          cy.wait('@badRequest')
        })

        it('works as expected with requests that require preflight that ultimately fail and the request does not succeed', () => {
          const uncaught = cy.stub().as('uncaught')

          cy.on('uncaught:exception', (err) => {
            expect(err.message).to.contain('CORS ERROR')
            uncaught()

            return false
          })

          cy.get(`[data-cy="trigger-fetch-with-preflight"]`).click()

          cy.get('@uncaught').should('have.been.calledOnce')
        })
      })
    })

    // ports 'from the spec bridge': cy.evaluate() runs the test's code in the AUT, where the spec bridge ran it
    describe('from cy.evaluate()', () => {
      beforeEach(() => {
        cy.intercept('/test-request').as('testRequest')
        cy.intercept('/test-request-credentials').as('testRequestCredentials')

        cy.visit('/fixtures/primary-origin.html')
        cy.get('a[data-cy="xhr-fetch-requests"]').click()
        setAppCookie()
      })

      describe('patches fetch in the AUT when going cross origin and sends credential status to server socket', () => {
        credentialOptions.forEach((credentialOption) => {
          const assertCredentialStatus = credentialOption || 'same-origin'

          // NOTE: Even if the request fails, this should be popped off the queue in the proxy and not be an issue moving forward.
          // only thing we should be concerned with is urls that go over the socket but somehow do NOT make a request.
          // This MIGHT be an issue for preflight requests failing if the browser fails the request and the request doesn't actually make it through the proxy
          describe(`for credential option ${credentialOption || 'default'}`, () => {
            it('with a url string', () => {
              cy.evaluate({ args: { credentialOption } }, ({ credentialOption }) => {
                const request = credentialOption
                  ? fetch('http://www.foobar.com:3500/test-request-credentials', {
                    credentials: credentialOption,
                  })
                  : fetch('http://www.foobar.com:3500/test-request-credentials')

                return request.then(() => undefined)
              })

              shouldHaveSentAppCookie('@testRequestCredentials', assertCredentialStatus)
            })

            it('with a request object', () => {
              cy.evaluate({ args: { credentialOption } }, ({ credentialOption }) => {
                const req = credentialOption
                  ? new Request('http://www.foobar.com:3500/test-request-credentials', {
                    credentials: credentialOption,
                  })
                  : new Request('http://www.foobar.com:3500/test-request-credentials')

                return fetch(req).then(() => undefined)
              })

              shouldHaveSentAppCookie('@testRequestCredentials', assertCredentialStatus)
            })

            it('with a url object', () => {
              cy.evaluate({ args: { credentialOption } }, ({ credentialOption }) => {
                const urlObj = new URL('/test-request-credentials', 'http://www.foobar.com:3500')
                const request = credentialOption
                  ? fetch(urlObj, {
                    credentials: credentialOption,
                  })
                  : fetch(urlObj)

                return request.then(() => undefined)
              })

              shouldHaveSentAppCookie('@testRequestCredentials', assertCredentialStatus)
            })
          })
        })

        it('fails gracefully if fetch is called with Bad arguments and we don\'t single to the socket (must match the fetch api spec), but fetch request still proceeds', () => {
          cy.intercept('/fixtures/null').as('badRequest')
          cy.on('uncaught:exception', (err) => {
            expect(err.message).to.contain('404')

            return false
          })

          cy.get(`[data-cy="trigger-fetch-with-bad-options"]`).click()

          cy.wait('@badRequest')
        })
      })

      it('works as expected with requests that require preflight that ultimately fail and the request does not succeed', () => {
        cy.evaluate(() => {
          const url = new URL('/test-request', 'http://app.foobar.com:3500').toString()

          return fetch(url, {
            credentials: 'include',
            headers: {
              'foo': 'bar',
            },
          }).then(() => {
            throw new Error('the preflight request succeeded')
          }, () => undefined)
        })
      })
    })

    // NOTE: 'patches prior to attaching to a spec bridge' is left out: the requests that page makes as it loads go to
    // another origin with the default credentials, so the proxy treats them the same whether or not they were reported

    it('does not patch fetch in the spec window or the AUT if the AUT is on the primary', () => {
      cy.visit('fixtures/xhr-fetch-requests.html')

      cy.evaluate(() => {
        window.location.href = 'http://www.foobar.com:3500/fixtures/secondary-origin.html'
      })

      cy.location('host').should('equal', 'www.foobar.com:3500')
      isNative().should('deep.equal', [false, false])

      cy.evaluate(() => {
        window.location.href = 'http://localhost:3500/fixtures/xhr-fetch-requests.html'
      })

      cy.location('host').should('equal', 'localhost:3500')

      // expect spec to NOT be patched in primary
      cy.then(() => {
        expect(Function.prototype.toString.call(fetch)).to.include('[native code]')
      })

      // expect AUT to NOT be patched in primary
      isNative().should('deep.equal', [true, true])
    })
  })

  context('xmlHttpRequest', () => {
    describe('from the AUT', () => {
      beforeEach(() => {
        cy.intercept('/test-request').as('testRequest')

        cy.visit('/fixtures/primary-origin.html')
        cy.get('a[data-cy="xhr-fetch-requests"]').click()
        setAppCookie()
      })

      describe('patches xmlHttpRequest in the AUT when going cross origin and sends credential status to server socket', () => {
        [false, true].forEach((withCredentials) => {
          it(`for withCredentials option ${withCredentials}`, () => {
            const postfixedSelector = withCredentials ? '-with-credentials' : ''

            cy.get(`[data-cy="trigger-xml-http-request${postfixedSelector}"]`).click()

            shouldHaveSentAppCookie('@testRequest', withCredentials)
          })
        })

        it('still emits credential status in the case absolute url can be parsed even though request results in 404', () => {
          cy.intercept('/null').as('badRequest')

          cy.get(`[data-cy="trigger-xml-http-request-with-bad-options"]`).click()

          shouldHaveSentAppCookie('@badRequest', false)
        })
      })

      it('works as expected with requests that require preflight that ultimately fail and the request does not succeed', () => {
        const uncaught = cy.stub().as('uncaught')

        cy.on('uncaught:exception', (err) => {
          expect(err.message).to.contain('CORS ERROR')
          uncaught()

          return false
        })

        cy.get(`[data-cy="trigger-xml-http-request-with-preflight"]`).click()

        cy.get('@uncaught').should('have.been.calledOnce')
      })
    })

    // ports 'from the spec bridge': cy.evaluate() runs the test's code in the AUT, where the spec bridge ran it
    describe('from cy.evaluate()', () => {
      beforeEach(() => {
        cy.intercept('/test-request').as('testRequest')
        cy.intercept('/test-request-credentials').as('testRequestCredentials')

        cy.visit('/fixtures/primary-origin.html')
        cy.get('a[data-cy="xhr-fetch-requests"]').click()
        setAppCookie()
      })

      describe('patches xmlHttpRequest in the spec bridge', () => {
        [false, true].forEach((withCredentials) => {
          it(`for withCredentials option ${withCredentials}`, () => {
            cy.evaluate({ args: { withCredentials } }, ({ withCredentials }) => {
              const url = new URL('/test-request-credentials', 'http://www.foobar.com:3500').toString()

              return new Promise<void>((resolve, reject) => {
                const xhr = new XMLHttpRequest()

                xhr.open('GET', url)
                xhr.withCredentials = withCredentials
                xhr.onload = function () {
                  resolve()
                }

                xhr.onerror = function () {
                  reject(new Error('the request failed'))
                }

                xhr.send()
              })
            })

            shouldHaveSentAppCookie('@testRequestCredentials', withCredentials)
          })
        })

        it('still emits credential status in the case absolute url can be parsed even though request results in 404', () => {
          cy.intercept('/null').as('badRequest')

          cy.get(`[data-cy="trigger-xml-http-request-with-bad-options"]`).click()

          shouldHaveSentAppCookie('@badRequest', false)
        })

        it('works as expected with requests that require preflight that ultimately fail and the request does not succeed', () => {
          cy.evaluate(() => {
            const url = new URL('/test-request', 'http://app.foobar.com:3500').toString()

            return new Promise<void>((resolve, reject) => {
              const xhr = new XMLHttpRequest()

              xhr.open('GET', url)
              xhr.withCredentials = true
              xhr.onload = function () {
                // if this request passes, fail the test
                reject(new Error('the preflight request succeeded'))
              }

              xhr.onerror = function () {
                resolve()
              }

              xhr.send()
            })
          })
        })
      })
    })

    // NOTE: 'patches prior to attaching to a spec bridge' is left out: the requests that page makes as it loads go to
    // another origin with the default credentials, so the proxy treats them the same whether or not they were reported

    it('does not patch xmlHttpRequest in the spec window or the AUT if the AUT is on the primary', () => {
      cy.visit('fixtures/xhr-fetch-requests.html')

      cy.evaluate(() => {
        window.location.href = 'http://www.foobar.com:3500/fixtures/secondary-origin.html'
      })

      cy.location('host').should('equal', 'www.foobar.com:3500')
      isNative().should('deep.equal', [false, false])

      cy.evaluate(() => {
        window.location.href = 'http://localhost:3500/fixtures/xhr-fetch-requests.html'
      })

      cy.location('host').should('equal', 'localhost:3500')

      // expect spec to NOT be patched in primary
      cy.then(() => {
        expect(Function.prototype.toString.call(XMLHttpRequest.prototype.send)).to.include('[native code]')
      })

      // expect AUT to NOT be patched in primary
      isNative().should('deep.equal', [true, true])
    })
  })
})
