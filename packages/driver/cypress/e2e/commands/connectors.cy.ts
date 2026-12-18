import { assertLogLength } from '../../support/utils'
import { byDriver } from '../../support/driver'

const { _, Promise, $ } = Cypress

describe('src/cy/commands/connectors', () => {
  describe('with jquery', () => {
    beforeEach(function () {
      cy.visit('/fixtures/jquery.html')
    })

    context('#spread', () => {
      it('spreads an array into individual arguments', () => {
        cy.noop([1, 2, 3]).spread((one, two, three) => {
          expect(one).to.eq(1)
          expect(two).to.eq(2)
          expect(three).to.eq(3)
        })
      })

      it('spreads a jQuery wrapper into individual arguments', () => {
        byDriver({
          legacy: () => {
            cy.noop($('div')).spread((first, second) => {
              expect(first.tagName).to.eq('DIV')
              expect(first.innerText).to.eq('div')
              expect(second.tagName).to.eq('DIV')
              expect(second.innerText).to.contain('Nested Find')
            })
          },
          experimental: () => {
            cy.get('div').evaluate((divs: HTMLElement[]) => {
              return divs.map((div) => ({ tagName: div.tagName, innerText: div.innerText }))
            }).spread((first, second) => {
              expect(first.tagName).to.eq('DIV')
              expect(first.innerText).to.eq('div')
              expect(second.tagName).to.eq('DIV')
              expect(second.innerText).to.contain('Nested Find')
            })
          },
        })
      })

      it('passes timeout option to spread', () => {
        cy.timeout(50)

        cy.noop([1, 2, 3]).spread({ timeout: 150 }, () => {
          Promise.delay(100)
        })
      })

      describe('errors', {
        defaultCommandTimeout: 50,
      }, () => {
        it('throws when subject isn\'t array-like', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.eq('`cy.spread()` requires the existing subject be array-like.')
            expect(err.docsUrl).to.eq('https://on.cypress.io/spread')

            done()
          })

          cy.noop({}).spread(() => {})
        })

        it('throws when promise timeout', (done) => {
          const logs: any[] = []

          cy.on('log:added', (attrs, log) => {
            logs?.push(log)
          })

          cy.on('fail', (err) => {
            expect(logs.length).to.eq(1)
            expect(logs[0].get('error')).to.eq(err)
            expect(err.message).to.include('`cy.spread()` timed out after waiting `20ms`.')

            done()
          })

          cy.noop([1, 2, 3]).spread({ timeout: 20 }, () => {
            return new Promise(() => {})
          })
        })

        it('throws when mixing up async + sync return values', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.spread()` failed because you are mixing up async and sync code.')
            expect(err.message).to.include('The value you synchronously returned was: `foo`')
            expect(err.docsUrl).to.eq('https://on.cypress.io/spread')

            done()
          })

          cy.noop([1, 2]).spread(() => {
            cy.log('hi')

            return 'foo'
          })
        })
      })
    })

    context('#then', () => {
      it('converts raw DOM elements', () => {
        byDriver({
          legacy: () => {
            const div = cy.$$('div:first').get(0)

            cy.wrap(div).then(($div) => {
              expect($div.get(0)).to.eq(div)
            })
          },
          experimental: () => {
            // NOTE: the test only gets locators from the experimental driver, never the AUT's elements
            // themselves, so there's no raw DOM element to wrap.
          },
        })
      })

      it('does not insert a mocha callback', () => {
        cy.noop().then(() => {
          // queue: visit -> noop -> then
          expect(cy.queue.length).to.eq(3)
        })
      })

      it('passes timeout option to then', () => {
        cy.timeout(50)

        return cy.then({ timeout: 150 }, () => {
          return Promise.delay(100)
        })
      })

      it('can resolve nested thens', () => {
        cy.get('div:first').then(() => {
          cy.get('div:first').then(() => {
            cy.get('div:first')
          })
        })
      })

      it('can resolve cypress commands inside of a promise', () => {
        let _then = false

        cy.wrap(null).then(() => {
          return Promise.delay(10).then(() => {
            cy.then(() => {
              _then = true
            })
          })
        }).then(() => {
          expect(_then).to.be.true
        })
      })

      it('can resolve chained cypress commands inside of a promise', () => {
        let _then = false

        cy.wrap(null).then(() => {
          return Promise.delay(10).then(() => {
            cy.get('div:first').then(() => {
              _then = true
            })
          })
        }).then(() => {
          expect(_then).to.be.true
        })
      })

      it('can resolve cypress instance inside of a promise', () => {
        cy.then(() => {
          return Promise.delay(10).then(() => {
            return cy
          })
        })
      })

      it('passes values to the next command', () => {
        cy
        .wrap({ foo: 'bar' }).then((obj) => {
          return obj.foo
        }).then((val) => {
          expect(val).to.eq('bar')
        })
      })

      it('does not throw when returning thenables with cy commands', () => {
        cy
        .wrap({ foo: 'bar' })
        .then((obj) => {
          return new Promise((resolve) => {
            // eslint-disable-next-line cypress/no-unnecessary-waiting -- any queued command works here; the spec tests how .then() handles it
            cy.wait(10)

            resolve(obj.foo)
          })
        })
      })

      it('should pass the eventually resolved thenable value downstream', () => {
        cy
        .wrap({ foo: 'bar' })
        .then((obj) => {
          // eslint-disable-next-line cypress/no-unnecessary-waiting -- any queued command works here; the spec tests how .then() handles it
          return cy
          .wait(10)
          .then(() => {
            return obj.foo
          })
          .then((value) => {
            expect(value).to.eq('bar')

            return value
          })
        })
        .then((val) => {
          expect(val).to.eq('bar')
        })
      })

      it('should not pass the eventual resolve thenable value downstream because thens are not connected', () => {
        cy
        .wrap({ foo: 'bar' })
        .then((obj) => {
          // eslint-disable-next-line cypress/no-unnecessary-waiting -- any queued command works here; the spec tests how .then() handles it
          cy
          .wait(10)
          .then(() => {
            return obj.foo
          })
          .then((value) => {
            expect(value).to.eq('bar')

            return value
          })
        })

        cy.then((val) => {
          expect(val).to.be.undefined
        })
      })

      it('passes the existing subject if ret is undefined', () => {
        cy.wrap({ foo: 'bar' }).then((obj) => {
          return undefined
        }).then((obj) => {
          expect(obj).to.deep.eq({ foo: 'bar' })
        })
      })

      it('sets the subject to null when given null', () => {
        cy.wrap({ foo: 'bar' }).then((obj) => {
          return null
        }).then((obj) => {
          expect(obj).to.be.null
        })
      })

      it('completely resets the subject chain when queries are used', () => {
        cy.wrap('foo')
        .then(() => cy.get('body'))
        .then(() => {
          // We expect the current subject chain to look like [undefined, get()],
          // inherited from .get() inside the first .then().

          // There was a regression where it would instead look like ['foo', get()],
          // mixing the subjects from .wrap() and .get().
          expect(cy.subjectChain()[0]).to.be.undefined
        })
      })

      describe('errors', {
        defaultCommandTimeout: 100,
      }, () => {
        beforeEach(function () {
          this.logs = []

          cy.on('log:added', (attrs, log) => {
            this.lastLog = log
            this.logs?.push(log)
          })

          return null
        })

        it('throws when promise timeout', function (done) {
          cy.on('fail', (err) => {
            const { lastLog } = this

            assertLogLength(this.logs, 1)
            expect(lastLog.get('error')).to.eq(err)
            expect(err.message).to.include('`cy.then()` timed out after waiting `150ms`.')

            done()
          })

          cy.then({ timeout: 150 }, () => {
            return new Promise(() => {})
          })
        })

        it('throws when mixing up async + sync return values', function (done) {
          cy.on('fail', (err) => {
            const { lastLog } = this

            assertLogLength(this.logs, 1)
            expect(lastLog.get('error')).to.eq(err)
            expect(err.message).to.include('`cy.then()` failed because you are mixing up async and sync code.')
            expect(err.docsUrl).to.eq('https://on.cypress.io/then')

            done()
          })

          cy.then(() => {
            // eslint-disable-next-line cypress/no-unnecessary-waiting -- enqueues a command inside cy.then() to trigger the mixed async and sync code error
            cy.wait(5000)

            return 'foo'
          })
        })

        it('unbinds command:enqueued in the case of an error thrown', function (done) {
          const listeners: number[] = []

          cy.on('fail', () => {
            listeners.push(cy.listeners('command:enqueued').length)

            assertLogLength(this.logs, 1)
            expect(listeners).to.deep.eq([1, 0])

            done()
          })

          cy.then(() => {
            listeners.push(cy.listeners('command:enqueued').length)

            throw new Error('foo')
          })
        })
      })

      describe('yields to remote jQuery subject', () => {
        beforeEach(function () {
          this.remoteWindow = cy.state('window')
        })

        it('calls the callback function with the remote jQuery subject', function () {
          byDriver({
            legacy: () => {
              this.remoteWindow.$.fn.foo = () => {}

              cy
              .get('div:first').then(function ($div) {
                expect($div).to.be.instanceof(this.remoteWindow.$)

                return $div
              })
              .then(function ($div) {
                expect($div).to.be.instanceof(this.remoteWindow.$)
              })
            },
            experimental: () => {
              // NOTE: the AUT's jQuery is cross-origin to the test, and .then() gets a locator from the
              // experimental driver rather than the AUT's jQuery object, so there's no remote jQuery to check.
            },
          })
        })

        it('does not store the remote jquery object as the subject', () => {
          byDriver({
            legacy: () => {
              cy
              .get('div:first').then(function ($div) {
                expect($div).to.be.instanceof(this.remoteWindow.$)

                return $div
              })
              .then(function () {
                expect(cy.subject()).not.to.be.instanceof(this.remoteWindow.$)
              })
            },
            experimental: () => {
              // NOTE: the AUT's jQuery is cross-origin to the test, and .then() gets a locator from the
              // experimental driver rather than the AUT's jQuery object, so there's no remote jQuery to check.
            },
          })
        })
      })
    })

    context('#invoke', () => {
      beforeEach(function () {
        this.remoteWindow = cy.state('window')
      })

      describe('assertion verification', {
        defaultCommandTimeout: 200,
      }, () => {
        beforeEach(function () {
          byDriver({
            legacy: () => {
              delete this.remoteWindow.$.fn.foo
            },
            // the experimental tests use an attribute the page sets, not a jQuery method, since
            // .invoke() calls the element's own methods there
            experimental: () => {},
          })

          this.logs = []

          cy.on('log:added', (attrs, log) => {
            this.lastLog = log

            return this.logs?.push(log)
          })

          return null
        })

        it('eventually passes the assertion', function () {
          byDriver({
            legacy: () => {
              cy.on('command:retry', _.after(2, () => {
                this.remoteWindow.$.fn.foo = () => {
                  return 'foo'
                }
              }))

              cy.get('div:first').invoke('foo').should('eq', 'foo').then(function () {
                const { lastLog } = this

                expect(lastLog.get('name')).to.eq('assert')
                expect(lastLog.get('state')).to.eq('passed')
                expect(lastLog.get('ended')).to.be.true
              })
            },
            experimental: () => {
              cy.get('div:first', { log: false }).evaluate({ log: false }, ([div]: HTMLElement[]) => {
                setTimeout(() => div.setAttribute('data-foo', 'foo'), 50)
              })

              cy.get('div:first').invoke('getAttribute', 'data-foo').should('eq', 'foo').then(function () {
                const { lastLog } = this

                expect(lastLog.get('name')).to.eq('assert')
                expect(lastLog.get('state')).to.eq('passed')
                expect(lastLog.get('ended')).to.be.true
              })
            },
          })
        })

        it('eventually fails the assertion', function (done) {
          byDriver({
            legacy: () => {
              cy.on('command:retry', _.after(2, () => {
                this.remoteWindow.$.fn.foo = () => {
                  return 'foo'
                }
              }))

              cy.on('fail', (err) => {
                const { lastLog } = this

                expect(err.message).to.include(lastLog.get('error').message)
                expect(err.message).not.to.include('undefined')
                expect(lastLog.get('name')).to.eq('assert')
                expect(lastLog.get('state')).to.eq('failed')
                expect(lastLog.get('error')).to.be.an.instanceof(chai.AssertionError)

                done()
              })

              cy.get('div:first').invoke('foo').should('eq', 'bar')
            },
            experimental: () => {
              cy.get('div:first', { log: false }).evaluate({ log: false }, ([div]: HTMLElement[]) => {
                setTimeout(() => div.setAttribute('data-foo', 'foo'), 50)
              })

              cy.on('fail', (err) => {
                const { lastLog } = this

                expect(err.message).to.include(lastLog.get('error').message)
                expect(err.message).not.to.include('undefined')
                expect(lastLog.get('name')).to.eq('assert')
                expect(lastLog.get('state')).to.eq('failed')
                expect(lastLog.get('error')).to.be.an.instanceof(chai.AssertionError)

                done()
              })

              cy.get('div:first').invoke('getAttribute', 'data-foo').should('eq', 'bar')
            },
          })
        })

        it('can still fail on invoke', function (done) {
          cy.on('fail', (err) => {
            const { lastLog } = this

            expect(err.message).to.include(lastLog.get('error').message)
            expect(err.message).not.to.include('undefined')
            expect(lastLog.get('name')).to.eq('invoke')
            expect(lastLog.get('state')).to.eq('failed')

            done()
          })

          cy.get('div:first').invoke('foobarbaz')
        })

        it('does not log an additional log on failure', function (done) {
          byDriver({
            legacy: () => {
              this.remoteWindow.$.fn.foo = () => {
                return 'foo'
              }

              cy.on('fail', () => {
                assertLogLength(this.logs, 3)

                done()
              })

              cy.get('div:first').invoke('foo').should('eq', 'bar')
            },
            experimental: () => {
              cy.get('div:first', { log: false }).evaluate({ log: false }, ([div]: HTMLElement[]) => {
                div.setAttribute('data-foo', 'foo')
              })

              cy.on('fail', () => {
                assertLogLength(this.logs, 3)

                done()
              })

              cy.get('div:first').invoke('getAttribute', 'data-foo').should('eq', 'bar')
            },
          })
        })
      })

      describe('remote DOM subjects', () => {
        it('is invoked on the remote DOM subject', function () {
          byDriver({
            legacy: () => {
              this.remoteWindow.$.fn.foo = () => {
                return 'foo'
              }

              cy.get('div:first').invoke('foo').then((str) => {
                expect(str).to.eq('foo')
              })
            },
            experimental: () => {
              cy.get('div:first').invoke('matches', 'div').then((matches) => {
                expect(matches).to.be.true
              })
            },
          })
        })

        it('re-wraps the remote element if its returned', () => {
          byDriver({
            legacy: () => {
              const parent = cy.$$('div:first').parent()

              expect(parent).to.exist

              cy.get('div:first').invoke('parent').then(function ($parent) {
                expect($parent).to.be.instanceof(this.remoteWindow.$)
              })
            },
            experimental: () => {
              cy.get('div:first').invoke('closest', 'body').should('match', 'body')
            },
          })
        })
      })

      describe('function property', () => {
        beforeEach(function () {
          this.obj = {
            foo () {
              return 'foo'
            },
            bar (num1, num2) {
              return num1 + num2
            },
            err () {
              throw new Error('fn.err failed.')
            },
            baz: 10,
          }
        })

        it('changes subject to function invocation', function () {
          cy.noop(this.obj).invoke('foo').then((str) => {
            expect(str).to.eq('foo')
          })
        })

        it('works with numerical indexes', () => {
          let i = 0
          const fn = () => {
            i++

            return i === 5
          }

          cy.noop([_.noop, fn]).invoke(1).should('be.true')
        })

        it('works with 0 as a value if object has property 0', () => {
          let i = 0
          const fn = () => {
            if (i++ === 0) {
              return 'cy.noop is undocumented'
            }

            return 'and I don\'t understand what it is'
          }

          cy.wrap([fn, 'bar']).invoke(0).should('eq', 'cy.noop is undocumented')
          cy.wrap({ '0': fn }).invoke(0).should('eq', 'and I don\'t understand what it is')
        })

        it('forwards any additional arguments', function () {
          cy.noop(this.obj).invoke('bar', 1, 2).then((num) => {
            expect(num).to.eq(3)
          })

          const obj = {
            bar () {
              return undefined
            },
          }

          cy.noop(obj).invoke('bar').then((val) => {
            expect(val).to.be.undefined
          })
        })

        it('invokes reduced prop', () => {
          const obj = {
            foo: {
              bar: {
                baz () {
                  return 'baz'
                },
              },
            },
          }

          cy.wrap(obj).invoke('foo.bar.baz').should('eq', 'baz')
        })

        // https://github.com/cypress-io/cypress/issues/3871
        describe('dot-separated property paths on the remote window', () => {
          it('invokes a top-level function', () => {
            byDriver({
              legacy: () => {
                cy.window().then((win: Cypress.AUTWindow & Record<string, any>) => {
                  win.val = 40
                  win.get = function () {
                    return this.val
                  }

                  cy.window().invoke('get').should('eq', 40)
                })
              },
              experimental: () => {
                cy.evaluate(() => {
                  Object.assign(window, {
                    val: 40,
                    get () {
                      return this.val
                    },
                  })
                })

                cy.window().evaluate((win: Window & { get: () => number }) => win.get()).should('eq', 40)
              },
            })
          })

          it('invokes a function nested 1 level deep', () => {
            byDriver({
              legacy: () => {
                cy.window().then((win: Cypress.AUTWindow & Record<string, any>) => {
                  win.obj = {
                    val: 41,
                    get () {
                      return this.val
                    },
                  }

                  cy.window().invoke('obj.get').should('eq', 41)
                })
              },
              experimental: () => {
                cy.evaluate(() => {
                  Object.assign(window, {
                    obj: {
                      val: 41,
                      get () {
                        return this.val
                      },
                    },
                  })
                })

                cy.window().its('obj').evaluate((obj: { get: () => number }) => obj.get()).should('eq', 41)
              },
            })
          })

          it('invokes a function nested 2 levels deep', () => {
            byDriver({
              legacy: () => {
                cy.window().then((win: Cypress.AUTWindow & Record<string, any>) => {
                  win.obj = {
                    innerObj: {
                      val: 42,
                      get () {
                        return this.val
                      },
                    },
                  }

                  cy.window().invoke('obj.innerObj.get').should('eq', 42)
                })
              },
              experimental: () => {
                cy.evaluate(() => {
                  Object.assign(window, {
                    obj: {
                      innerObj: {
                        val: 42,
                        get () {
                          return this.val
                        },
                      },
                    },
                  })
                })

                cy.window().its('obj.innerObj').evaluate((innerObj: { get: () => number }) => innerObj.get()).should('eq', 42)
              },
            })
          })

          it('invokes a function nested 3 levels deep', () => {
            byDriver({
              legacy: () => {
                cy.window().then((win: Cypress.AUTWindow & Record<string, any>) => {
                  win.obj = {
                    innerObj: {
                      innerInnerObj: {
                        val: 43,
                        get () {
                          return this.val
                        },
                      },
                    },
                  }

                  cy.window().invoke('obj.innerObj.innerInnerObj.get').should('eq', 43)
                })
              },
              experimental: () => {
                cy.evaluate(() => {
                  Object.assign(window, {
                    obj: {
                      innerObj: {
                        innerInnerObj: {
                          val: 43,
                          get () {
                            return this.val
                          },
                        },
                      },
                    },
                  })
                })

                cy.window().its('obj.innerObj.innerInnerObj').evaluate((innerInnerObj: { get: () => number }) => innerInnerObj.get()).should('eq', 43)
              },
            })
          })
        })

        it('handles properties on the prototype', () => {
          const num = new Number(10)

          cy.noop(num).invoke('valueOf').then((num) => {
            expect(num).to.eq(10)
          })
        })

        it('retries until function exists on the subject', () => {
          const obj: Record<string, any> = {}

          cy.on('command:retry', _.after(3, () => {
            obj.foo = () => {
              return 'bar'
            }
          }))

          cy.wrap(obj).invoke('foo').then((val) => {
            expect(val).to.eq('bar')
          })
        })

        it('retries until property is a function', () => {
          const obj: Record<string, any> = {
            foo: '',
          }

          cy.on('command:retry', _.after(3, () => {
            obj.foo = () => {
              return 'bar'
            }
          }))

          cy.wrap(obj).invoke('foo').then((val) => {
            expect(val).to.eq('bar')
          })
        })

        it('retries until property is a function when initially undefined', () => {
          const obj: Record<string, any> = {
            foo: undefined,
          }

          cy.on('command:retry', _.after(3, () => {
            obj.foo = () => {
              return 'bar'
            }
          }))

          cy.wrap(obj).invoke('foo').then((val) => {
            expect(val).to.eq('bar')
          })
        })

        it('retries until value matches assertions', () => {
          const obj = {
            foo () {
              return 'foo'
            },
          }

          cy.on('command:retry', _.after(3, () => {
            obj.foo = () => {
              return 'bar'
            }
          }))

          cy.wrap(obj).invoke('foo').should('eq', 'bar')
        });

        [null, undefined].forEach((val) => {
          it(`changes subject to '${val}' without throwing default assertion existence`, () => {
            const obj = {
              foo () {
                return val
              },
            }

            cy.wrap(obj).invoke('foo').then((val2) => {
              expect(val2).to.eq(val)
            })
          })
        })

        describe('errors', {
          defaultCommandTimeout: 100,
        }, () => {
          it('bubbles up automatically', function (done) {
            cy.on('fail', (err) => {
              expect(err.message).to.include('fn.err failed.')

              done()
            })

            cy.noop(this.obj).invoke('err')
          })

          it('throws when prop is not a function', (done) => {
            const obj = {
              foo: /re/,
            }

            cy.on('fail', (err) => {
              expect(err.message).to.include('Timed out retrying after 100ms: `cy.invoke()` errored because the property: `foo` returned a `regexp` value instead of a function. `cy.invoke()` can only be used on properties that return callable functions.')
              expect(err.message).to.include('`cy.invoke()` waited for the specified property `foo` to return a function, but it never did.')
              expect(err.message).to.include('If you want to assert on the property\'s value, then switch to use `cy.its()` and add an assertion such as:')
              expect(err.message).to.include('`cy.wrap({ foo: \'bar\' }).its(\'foo\').should(\'eq\', \'bar\')`')
              expect(err.docsUrl).to.eq('https://on.cypress.io/invoke')

              done()
            })

            cy.wrap(obj).invoke('foo')
          })

          it('throws when reduced prop is not a function', (done) => {
            const obj = {
              foo: {
                bar: 'bar',
              },
            }

            cy.on('fail', (err) => {
              expect(err.message).to.include('Timed out retrying after 100ms: `cy.invoke()` errored because the property: `foo.bar` returned a `string` value instead of a function. `cy.invoke()` can only be used on properties that return callable functions.')
              expect(err.message).to.include('`cy.invoke()` waited for the specified property `foo.bar` to return a function, but it never did.')
              expect(err.message).to.include('If you want to assert on the property\'s value, then switch to use `cy.its()` and add an assertion such as:')
              expect(err.message).to.include('`cy.wrap({ foo: \'bar\' }).its(\'foo\').should(\'eq\', \'bar\')`')
              expect(err.docsUrl).to.eq('https://on.cypress.io/invoke')

              done()
            })

            cy.wrap(obj).invoke('foo.bar')
          })
        })
      })

      describe('accepts an options argument', () => {
        it('changes subject to function invocation', () => {
          cy.noop({ foo () {
            return 'foo'
          } }).invoke({ log: false }, 'foo').then((str) => {
            expect(str).to.eq('foo')
          })
        })

        it('forwards any additional arguments', () => {
          cy.noop({ bar (num1, num2) {
            return num1 + num2
          } }).invoke({ log: false }, 'bar', 1, 2).then((num) => {
            expect(num).to.eq(3)
          })

          cy.noop({ bar () {
            return undefined
          } }).invoke({ log: false }, 'bar').then((val) => {
            expect(val).to.be.undefined
          })
        })

        it('works with numerical indexes', () => {
          let i = 0
          const fn = () => {
            i++

            return i === 5
          }

          cy.noop([_.noop, fn]).invoke({}, 1).should('be.true')
        })

        describe('errors', {
          defaultCommandTimeout: 100,
        }, () => {
          beforeEach(function () {
            cy.on('log:added', (attrs, log) => {
              this.lastLog = log
            })

            return null
          })

          it('throws when function name is missing', function (done) {
            cy.on('fail', (err) => {
              const { lastLog } = this

              expect(err.message).to.include('`cy.invoke()` expects the functionName argument to have a value')
              expect(lastLog.get('error').message).to.include(err.message)

              done()
            })

            cy.wrap({ foo () {
              return 'foo'
            } })
            // @ts-expect-error Testing invalid inputs
            .invoke({})
          })

          it('throws when function name is not of type string but of type boolean', function (done) {
            cy.on('fail', (err) => {
              const { lastLog } = this

              expect(err.message).to.include('`cy.invoke()` only accepts a string or a number as the functionName argument.')
              expect(lastLog.get('error').message).to.include(err.message)

              done()
            })

            cy.wrap({ foo () {
              return 'foo'
            } })
            // @ts-expect-error Testing invalid inputs
            .invoke({}, true)
          })

          it('throws when function name is not of type string but of type function', function (done) {
            cy.on('fail', (err) => {
              const { lastLog } = this

              expect(err.message).to.include('`cy.invoke()` only accepts a string or a number as the functionName argument.')
              expect(lastLog.get('error').message).to.include(err.message)

              done()
            })

            cy.wrap({ foo () {
              return 'foo'
            } })
            // @ts-expect-error Testing invalid inputs
            .invoke(() => {})
          })

          it('throws when we can\'t determine both a valid options and path', function (done) {
            cy.on('fail', (err) => {
              const { lastLog } = this

              expect(err.message).to.include('`cy.invoke()` only accepts an object as the options argument.')
              expect(lastLog.get('error').message).to.include(err.message)

              done()
            })

            cy.wrap({ foo () {
              return 'foo'
            } })
            // @ts-expect-error Testing invalid inputs
            .invoke(true, 'show')
          })
        })

        describe('.log', () => {
          beforeEach(function () {
            this.obj = {
              foo: 'foo bar baz',
              num: 123,
              bar () {
                return 'bar'
              },
              attr (key, value) {
                const obj = {}

                obj[key] = value

                return obj
              },
              sum (a, b) {
                return a + b
              },
            }

            cy.on('log:added', (attrs, log) => {
              this.lastLog = log
            })
          })

          it('logs obj as a function', function () {
            cy.noop(this.obj).invoke({ log: true }, 'bar').then(function () {
              const obj = {
                name: 'invoke',
                message: '.bar()',
              }

              const { lastLog } = this

              _.each(obj, (value, key) => {
                expect(lastLog.get(key)).to.deep.eq(value)
              })
            })
          })

          it('logs obj with arguments', function () {
            cy.noop(this.obj).invoke({ log: true }, 'attr', 'numbers', [1, 2, 3]).then(function () {
              expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'invoke',
                type: 'command',
                props: {
                  Function: '.attr(numbers, [1, 2, 3])',
                  'With Arguments': ['numbers', [1, 2, 3]],
                  Subject: this.obj,
                  Yielded: { numbers: [1, 2, 3] },
                },
              })
            })
          })

          it('can turn off logging when protocol is disabled', function () {
            cy.state('isProtocolEnabled', false)
            cy.on('_log:added', (attrs, log) => {
              this.hiddenLog = log
            })

            cy.noop(this.obj).invoke({ log: false }, 'sum', 1, 2).then(function () {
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

            cy.noop(this.obj).invoke({ log: false }, 'sum', 1, 2).then(function () {
              const { lastLog, hiddenLog } = this

              expect(lastLog).to.be.undefined

              expect(hiddenLog.get('name'), 'log name').to.eq('invoke')
              expect(hiddenLog.get('hidden'), 'log hidden').to.be.true
              expect(hiddenLog.get('snapshots').length, 'log snapshot length').to.eq(1)
            })
          })
        })
      })

      describe('.log', () => {
        beforeEach(function () {
          this.obj = {
            foo: 'foo bar baz',
            num: 123,
            bar () {
              return 'bar'
            },
            attr (key, value) {
              const obj = {}

              obj[key] = value

              return obj
            },
            sum (...args) {
              return _.reduce(args, (memo, num) => {
                return memo + num
              }, 0)
            },
            math: {
              sum: (...args) => {
                return this.obj.sum(...args)
              },
            },
          }

          cy.on('log:added', (attrs, log) => {
            this.lastLog = log
          })
        })

        it('logs $el if subject is element', () => {
          byDriver({
            legacy: () => {
              cy.get('div:first').invoke('hide').then(function ($el) {
                const { lastLog } = this

                expect(lastLog.get('$el').get(0)).to.eq($el.get(0))
              })
            },
            experimental: () => {
              cy.get('div:first').invoke('closest', 'div').then(function ($el) {
                const { lastLog } = this

                expect(_.isEqual(lastLog.remoteSubject, $el)).to.be.true
              })
            },
          })
        })

        it('does not log $el if subject isnt element', function () {
          cy.noop(this.obj).invoke('bar').then(function () {
            const { lastLog } = this

            expect(lastLog.get('$el')).not.to.exist
          })
        })

        it('logs obj as a function', function () {
          cy.noop(this.obj).invoke('bar').then(function () {
            const obj = {
              name: 'invoke',
              message: '.bar()',
            }

            const { lastLog } = this

            _.each(obj, (value, key) => {
              expect(lastLog.get(key)).to.deep.eq(value)
            })
          })
        })

        it('logs obj with arguments', function () {
          cy.noop(this.obj).invoke('attr', 'numbers', [1, 2, 3]).then(function () {
            expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
              name: 'invoke',
              type: 'command',
              props: {
                Function: '.attr(numbers, [1, 2, 3])',
                'With Arguments': ['numbers', [1, 2, 3]],
                Subject: this.obj,
                Yielded: { numbers: [1, 2, 3] },
              },
            })
          })
        })

        it('#consoleProps as a function property without args', function () {
          cy.noop(this.obj).invoke('bar').then(function () {
            expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
              name: 'invoke',
              type: 'command',
              props: {
                Function: '.bar()',
                Subject: this.obj,
                'With Arguments': [],
                Yielded: 'bar',
              },
            })
          })
        })

        it('#consoleProps as a deep function property with args', function () {
          cy.noop(this.obj).invoke('math.sum', 1, 2, 3).then(function () {
            expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
              name: 'invoke',
              type: 'command',
              props: {
                Function: '.math.sum(1, 2, 3)',
                'With Arguments': [1, 2, 3],
                Subject: this.obj,
                Yielded: 6,
              },
            })
          })
        })

        it('#consoleProps as a function on DOM element', () => {
          byDriver({
            legacy: () => {
              cy.get('div:first').invoke('hide').then(function ($btn) {
                const consoleProps = this.lastLog.invoke('consoleProps')

                expect(consoleProps).to.deep.eq({
                  name: 'invoke',
                  type: 'command',
                  props: {
                    Function: '.hide()',
                    Subject: $btn,
                    'With Arguments': [],
                    Yielded: $btn,
                  },
                })
              })
            },
            experimental: () => {
              cy.get('div:first').invoke('closest', 'div').then(function () {
                const consoleProps = this.lastLog.invoke('consoleProps')

                expect(consoleProps).to.deep.eq({
                  name: 'invoke',
                  type: 'command',
                  props: {
                    Function: '.closest(div)',
                    Subject: '<div>',
                    'With Arguments': ['div'],
                    Yielded: '<div>',
                  },
                })
              })
            },
          })
        })
      })

      describe('errors', {
        defaultCommandTimeout: 100,
      }, () => {
        beforeEach(function () {
          this.logs = []

          cy.on('log:added', (attrs, log) => {
            this.lastLog = log
            this.logs?.push(log)
          })

          return null
        })

        it('throws when property does not exist on the subject', function (done) {
          cy.on('fail', (err) => {
            const { lastLog } = this

            expect(err.message).to.include('Timed out retrying after 100ms: `cy.invoke()` errored because the property: `foo` does not exist on your subject.')
            expect(err.message).to.include('`cy.invoke()` waited for the specified property `foo` to exist, but it never did.')
            expect(err.message).to.include('If you do not expect the property `foo` to exist, then add an assertion such as:')
            expect(err.message).to.include('`cy.wrap({ foo: \'bar\' }).its(\'quux\').should(\'not.exist\')`')
            expect(lastLog.get('error').message).to.include(err.message)
            expect(err.docsUrl).to.eq('https://on.cypress.io/invoke')

            done()
          })

          cy.wrap({}).invoke('foo')
        })

        it('throws without a subject', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('cy.invoke("queue")')
            expect(err.message).to.include('failed because it is not chained off a command that yields a subject.')

            done()
          })

          cy.invoke('queue')
        })

        it('logs once when not dom subject', function (done) {
          cy.on('fail', (err) => {
            const { lastLog } = this

            assertLogLength(this.logs, 1)
            expect(lastLog.get('error')).to.eq(err)

            done()
          })

          // @ts-expect-error Testing invalid inputs
          cy.invoke({})
        })

        it('throws when failing assertions', function (done) {
          const obj = {
            foo () {
              return 'foo'
            },
          }

          cy.on('fail', (err) => {
            const { lastLog } = this

            expect(err.message).to.eq('Timed out retrying after 100ms: expected \'foo\' to equal \'bar\'')

            expect(lastLog.get('error').message).to.eq('Timed out retrying after 100ms: expected \'foo\' to equal \'bar\'')

            done()
          })

          cy.wrap(obj).invoke('foo').should('eq', 'bar')
        })

        it('throws when initial subject is undefined', function (done) {
          cy.on('fail', (err) => {
            const { lastLog } = this

            expect(err.message).to.include('Timed out retrying after 100ms: `cy.invoke()` errored because your subject is: `undefined`. You cannot invoke any functions such as `foo` on a `undefined` value.')
            expect(err.message).to.include('If you expect your subject to be `undefined`, then add an assertion such as:')
            expect(err.message).to.include('`cy.wrap(undefined).should(\'be.undefined\')`')
            expect(err.docsUrl).to.eq('https://on.cypress.io/invoke')
            expect(lastLog.get('error').message).to.include(err.message)

            done()
          })

          cy.wrap(undefined).invoke('foo')
        })

        it('throws when property value is undefined', function (done) {
          cy.on('fail', (err) => {
            const { lastLog } = this

            expect(err.message).to.include('Timed out retrying after 100ms: `cy.invoke()` errored because the property: `foo` is not a function, and instead returned a `undefined` value.')
            expect(err.message).to.include('`cy.invoke()` waited for the specified property `foo` to become a callable function, but it never did.')
            expect(err.message).to.include('If you expect the property `foo` to be `undefined`, then switch to use `cy.its()` and add an assertion such as:')
            expect(err.message).to.include('`cy.wrap({ foo: undefined }).its(\'foo\').should(\'be.undefined\')`')
            expect(lastLog.get('error').message).to.include(err.message)
            expect(err.docsUrl).to.eq('https://on.cypress.io/invoke')

            done()
          })

          cy.wrap({ foo: undefined }).invoke('foo')
        })

        it('throws when nested property value is undefined', function (done) {
          cy.on('fail', (err) => {
            const { lastLog } = this

            expect(err.message).to.include('Timed out retrying after 100ms: `cy.invoke()` errored because the property: `foo.bar.baz.fizz` does not exist on your subject.')
            expect(lastLog.get('error').message).to.include(err.message)
            expect(err.docsUrl).to.eq('https://on.cypress.io/invoke')

            done()
          })

          const obj = {
            foo: {
              bar: {},
            },
          }

          cy.wrap(obj).invoke('foo.bar.baz.fizz')
        })
      })
    })

    context('#its', () => {
      beforeEach(function () {
        this.remoteWindow = cy.state('window')
      })

      it('returns function properties', () => {
        const fn = () => 'bar'

        cy.wrap({ foo: fn }).its('foo').should('eq', fn)
      })

      it('works with numerical indexes', () => {
        cy.wrap(['foo', 'bar']).its(1).should('eq', 'bar')
      })

      it('works with 0 as a value if object has property 0', () => {
        cy.wrap(['foo', 'bar']).its(0).should('eq', 'foo')
        cy.wrap({ '0': 'whoa' }).its(0).should('eq', 'whoa')

        // eslint-disable-next-line no-sparse-arrays
        cy.wrap([/* empty */, 'spooky']).its(0).should('not.exist')
      })

      it('reduces into dot separated values', () => {
        const obj = {
          foo: {
            bar: {
              baz: 'baz',
            },
          },
        }

        cy.wrap(obj).its('foo.bar.baz').should('eq', 'baz')
      })

      it('does not invoke a function and uses as a property', () => {
        const fn = () => {
          return 'fn'
        }

        fn.bar = 'bar'

        cy.wrap(fn).its('bar').should('eq', 'bar')
      })

      it('does not invoke a function with multiple its', () => {
        const fn = () => {
          return 'fn'
        }

        fn.bar = Object.assign(() => {
          return 'bar'
        }, { baz: 'baz' })

        cy.wrap(fn).its('bar').its('baz').should('eq', 'baz')
      })

      it('does not invoke a function and uses as a reduced property', () => {
        const fn = () => {
          return 'fn'
        }

        fn.bar = Object.assign(() => {
          return 'bar'
        }, { baz: 'baz' })

        const obj = {
          foo: fn,
        }

        cy.wrap(obj).its('foo.bar.baz').should('eq', 'baz')
      })

      it('does not invoke a function and can assert it throws', () => {
        const err = new Error('nope cant access me')

        const obj = {
          foo () {
            throw err
          },
        }

        cy.wrap(obj).its('foo').should('throw', 'nope cant access me')
      })

      it('returns property', () => {
        cy.noop({ baz: 'baz' }).its('baz').then((num) => {
          expect(num).to.eq('baz')
        })
      })

      it('returns property on remote subject', function () {
        byDriver({
          legacy: () => {
            this.remoteWindow.$.fn.baz = 123

            cy.get('div:first').its('baz').then((num) => {
              expect(num).to.eq(123)
            })
          },
          experimental: () => {
            cy.get('div:first').its('textContent').then((text) => {
              expect(text).to.eq('div')
            })
          },
        })
      })

      it('handles string subjects', () => {
        const str = 'foobarbaz'

        cy.noop(str).its('length').then((num) => {
          expect(num).to.eq(str.length)
        })
      })

      it('handles number subjects', () => {
        const num = 12345

        const { toFixed } = (top as Window & typeof globalThis).Number.prototype

        cy.wrap(num).its('toFixed').should('eq', toFixed)
      })

      it('retries by default until property exists without an assertion', () => {
        const obj: Record<string, any> = {}

        cy.on('command:retry', _.after(3, () => {
          return obj.foo = 'bar'
        }))

        cy.wrap(obj).its('foo').then((val) => {
          expect(val).to.eq('bar')
        })
      })

      it('retries until property is not undefined without an assertion', () => {
        const obj: Record<string, any> = {
          foo: undefined,
        }

        cy.on('command:retry', _.after(3, () => {
          return obj.foo = 'bar'
        }))

        cy.wrap(obj).its('foo').then((val) => {
          expect(val).to.eq('bar')
        })
      })

      it('retries until property is not null without an assertion', () => {
        const obj: Record<string, any> = {
          foo: null,
        }

        cy.on('command:retry', _.after(3, () => {
          return obj.foo = 'bar'
        }))

        cy.wrap(obj).its('foo').then((val) => {
          expect(val).to.eq('bar')
        })
      })

      it('retries when yielded undefined value and using assertion', () => {
        const obj = { foo: '' }

        cy.stub(obj, 'foo').get(
          cy.stub()
          .onCall(0).returns(undefined)
          .onCall(1).returns(undefined)
          .onCall(2).returns(undefined)
          .onCall(3).returns(true),
        )

        cy.wrap(obj).its('foo').should('eq', true)
      })

      it('retries until property does NOT exist with an assertion', () => {
        const obj: Record<string, any> = {
          foo: '',
        }

        cy.on('command:retry', _.after(3, () => {
          return delete obj.foo
        }))

        cy.wrap(obj).its('foo').should('not.exist').then((val) => {
          expect(val).to.be.undefined
        })
      })

      it('passes when property does not exist on the subject with assertions', () => {
        cy.wrap({}).its('foo').should('not.exist')
        cy.wrap({}).its('foo').should('be.undefined')
        cy.wrap({}).its('foo').should('not.be.ok')
        cy.wrap({}).its('foo').should('eq', undefined)
        cy.wrap({}).its('foo').should('not.eq', 'bar')
      })

      it('passes when nested property does not exist on the subject with assertions', () => {
        const obj = {
          foo: {},
        }

        cy.wrap(obj).its('foo').should('not.have.property', 'bar')
        cy.wrap(obj).its('foo.bar').should('not.exist')
        cy.wrap(obj).its('foo.bar.baz').should('not.exist')
      })

      it('passes when property value is null with assertions', () => {
        const obj = {
          foo: null,
        }

        cy.wrap(obj).its('foo').should('be.null')
        cy.wrap(obj).its('foo').should('eq', null)
      })

      it('passes when property value is undefined with assertions', () => {
        const obj = {
          foo: undefined,
        }

        cy.wrap(obj).its('foo').should('be.undefined')
        cy.wrap(obj).its('foo').should('eq', undefined)
      })

      describe('.log', () => {
        beforeEach(function () {
          this.obj = {
            foo: 'foo bar baz',
            num: 123,
            bar () {
              return 'bar'
            },
            attr (key, value) {
              const obj = {}

              obj[key] = value

              return obj
            },
            sum (...args) {
              return _.reduce(args, (memo, num) => {
                return memo + num
              }, 0)
            },
            baz () {},
          }

          this.obj.baz.quux = () => {
            return 'quux'
          }

          this.obj.baz.lorem = 'ipsum'

          cy.on('log:added', (attrs, log) => {
            this.lastLog = log
          })
        })

        // eslint-disable-next-line mocha/handle-done-callback -- the listener calls done once the event it waits for arrives
        it('logs immediately before resolving', (done) => {
          cy.on('log:added', (attrs, log) => {
            if (log.get('name') === 'its') {
              expect(log.get('state')).to.eq('pending')
              expect(log.get('message')).to.eq('.foo')

              done()
            }
          })

          cy.noop({ foo: 'foo' }).its('foo')
        })

        it('snapshots after invoking', () => {
          cy.noop({ foo: 'foo' }).its('foo').then(function () {
            const { lastLog } = this

            expect(lastLog.get('snapshots').length).to.eq(1)
            expect(lastLog.get('snapshots')[0]).to.be.an('object')
          })
        })

        it('ends', () => {
          cy.noop({ foo: 'foo' }).its('foo').then(function () {
            const { lastLog } = this

            expect(lastLog.get('state')).to.eq('passed')
            expect(lastLog.get('ended')).to.be.true
          })
        })

        it('logs obj as a property', function () {
          cy.noop(this.obj).its('foo').then(function () {
            const obj = {
              name: 'its',
              message: '.foo',
            }

            const { lastLog } = this

            _.each(obj, (value, key) => {
              expect(lastLog.get(key)).to.deep.eq(value)
            })
          })
        })

        it('#consoleProps as a regular property', function () {
          cy.noop(this.obj).its('num').then(function () {
            expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
              name: 'its',
              type: 'command',
              props: {
                Property: '.num',
                Subject: this.obj,
                Yielded: 123,
              },
            })
          })
        })

        it('can turn off logging when protocol is disabled', function () {
          cy.state('isProtocolEnabled', false)
          cy.on('_log:added', (attrs, log) => {
            this.hiddenLog = log
          })

          cy.noop(this.obj).its('num', { log: false }).then(function () {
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

          cy.noop(this.obj).its('num', { log: false }).then(function () {
            const { lastLog, hiddenLog } = this

            expect(lastLog).to.be.undefined

            expect(hiddenLog.get('name'), 'log name').to.eq('its')
            expect(hiddenLog.get('hidden'), 'log hidden').to.be.true
            expect(hiddenLog.get('snapshots').length, 'log snapshot length').to.eq(1)
          })
        })
      })

      describe('errors', {
        defaultCommandTimeout: 100,
      }, () => {
        beforeEach(function () {
          this.logs = []
          const collectLogs = (attrs, log) => {
            if (attrs.name === 'its') {
              this.itsLog = log
            }

            this.lastLog = log

            this.logs?.push(log)
          }

          cy.on('log:added', collectLogs)

          cy.on('fail', () => {
            cy.off('log:added', collectLogs)
          })

          return null
        })

        it('throws without a subject', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('cy.its("wat")')
            expect(err.message).to.include('failed because it is not chained off a command that yields a subject.')

            done()
          })

          cy.its('wat')
        })

        it('throws when property does not exist', function (done) {
          cy.on('fail', (err) => {
            const { itsLog } = this

            expect(err.message).to.include('Timed out retrying after 100ms: `cy.its()` errored because the property: `foo` does not exist on your subject.')
            expect(err.message).to.include('`cy.its()` waited for the specified property `foo` to exist, but it never did.')
            expect(err.message).to.include('If you do not expect the property `foo` to exist, then add an assertion such as:')
            expect(err.message).to.include('`cy.wrap({ foo: \'bar\' }).its(\'quux\').should(\'not.exist\')`')
            expect(err.docsUrl).to.eq('https://on.cypress.io/its')
            expect(itsLog.get('error').message).to.include(err.message)

            done()
          })

          cy.wrap({}).its('foo')
        })

        it('throws when property is undefined', function (done) {
          cy.on('fail', (err) => {
            const { itsLog } = this

            expect(err.message).to.include('Timed out retrying after 100ms: `cy.its()` errored because the property: `foo` returned a `undefined` value.')
            expect(err.message).to.include('`cy.its()` waited for the specified property `foo` to become accessible, but it never did.')
            expect(err.message).to.include('If you expect the property `foo` to be `undefined`, then add an assertion such as:')
            expect(err.message).to.include('`cy.wrap({ foo: undefined }).its(\'foo\').should(\'be.undefined\')`')
            expect(err.docsUrl).to.eq('https://on.cypress.io/its')
            expect(itsLog.get('error').message).to.include(err.message)

            done()
          })

          cy.wrap({ foo: undefined }).its('foo')
        })

        it('throws when property is null', function (done) {
          cy.on('fail', (err) => {
            const { itsLog } = this

            expect(err.message).to.include('Timed out retrying after 100ms: `cy.its()` errored because the property: `foo` returned a `null` value.')
            expect(err.message).to.include('`cy.its()` waited for the specified property `foo` to become accessible, but it never did.')
            expect(err.message).to.include('If you expect the property `foo` to be `null`, then add an assertion such as:')
            expect(err.message).to.include('`cy.wrap({ foo: null }).its(\'foo\').should(\'be.null\')`')
            expect(err.docsUrl).to.eq('https://on.cypress.io/its')
            expect(itsLog.get('error').message).to.include(err.message)

            done()
          })

          cy.wrap({ foo: null }).its('foo')
        })

        it('throws the traversalErr as precedence when property does not exist even if the additional assertions fail', function (done) {
          cy.once('fail', (err) => {
            const { itsLog } = this

            expect(err.message).to.include('Timed out retrying after 100ms: `cy.its()` errored because the property: `b` does not exist on your subject.')
            expect(err.message).to.include('`cy.its()` waited for the specified property `b` to exist, but it never did.')
            expect(err.message).to.include('If you do not expect the property `b` to exist, then add an assertion such as:')
            expect(err.message).to.include('`cy.wrap({ foo: \'bar\' }).its(\'quux\').should(\'not.exist\')`')
            expect(err.docsUrl).to.eq('https://on.cypress.io/its')

            expect(itsLog.get('state')).to.eq('failed')
            expect(itsLog.get('error').message).to.include(err.message)

            done()
          })

          cy.wrap({ a: 'a' }).its('b').should('be.true')
        })

        it('throws the traversalErr as precedence when property value is undefined even if the additional assertions fail', function (done) {
          cy.once('fail', (err) => {
            const { itsLog } = this

            expect(err.message).to.include('Timed out retrying after 100ms: `cy.its()` errored because the property: `a` returned a `undefined` value.')
            expect(err.message).to.include('`cy.its()` waited for the specified property `a` to become accessible, but it never did.')
            expect(err.message).to.include('If you expect the property `a` to be `undefined`, then add an assertion such as:')
            expect(err.message).to.include('`cy.wrap({ foo: undefined }).its(\'foo\').should(\'be.undefined\')`')
            expect(err.docsUrl).to.eq('https://on.cypress.io/its')

            expect(itsLog.get('state')).to.eq('failed')
            expect(itsLog.get('error').message).to.include(err.message)

            done()
          })

          cy.wrap({ a: undefined }).its('a').should('be.true')
        })

        it('does not display parenthesis on command', function (done) {
          const obj: Record<string, any> = {
            foo: {
              bar () {},
            },
          }

          obj.foo.bar.baz = () => 'baz'

          cy.once('fail', (err) => {
            const { itsLog, lastLog } = this

            expect(itsLog.invoke('consoleProps').props.Property).to.eq('.foo.bar.baz')

            expect(itsLog.get('state')).to.eq('passed')
            expect(itsLog.get('error')).to.be.undefined

            expect(lastLog.get('name')).to.eq('assert')
            expect(lastLog.get('state')).to.eq('failed')
            expect(lastLog.get('message')).to.contain('expected **[Function]** to equal **baz**')
            expect(lastLog.get('error').message).to.include(err.message)

            done()
          })

          cy.wrap(obj).its('foo.bar.baz').should('eq', 'baz')
        })

        it('can handle getter that throws', (done) => {
          const spy = cy.spy((err) => {
            expect(err.message).to.eq('Timed out retrying after 100ms: some getter error')

            done()
          }).as('onFail')

          cy.on('fail', spy)

          const obj = {}

          Object.defineProperty(obj, 'foo', {
            get () {
              throw new Error('some getter error')
            },
          })

          cy.wrap(obj).its('foo')
        })

        it('throws when reduced property does not exist on the subject', function (done) {
          cy.on('fail', (err) => {
            const { itsLog } = this

            expect(err.message).to.include('Timed out retrying after 100ms: `cy.its()` errored because the property: `foo.bar.baz.fizz` does not exist on your subject.')
            expect(err.docsUrl).to.eq('https://on.cypress.io/its')
            expect(itsLog.get('error').message).to.include(err.message)

            done()
          })

          const obj = {
            foo: {
              bar: {},
            },
          }

          cy.wrap(obj).its('foo.bar.baz.fizz')
        });

        [null/* , undefined */].forEach((val) => {
          it(`throws on traversed '${val}' subject`, (done) => {
            cy.on('fail', (err) => {
              expect(err.message).to.include(`Timed out retrying after 100ms: \`cy.its()\` errored because the property: \`a.b\` returned a \`${val}\` value.`)
              expect(err.message).to.include('`cy.its()` waited for the specified property `a.b` to become accessible, but it never did.')
              expect(err.message).to.include(`If you expect the property \`a.b\` to be \`${val}\`, then add an assertion such as:`)
              expect(err.message).to.include(`\`cy.wrap({ foo: ${val} }).its('foo').should('be.null')\``)
              expect(err.docsUrl).to.eq('https://on.cypress.io/its')

              done()
            })

            cy.wrap({ a: { b: val } }).its('a.b')
          })

          it(`throws on initial '${val}' subject`, (done) => {
            cy.on('fail', (err) => {
              expect(err.message).to.include(`Timed out retrying after 100ms: \`cy.its()\` errored because your subject is: \`${val}\`. You cannot access any properties such as \`foo\` on a \`${val}\` value.`)
              expect(err.message).to.include(`If you expect your subject to be \`${val}\`, then add an assertion such as:`)
              expect(err.message).to.include(`\`cy.wrap(${val}).should('be.${val}')\``)
              expect(err.docsUrl).to.eq('https://on.cypress.io/its')

              done()
            })

            cy.wrap(val).its('foo')
          })
        })

        it('throws does not accept additional arguments', function (done) {
          cy.on('fail', (err) => {
            const { itsLog } = this

            expect(err.message).to.include('`cy.its()` does not accept additional arguments.')
            expect(err.docsUrl).to.eq('https://on.cypress.io/its')
            expect(itsLog.get('error').message).to.include(err.message)

            done()
          })

          const fn = () => {
            return 'fn'
          }

          fn.bar = Object.assign(() => {
            return 'bar'
          }, { baz: 'baz' })

          // @ts-expect-error Testing invalid inputs
          cy.wrap(fn).its('bar', { log: false }, 'baz').should('eq', 'baz')
        })

        it('throws when options argument is not an object', function (done) {
          cy.on('fail', (err) => {
            const { itsLog } = this

            expect(err.message).to.include('`cy.its()` only accepts an object as the options argument.')
            expect(itsLog.get('error').message).to.include(err.message)

            done()
          })

          // @ts-expect-error Testing invalid inputs
          cy.wrap({ foo: 'string' }).its('foo', 'bar')
        })

        it('throws when property name is missing', function (done) {
          cy.on('fail', (err) => {
            const { itsLog } = this

            expect(err.message).to.include('`cy.its()` expects the propertyName argument to have a value')
            expect(itsLog.get('error').message).to.include(err.message)

            done()
          })

          // @ts-expect-error Testing invalid inputs
          cy.wrap({ foo: 'foo' }).its()
        })

        it('throws when property name is not of type string', function (done) {
          cy.on('fail', (err) => {
            const { itsLog } = this

            expect(err.message).to.include('`cy.its()` only accepts a string or a number as the propertyName argument.')
            expect(itsLog.get('error').message).to.include(err.message)

            done()
          })

          // @ts-expect-error Testing invalid inputs
          cy.wrap({ foo: 'foo' }).its(true)
        })

        it('resets traversalErr and throws the right assertion', function (done) {
          cy.timeout(200)

          const obj: Record<string, any> = {}

          cy.on('fail', (err) => {
            const { itsLog, lastLog } = this

            expect(err.message).to.include('Timed out retrying after 200ms: expected \'bar\' to equal \'baz\'')

            expect(itsLog.get('state')).to.eq('passed')
            expect(itsLog.get('error')).to.be.undefined

            expect(lastLog.get('name')).to.eq('assert')
            expect(lastLog.get('state')).to.eq('failed')
            expect(lastLog.get('message')).to.contain('to equal')
            expect(lastLog.get('error').message).to.include(err.message)

            done()
          })

          cy.on('command:retry', _.after(3, () => {
            obj.foo = {
              bar: 'bar',
            }
          }))

          cy.noop(obj).its('foo.bar').should('eq', 'baz')
        })

        it('consoleProps subject', function (done) {
          cy.on('fail', (err) => {
            expect(this.itsLog.invoke('consoleProps')).to.deep.eq({
              name: 'its',
              type: 'command',
              error: this.itsLog.get('error').stack,
              props: {
                Property: '.fizz.buzz',
                Subject: { foo: 'bar' },
                Yielded: undefined,
              },
            })

            done()
          })

          cy.noop({ foo: 'bar' }).its('fizz.buzz')
        })
      })
    })
  })

  describe('without jquery', () => {
    beforeEach(() => {
      cy.visit('/fixtures/dom.html')
    })

    context('#each', () => {
      it('invokes callback function with runnable.ctx', function () {
        // eslint-disable-next-line @typescript-eslint/no-this-alias -- compared against the callback's own `this`
        const ctx = this

        cy.wrap([1]).each(function () {
          expect(ctx === this).to.be.true
        })
      })

      it('can each a single element', () => {
        let count = 0

        cy.get('#dom').each(() => {
          return count += 1
        }).then(() => {
          expect(count).to.eq(1)
        })
      })

      it('passes the existing subject downstream without side effects', () => {
        byDriver({
          legacy: () => {
            let count = 0

            const $lis = cy.$$('#list li')

            expect($lis).to.have.length(3)

            cy.get('#list li').each(($li, i, arr) => {
              expect(i).to.eq(count)
              count += 1
              expect(arr.length).to.eq(3)

              cy.wrap($li).should('have.class', 'item')
            }).then(($lis) => {
              expect(count).to.eq(3)
              expect($lis).to.have.length(3)
            })
          },
          experimental: () => {
            let count = 0

            cy.get('#list li').should('have.length', 3)

            cy.get('#list li').each(($li, i, arr) => {
              expect(i).to.eq(count)
              count += 1
              cy.wrap(arr).should('have.length', 3)

              cy.wrap($li).should('have.class', 'item')
            }).then(($lis) => {
              cy.wrap($lis).should('have.length', 3)
              cy.then(() => {
                expect(count).to.eq(3)
              })
            })
          },
        })
      })

      it('awaits promises returned', () => {
        let count = 0

        const start = new Date()

        cy.get('#list li').each(($li, i, arr) => {
          return new Promise((resolve, reject) => {
            _.delay(() => {
              count += 1

              resolve()
            }, 20)
          })
        }).then(($lis) => {
          expect(count).to.eq(3)
          expect(new Date().getTime() - start.getTime()).to.be.gt(60)
        })
      })

      it('supports array like structures', () => {
        let count = 0
        const arr = [1, 2, 3]

        cy.wrap(arr).each((num, i, a) => {
          expect(a).to.eq(arr)
          expect(i).to.eq(count)
          count += 1

          expect(num).to.eq(count)
        }).then((a) => {
          expect(a).to.eq(arr)
        })
      })

      it('ends early when returning false', () => {
        const arr = [1, 2, 3]

        // after 2 calls return false
        // to end the loop early
        let fn = _.after(2, () => {
          return false
        })

        fn = cy.spy(fn)

        cy.wrap(arr).each(fn)
        .then((a) => {
          expect(fn).to.be.calledTwice
        })
      })

      it('works when the "each" is nested', () => {
        byDriver({
          legacy: () => {
            let count = 0

            cy.get('#list li').each(($li, i, arr) => {
              cy.wrap($li).parent().siblings('#asdf').find('li').each(($li2, i2, arr2) => {
                return count += 1
              }).then(($lis) => {
                expect($lis.first()).to.have.text('asdf 1')
                expect($lis).to.have.length(3)
              })
            }).then(($lis) => {
              expect($lis).to.have.length(3)
              expect($lis.first()).to.have.text('li 0')
              expect(count).to.eq(9)
            })
          },
          experimental: () => {
            let count = 0

            cy.get('#list li').each(($li, i, arr) => {
              cy.wrap($li).parent().siblings('#asdf').find('li').each(($li2, i2, arr2) => {
                return count += 1
              }).then(($lis) => {
                cy.wrap($lis).should('have.length', 3).first().should('have.text', 'asdf 1')
              })
            }).then(($lis) => {
              cy.wrap($lis).should('have.length', 3).first().should('have.text', 'li 0')
              cy.then(() => {
                expect(count).to.eq(9)
              })
            })
          },
        })
      })

      it('can operate on a single element', () => {
        let count = 0

        cy.get('div:first').each(($div) => {
          return count += 1
        }).then(() => {
          expect(count).to.eq(1)
        })
      })

      // https://github.com/cypress-io/cypress/issues/4921
      it('dual commands like contains() work after each()', () => {
        cy.contains('New York')
        cy.get('span').each(() => {})
        cy.contains('New York')
      })

      describe('errors', {
        defaultCommandTimeout: 100,
      }, () => {
        beforeEach(function () {
          this.logs = []

          cy.on('log:added', (attrs, log) => {
            this.lastLog = log
            this.logs?.push(log)
          })

          return null
        })

        it('can time out', function (done) {
          cy.on('fail', (err) => {
            // get + each
            assertLogLength(this.logs, 2)
            expect(err.message).to.include('`cy.each()` timed out after waiting `100ms`.\n\nYour callback function returned a promise that never resolved.')
            expect(err.docsUrl).to.include('https://on.cypress.io/each')

            done()
          })

          cy.get('ul').each(($ul) => {
            return new Promise((resolve) => {})
          })
        })

        it('throws when mixing up async + sync return values', function (done) {
          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.each()` failed because you are mixing up async and sync code.')
            expect(err.message).to.include('The value you synchronously returned was: `sync value`')
            expect(err.docsUrl).to.eq('https://on.cypress.io/each')

            done()
          })

          cy.wrap([1, 2]).each(() => {
            cy.log('hi')

            return 'sync value'
          })
        })

        it('throws when not passed a callback function', function (done) {
          const logs: any[] = []

          cy.on('log:added', (attrs, log) => {
            logs?.push(log)
          })

          cy.on('fail', (err) => {
            // get + each
            assertLogLength(this.logs, 2)
            expect(err.message).to.include('`cy.each()` must be passed a callback function.')
            expect(err.docsUrl).to.eq('https://on.cypress.io/each')

            done()
          })

          // @ts-expect-error Testing invalid inputs
          cy.get('ul').each({})
        })

        it('throws when not passed a number', function (done) {
          cy.on('fail', (err) => {
            // get + each
            assertLogLength(this.logs, 2)
            expect(err.message).to.include('`cy.each()` can only operate on an array like subject. Your subject was: `100`')
            expect(err.docsUrl).to.eq('https://on.cypress.io/each')

            done()
          })

          cy.wrap(100).each(() => {})
        })

        it('throws when not passed an array like structure', function (done) {
          cy.on('fail', (err) => {
            // get + each
            assertLogLength(this.logs, 2)
            expect(err.message).to.include('`cy.each()` can only operate on an array like subject. Your subject was: `{}`')
            expect(err.docsUrl).to.eq('https://on.cypress.io/each')

            done()
          })

          cy.wrap({}).each(() => {})
        })
      })
    })
  })
})
