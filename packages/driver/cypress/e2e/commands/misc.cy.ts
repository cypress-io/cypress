import { assertLogLength } from '../../support/utils'
import { byDriver, isExperimentalDriver } from '../../support/driver'

const { _, $, dom } = Cypress

describe('src/cy/commands/misc', () => {
  beforeEach(function () {
    cy.visit('/fixtures/jquery.html')
  })

  context('#log', () => {
    it('nulls out the subject', () => {
      cy.wrap({}).log('foo').then((subject) => {
        expect(subject).to.be.null

        // We want cy.log() to break the subject chain - any previous entries
        // (in this case `{}`) should be discarded. No re-running any previous
        // query functions once you've used `.log()` on a chain.
        expect(cy.subjectChain()).to.eql([null])
      })
    })

    describe('.log', () => {
      beforeEach(function () {
        this.logs = []

        cy.on('log:added', (attrs, log) => {
          this.lastLog = log
          this.logs.push(log)
        })

        return null
      })

      // eslint-disable-next-line mocha/handle-done-callback -- the listener calls done once the event it waits for arrives
      it('logs immediately', function (done) {
        cy.on('log:added', (attrs, log) => {
          if (log.get('name') === 'log') {
            cy.removeAllListeners('log:added')

            expect(log.get('message')).to.eq('foo, {foo: bar}')
            expect(log.get('end')).to.be.true

            done()
          }
        })

        // Query the 'body' here to verify that .log()
        // ignores the previous subject and logs only its arguments.
        cy.get('body').log('foo', { foo: 'bar' }).then(() => {
          const { lastLog } = this

          expect(lastLog.get('ended')).to.be.true
          expect(lastLog.get('snapshots').length).to.eq(1)

          expect(lastLog.get('snapshots')[0]).to.be.an('object')
        })
      })

      it('consoleProps', () => {
        return cy.log('foobarbaz', [{}]).then(function () {
          expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
            name: 'log',
            type: 'command',
            args: [[{}]],
            props: {
              message: 'foobarbaz',
            },
          })
        })
      })

      // https://github.com/cypress-io/cypress/issues/8084
      it('log does not corrupt the stack and returns subject correctly', () => {
        cy.wrap({ a: 42 }).then(async (data) => {
          cy.log('count', Object.keys(data).length)
          cy.log('another log')

          return await Object.keys(data).length
        }).then((test) => {
          expect(test).to.eq(1)
        })
      })

      // https://github.com/cypress-io/cypress/issues/16068
      it('log does not have limit to the number of arguments', function () {
        cy.log('msg', 1, 2, 3, 4)
        .then(() => {
          const { lastLog } = this

          expect(lastLog.get('message')).to.eq('msg, 1, 2, 3, 4')
        })
      })
    })
  })

  context('#wrap', () => {
    beforeEach(function () {
      byDriver({
        legacy: () => {
          this.remoteWindow = cy.state('window')

          delete this.remoteWindow.$.fn.foo
        },
        // NOTE: the AUT's jQuery is only extended by the legacy body of the jQuery wrapping test
        experimental: () => {},
      })
    })

    it('sets the subject to the first argument', () => {
      cy.wrap({}).then((subject) => {
        expect(subject).to.deep.eq({})
      })
    })

    // https://github.com/cypress-io/cypress/issues/3241
    it('cy.wrap(undefined) should retry', () => {
      const stub = cy.stub()

      // @ts-expect-error - intentionally omitting the subject
      cy.wrap().should(() => {
        stub()

        expect(stub).to.be.calledTwice
      })

      cy.wrap(undefined).should(() => {
        stub()

        expect(stub.callCount).to.eq(4)
      })
    })

    it('can wrap jquery objects and continue to chain', function () {
      byDriver({
        legacy: () => {
          this.remoteWindow.$.fn.foo = 'foo'

          const append = () => {
            setTimeout(() => {
              $('<li class=\'appended\'>appended</li>').appendTo(cy.$$('#list'))
            }, 50)
          }

          cy.on('command:retry', _.after(2, _.once(append)))

          cy.get('#list').then(($ul) => {
            cy
            // ensure that assertions are based on the real subject
            // and not the cy subject - therefore foo should be defined
            .wrap($ul).should('have.property', 'foo')

            // then re-wrap $ul and ensure that the subject passed
            // downstream is the cypress instance
            .wrap($ul)
            .find('li.appended')
            .then(($li) => {
              // must use explicit non cy.should
              // else this test will always pass
              expect($li.length).to.eq(1)
            })
          })
        },
        experimental: () => {
          // NOTE: a locator has no jQuery prototype for the AUT's `$.fn` to extend, so only the chaining is checked
          cy.get('#list').evaluate(([ul]: HTMLElement[]) => {
            setTimeout(() => {
              ul.insertAdjacentHTML('beforeend', '<li class="appended">appended</li>')
            }, 500)
          })

          cy.get('#list').then(($ul) => {
            cy
            .wrap($ul)
            .find('li.appended')
            .should('have.length', 1)
          })
        },
      })
    })

    // TODO: fix this test in 4.0 when we refactor validating subjects
    it.skip('throws a good error when wrapping mixed types: element + string', () => {
      cy.get('button').then(($btn) => {
        const btn = $btn.get(0)

        cy.wrap([btn, 'asdf']).click()
      })
    })

    it('can wrap an array of DOM elements and pass command validation', () => {
      byDriver({
        legacy: () => {
          cy.get('button').then(($btn) => {
            const btn = $btn.get(0)

            cy.wrap([btn]).click().then(($btn) => {
              expect(dom.isJquery($btn)).to.be.true
            })

            cy.wrap([btn, btn]).click({ multiple: true }).then(($btns) => {
              expect(dom.isJquery($btns)).to.be.true
            })
          })
        },
        experimental: () => {
          // the spec can't hold the AUT's elements, so a locator is wrapped in their place
          cy.get('button').then(($btn) => {
            cy.wrap($btn).click().then(($clicked) => {
              expect($clicked === $btn).to.be.true
            })

            cy.wrap($btn).click({ multiple: true }).then(($clicked) => {
              expect($clicked === $btn).to.be.true
            })
          })
        },
      })
    })

    it('can wrap an array of window without it being altered', () => {
      cy.window().then((win) => {
        cy.wrap([win]).then((arr) => {
          expect(arr).to.be.an('array')
          expect(Array.isArray(arr)).to.be.true
        })
      })
    })

    it('can wrap an array of document without it being altered', () => {
      byDriver({
        legacy: () => {
          cy.document().then((doc) => {
            cy.wrap([doc]).then((arr) => {
              expect(arr).to.be.an('array')
              expect(Array.isArray(arr)).to.be.true
              expect(arr[0]).to.eq(doc)
            })
          })
        },
        experimental: () => {
          cy.document().then((doc) => {
            cy.wrap([doc]).then((arr) => {
              expect(arr).to.be.an('array')
              expect(Array.isArray(arr)).to.be.true
              // chai refuses to compare locators, since equal ones can find different elements
              expect(arr[0] === doc).to.be.true
            })
          })
        },
      })
    })

    // https://github.com/cypress-io/cypress/issues/2927
    it('can properly handle objects with \'jquery\' functions as properties', () => {
      byDriver({
        legacy: () => {
          // the root issue here has to do with the fact that window.jquery points
          // to the jquery constructor, but not an actual jquery instance and
          // we need to account for that...
          cy.window().then((win) => {
            win.jquery = function () {}

            return win
          })
        },
        experimental: () => {
          cy.evaluate(() => {
            Reflect.set(window, 'jquery', function () {})
          })

          cy.window().then((win) => {
            return win
          })
        },
      })
    })

    it('can extend the default timeout', () => {
      Cypress.config('defaultCommandTimeout', 100)

      const timeoutPromise = new Promise((resolve) => {
        setTimeout(() => {
          resolve(null)
        }, 200)
      })

      cy.wrap(timeoutPromise, { timeout: 300 })
    })

    describe('errors', () => {
      beforeEach(function () {
        this.logs = []

        cy.on('log:added', (attrs, log) => {
          if (attrs.name === 'wrap') {
            this.lastLog = log
            this.logs.push(log)
          }
        })
      })

      it('throws when wrapping an array of windows', (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.include('`cy.scrollTo()` failed because it requires a DOM element or window.')
          expect(err.message).to.include(isExperimentalDriver() ? '[<window locator: window>]' : '[<window>]')

          done()
        })

        cy.window().then((win) => {
          cy.wrap([win]).scrollTo('bottom')
        })
      })

      it('throws when wrapping an array of documents', (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.include('`cy.screenshot()` failed because it requires a DOM element, window or document.')
          expect(err.message).to.include(isExperimentalDriver() ? '[<document locator: document>]' : '[<document>]')

          done()
        })

        cy.document().then((doc) => {
          cy.wrap([doc]).screenshot()
        })
      })

      it('throws when exceeding default timeout', function (done) {
        Cypress.config('defaultCommandTimeout', 100)

        cy.on('fail', (err) => {
          assertLogLength(this.logs, 1)
          expect(err.message).to.include('`cy.wrap()` timed out waiting `100ms` to complete.')
          expect(err.message).to.include('You called `cy.wrap()` with a promise that never resolved.')
          expect(err.message).to.include('To increase the timeout, use `{ timeout: number }`')
          expect(this.lastLog.get('error')).to.eq(err)
          done()
        })

        const timeoutPromise = new Promise((resolve) => {
          setTimeout(() => {
            resolve(null)
          }, 200)
        })

        cy.wrap(timeoutPromise)
      })

      it('throws when exceeding custom timeout', function (done) {
        cy.on('fail', (err) => {
          assertLogLength(this.logs, 1)
          expect(err.message).to.include('`cy.wrap()` timed out waiting `100ms` to complete.')
          expect(err.message).to.include('You called `cy.wrap()` with a promise that never resolved.')
          expect(err.message).to.include('To increase the timeout, use `{ timeout: number }`')
          expect(this.lastLog.get('error')).to.eq(err)
          done()
        })

        const timeoutPromise = new Promise((resolve) => {
          setTimeout(() => {
            resolve(null)
          }, 200)
        })

        cy.wrap(timeoutPromise, { timeout: 100 })
      })

      it('logs once when promise parameter is rejected', function (done) {
        cy.on('fail', (err) => {
          assertLogLength(this.logs, 1)
          expect(err.message).to.include('custom error')
          expect(this.lastLog.get('error')).to.eq(err)
          done()
        })

        const rejectedPromise = new Promise((resolve, reject) => {
          reject(new Error('custom error'))
        })

        cy.wrap(rejectedPromise)
      })

      // When a rejected promise error already has a custom `onFail` handler
      // (e.g. set by throwErrByPath in cy.prompt's throwPromptError),
      // cy.wrap's catch must not overwrite it — the log handler is a fallback only.
      it('preserves a custom onFail already attached to the rejected error', function (done) {
        const customOnFail = cy.stub()

        const err: Error & { onFail?: (err: Error) => void } = new Error('error with custom onFail')

        err.onFail = customOnFail

        const rejectedPromise = Promise.reject(err)

        cy.on('fail', () => {
          expect(customOnFail).to.have.been.calledOnce
          expect(customOnFail).to.have.been.calledWith(err)
          done()
        })

        cy.wrap(rejectedPromise)
      })
    })

    describe('circular references', () => {
      beforeEach(function () {
        this.logs = []

        cy.on('log:added', (attrs, log) => {
          this.lastLog = log
          this.logs.push(log)
        })
      })

      it('handles simple circular reference without throwing', function () {
        const obj: Record<string, unknown> = {}

        obj.self = obj

        cy.wrap(obj).then((subject) => {
          expect(subject).to.eq(obj)
          // Find the wrap log, not any assertion logs
          const wrapLog = this.logs.find((log) => log.get('name') === 'wrap')

          expect(wrapLog).to.exist
          expect(wrapLog.get('message')).to.include('[Circular]')
        })
      })

      it('handles nested circular reference (Node-like structure)', function () {
        class Node {
          parent: Node | null
          children: Node[]

          constructor () {
            this.parent = null
            this.children = []
          }

          appendChild (child: Node) {
            child.parent = this
            this.children.push(child)

            return child
          }
        }

        const rootNode = new Node()

        rootNode.appendChild(new Node()).appendChild(new Node())

        cy.wrap(rootNode).then((subject) => {
          expect(subject).to.eq(rootNode)

          const wrapLog = this.logs.find((log) => log.get('name') === 'wrap')

          expect(wrapLog).to.exist
          expect(wrapLog.get('message')).to.include('[Circular]')
        })
      })

      it('handles circular reference in arrays', function () {
        const arr: unknown[] = [1, 2, 3]

        arr.push(arr)

        cy.wrap(arr).then((subject) => {
          expect(subject).to.eq(arr)

          const wrapLog = this.logs.find((log) => log.get('name') === 'wrap')

          expect(wrapLog).to.exist
          const message = wrapLog.get('message')

          expect(message).to.include('Array[4]')
          // Should not hang or crash - the exact format may vary but should be safe
          expect(message).to.be.a('string')
        })
      })

      it('handles circular reference in objects with >2 keys', function () {
        const obj: { a: number, b: number, c: Record<string, unknown> } = {
          a: 1,
          b: 2,
          c: {},
        }

        obj.c.self = obj

        cy.wrap(obj).then((subject) => {
          expect(subject).to.eq(obj)

          const wrapLog = this.logs.find((log) => log.get('name') === 'wrap')

          expect(wrapLog).to.exist
          expect(wrapLog.get('message')).to.eq('Object{3}')
        })
      })

      it('handles multiple circular references in same object', function () {
        const obj: { a: Record<string, unknown>, b: Record<string, unknown> } = {
          a: {},
          b: {},
        }

        obj.a.self = obj
        obj.b.self = obj

        cy.wrap(obj).then((subject) => {
          expect(subject).to.eq(obj)

          const wrapLog = this.logs.find((log) => log.get('name') === 'wrap')

          expect(wrapLog).to.exist
          expect(wrapLog.get('message')).to.include('[Circular]')
        })
      })

      it('handles circular reference through multiple levels', function () {
        const obj: { level1: { level2: { level3: Record<string, unknown> } } } = {
          level1: {
            level2: {
              level3: {},
            },
          },
        }

        obj.level1.level2.level3.root = obj

        cy.wrap(obj).then((subject) => {
          expect(subject).to.eq(obj)

          const wrapLog = this.logs.find((log) => log.get('name') === 'wrap')

          expect(wrapLog).to.exist
          expect(wrapLog.get('message')).to.include('[Circular]')
        })
      })

      it('wrapped subject with circular reference can be chained', function () {
        const obj: Record<string, unknown> = {}

        obj.self = obj

        cy.wrap(obj).then((subject) => {
          expect(subject).to.eq(obj)
          expect(subject.self).to.eq(obj)
        }).then((subject) => {
          // Subject should still be accessible in subsequent commands
          expect(subject).to.eq(obj)
        })
      })
    })

    describe('.log', () => {
      beforeEach(function () {
        this.logs = []

        cy.on('log:added', (attrs, log) => {
          this.lastLog = log
          this.logs.push(log)
        })
      })

      it('can turn off logging when protocol is disabled', function () {
        cy.state('isProtocolEnabled', false)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.wrap('', { log: false }).then(() => {
          const { lastLog, hiddenLog } = this

          expect(lastLog).to.be.undefined
          expect(hiddenLog).to.be.undefined
        })
      })

      it('can send hidden log when protocol is enabled', function () {
        cy.state('isProtocolEnabled', true)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.wrap('', { log: false }).then(() => {
          const { lastLog, hiddenLog } = this

          expect(lastLog).to.be.undefined

          expect(hiddenLog.get('name')).to.eq('wrap')
          expect(hiddenLog.get('hidden')).to.be.true
          expect(hiddenLog.get('snapshots').length, 'log snapshot length').to.eq(1)
        })
      })

      it('logs immediately', function (done) {
        cy.on('log:added', (attrs, log) => {
          cy.removeAllListeners('log:added')

          expect(log.get('message')).to.eq('{}')
          expect(log.get('name')).to.eq('wrap')
          expect(log.get('end')).not.to.be.ok

          done()
        })

        cy.wrap({}).then(() => {
          const { lastLog } = this

          expect(lastLog.get('ended')).to.be.true
          expect(lastLog.get('snapshots').length).to.eq(1)
          expect(lastLog.get('snapshots')[0]).to.be.an('object')
        })
      })

      it('stringifies DOM elements and sets $el', () => {
        byDriver({
          legacy: () => {
            const body = $('body')

            cy.wrap(body).then(function ($el) {
              const { lastLog } = this

              // internally we store the real remote jquery
              // instance instead of the cypress one
              expect(lastLog.get('$el')).not.to.eq($el)

              // but make sure they are the same DOM object
              expect(lastLog.get('$el').get(0)).to.eq($el.get(0))
              expect(lastLog.get('message')).to.eq('<body>')
            })
          },
          experimental: () => {
            cy.get('body').then(($body) => {
              cy.wrap($body).then(function ($el) {
                const { lastLog } = this

                // the log keeps the subject's locator as `remoteSubject` rather than an element in $el
                expect(lastLog.remoteSubject === $el).to.be.true
                expect(lastLog.get('message')).to.eq('<element locator: body>')
              })
            })
          },
        })
      })
    })
  })
})
