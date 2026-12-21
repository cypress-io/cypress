import lodash from 'lodash'
import { byDriver } from '../../support/driver'

const { $, Promise } = Cypress

describe('driver/src/cypress/index', () => {
  let CypressInstance

  beforeEach(function () {
    cy.stub(Promise, 'config')

    CypressInstance = (Cypress.$Cypress as any).create({})
  })

  context('$Cypress', () => {
    it('is attached but not global', () => {
      expect((window as any).$Cypress).to.be.undefined
      expect((window.top as any).$Cypress).to.be.undefined
    })
  })

  context('$', () => {
    afterEach(() => {
      delete Cypress.$.expr[':'].foo
    })

    // https://github.com/cypress-io/cypress/issues/2830
    it('exposes expr', () => {
      expect(Cypress.$).to.have.property('expr')

      Cypress.$.expr[':'].foo = (elem) => {
        return Boolean(elem.getAttribute('foo'))
      }

      byDriver({
        legacy: () => {
          const $foo = $('<div foo=\'bar\'>foo element</div>').appendTo(cy.$$('body'))

          cy.get(':foo').then(($el) => {
            expect($el.get(0)).to.eq($foo.get(0))
          })
        },
        experimental: () => {
          // the selector works with Cypress.$ on elements the spec builds, but commands query the
          // AUT with its own selector engine, which doesn't have it
          expect($('<div><div foo=\'bar\'>foo element</div></div>').find(':foo').text()).to.eq('foo element')

          cy.on('fail', (err) => {
            expect(err.message).to.include('unsupported pseudo: foo')
          })

          cy.get(':foo').then(() => {
            throw new Error('cy.get() found an element with a custom selector the AUT doesn\'t have')
          })
        },
      })
    })

    // `$.expr[':']` is an alias for `$.expr.pseudos`; both reference the same
    // table, so a custom selector registered through either one resolves.
    it('aliases expr[\':\'] to expr.pseudos', () => {
      expect(Cypress.$.expr[':']).to.equal(Cypress.$.expr.pseudos)

      Cypress.$.expr.pseudos.foo = (elem) => {
        return Boolean(elem.getAttribute('foo'))
      }

      byDriver({
        legacy: () => {
          const $foo = $('<div foo=\'bar\'>foo element</div>').appendTo(cy.$$('body'))

          cy.get(':foo').then(($el) => {
            expect($el.get(0)).to.eq($foo.get(0))
          })
        },
        experimental: () => {
          expect($('<div><div foo=\'bar\'>foo element</div></div>').find(':foo').text()).to.eq('foo element')

          cy.on('fail', (err) => {
            expect(err.message).to.include('unsupported pseudo: foo')
          })

          cy.get(':foo').then(() => {
            throw new Error('cy.get() found an element with a custom selector the AUT doesn\'t have')
          })
        },
      })
    })
  })

  context('_', () => {
    it('exposes lodash methods', () => {
      expect(Object.getOwnPropertyNames(Cypress._)).to.include.members(Object.getOwnPropertyNames(lodash))
    })

    it('has same lodash capitalize method', () => {
      // https://github.com/cypress-io/cypress/issues/7222
      expect(Cypress._.capitalize('FOO BAR')).to.eq(lodash.capitalize('FOO BAR'))
    })
  })

  context('#backend', () => {
    it('sets __stackCleaned__ on errors', function () {
      cy.stub(CypressInstance, 'emit')
      .withArgs('backend:request')
      .yieldsAsync({
        error: {
          name: 'Error',
          message: 'msg',
          stack: 'stack',
        },
      })

      return CypressInstance.backend('foo')
      .catch((err) => {
        expect(err.backend).to.be.true

        expect(err.stack).not.to.include('From previous event')
      })
    })

    // https://github.com/cypress-io/cypress/issues/4346
    it('can complete if a circular reference is sent', () => {
      const foo: any = {
        bar: {},
      }

      foo.bar.baz = foo

      return Cypress.backend('foo' as any, foo)
      .then(() => {
        throw new Error('should not reach')
      }).catch((e) => {
        expect(e.message).to.eq('You requested a backend event we cannot handle: foo')
      })
    })
  })

  context('.isCy', () => {
    it('returns true on cy, cy chainable', () => {
      expect(Cypress.isCy(cy)).to.be.true

      const chainer = cy.wrap(undefined).then(() => {
        expect(Cypress.isCy(chainer)).to.be.true
      })
    })

    it('returns false on non-cy objects', () => {
      expect(Cypress.isCy(undefined)).to.be.false

      expect(Cypress.isCy(() => {
        return {}
      })).to.be.false
    })
  })

  context('.log', () => {
    it('throws when passing non-object to Cypress.log()', () => {
      const fn = () => {
        Cypress.log('My Log' as any)
      }

      expect(fn).to.throw().with.property('message')
      .and.include('`Cypress.log()` can only be called with an options object. Your argument was: `My Log`')

      expect(fn).to.throw().with.property('docsUrl')
      .and.eq('https://on.cypress.io/cypress-log')
    })

    it('does not throw when Cypress.log() called outside of command', () => {
      const fn = () => {
        Cypress.log({ message: 'My Log' })
      }

      expect(fn).to.not.throw()
    })
  })

  context('.sinon', () => {
    const user = { id: 42, name: 'Priya Raman', email: 'priya.raman@example.com' }

    // Cypress.sinon fakes XMLHttpRequest in the driver's window, not the spec's,
    // so requests are made through the fake class the server exposes
    const request = (server, url: string, responseType: XMLHttpRequestResponseType = '') => {
      const xhr = new server.xhr()

      xhr.open('GET', url)
      xhr.responseType = responseType
      xhr.send()

      return xhr
    }

    // The bundled sinon types leave `clock` off the server that fakeServerWithClock
    // creates, and nise only adds it when the server receives its first request
    function assertHasClock (server: sinon.SinonFakeServer): asserts server is sinon.SinonFakeServer & { clock: sinon.SinonFakeTimers } {
      expect(server).to.have.property('clock')
    }

    it('responds to requests with fakeServer', () => {
      const server = Cypress.sinon.fakeServer.create()

      try {
        server.respondWith('GET', '/users/42', [200, { 'Content-Type': 'application/json' }, JSON.stringify(user)])

        const xhr = request(server, '/users/42')

        server.respond()

        expect(xhr.status).to.eq(200)
        expect(JSON.parse(xhr.responseText)).to.deep.eq(user)
      } finally {
        server.restore()
      }
    })

    it('encodes an arraybuffer response body with fakeServer', () => {
      const server = Cypress.sinon.fakeServer.create()

      try {
        server.respondWith('GET', '/users/42', [200, { 'Content-Type': 'application/json' }, JSON.stringify(user)])

        const xhr = request(server, '/users/42', 'arraybuffer')

        server.respond()

        // the buffer comes from the driver's window, so `instanceof ArrayBuffer` is false here
        expect(Object.prototype.toString.call(xhr.response)).to.eq('[object ArrayBuffer]')
        expect(JSON.parse(new TextDecoder().decode(xhr.response))).to.deep.eq(user)
      } finally {
        server.restore()
      }
    })

    it('runs timers scheduled by a response when fakeServerWithClock responds', () => {
      const server = Cypress.sinon.fakeServerWithClock.create()
      let renderedName: string | undefined

      try {
        server.respondWith('GET', '/users/42', [200, { 'Content-Type': 'application/json' }, JSON.stringify(user)])

        const xhr = request(server, '/users/42')

        assertHasClock(server)

        xhr.onload = () => {
          server.clock.setTimeout(() => {
            renderedName = JSON.parse(xhr.responseText).name
          }, 1000)
        }

        server.respond()

        expect(renderedName).to.eq(user.name)
      } finally {
        server.restore()
      }
    })
  })

  context('.testingType', () => {
    // https://github.com/cypress-io/cypress/issues/17664
    it(`should be one of 'e2e' or 'component', not undefined`, () => {
      expect(Cypress.testingType).to.be.oneOf(['e2e', 'component'])
    })
  })

  context('private command methods', () => {
    it('throws when using Cypress.addAssertionCommand', () => {
      const addAssertionCommand = () => (Cypress as any).addAssertionCommand()

      expect(addAssertionCommand).to.throw().and.satisfy((err) => {
        expect(err.message).to.include('You cannot use the undocumented private command interface: `addAssertionCommand`')

        return true
      })
    })

    it('throws when using Cypress.addUtilityCommand', () => {
      const addUtilityCommand = () => (Cypress as any).addUtilityCommand()

      expect(addUtilityCommand).to.throw().and.satisfy((err) => {
        expect(err.message).to.include('You cannot use the undocumented private command interface: `addUtilityCommand`')

        return true
      })
    })
  })
})
