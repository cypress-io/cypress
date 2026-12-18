import { byDriver } from '../../support/driver'

// what the tests set on the AUT's window to see when its timers fire
type ClockWindow = Window & {
  fired?: number
  intervalFired?: boolean
}

// Under the experimental driver the clock runs in the AUT, which the spec can't reach, so these read
// and schedule the AUT's timers there
const readAut = (key: keyof ClockWindow) => {
  return cy.window().evaluate({ args: key }, (win: ClockWindow, key: keyof ClockWindow) => win[key])
}

const autNow = () => cy.evaluate(() => new Date().getTime())

// a 0ms timer that only fires on a tick shows the clock replaced the AUT's setTimeout
const expectTimerFaked = (clock: Cypress.Clock) => {
  cy.window().evaluate((win: ClockWindow) => {
    win.fired = 0

    win.setTimeout(() => {
      win.fired!++
    })
  })

  // eslint-disable-next-line cypress/no-unnecessary-waiting -- gives a real 0ms timer time to fire
  cy.wait(100)
  readAut('fired').should('eq', 0)
  // @ts-expect-error - relies on the undocumented 0ms default for `ms`
  cy.then(() => clock.tick())
  readAut('fired').should('eq', 1)
}

describe('src/cy/commands/clock', () => {
  beforeEach(function () {
    byDriver({
      legacy: () => {
        this.window = cy.state('window')

        this.setTimeoutSpy = cy.spy(this.window, 'setTimeout')
        this.setIntervalSpy = cy.spy(this.window, 'setInterval')
      },
      // NOTE: the AUT's window is cross-origin to the spec, so the tests watch its timers with cy.evaluate()
      experimental: () => {},
    })
  })

  describe('#clock', () => {
    it('sets clock as subject', () => {
      cy.clock().then((clock) => {
        expect(clock).to.exist
        expect(clock.tick).to.be.a('function')
      })
    })

    it('assigns clock to test context', () => {
      cy.clock().then(function (clock) {
        expect(clock).to.eq(this.clock)
      })
    })

    it('proxies @sinonjs/fake-timers clock, replacing window time methods', function (done) {
      byDriver({
        legacy: () => {
          expect(this.setTimeoutSpy).not.to.be.called

          cy.clock().then(function (clock) {
            // @sinonjs/fake-timers calls setTimeout once as part of its setup
            // but it shouldn't be called again by the @window.setTimeout()
            expect(this.setTimeoutSpy).to.be.calledOnce
            this.window.setTimeout(() => {
              expect(this.setTimeoutSpy).to.be.calledOnce

              done()
            })

            // @ts-expect-error - relies on the undocumented 0ms default for `ms`
            clock.tick()
          })
        },
        experimental: () => {
          cy.clock().then((clock) => {
            expectTimerFaked(clock)
            cy.then(() => done())
          })
        },
      })
    })

    it('takes number now arg', () => {
      byDriver({
        legacy: () => {
          const now = 1111111111111

          cy.clock(now).then(function (clock) {
            expect(new this.window.Date().getTime()).to.equal(now)
            clock.tick(4321)
            expect(new this.window.Date().getTime()).to.equal(now + 4321)
          })
        },
        experimental: () => {
          const now = 1111111111111

          cy.clock(now).then((clock) => {
            autNow().should('eq', now)
            cy.then(() => clock.tick(4321))
            autNow().should('eq', now + 4321)
          })
        },
      })
    })

    it('expands an empty methods array to the default set', function () {
      byDriver({
        legacy: () => {
          cy.clock(0, []).then(function (clock) {
            // @ts-expect-error - `details()` is internal to the driver clock
            const { methods } = clock.details()

            expect(methods).to.include('setTimeout')
            expect(methods).to.include('Date')
            expect(methods).not.to.include('queueMicrotask')

            expect(new this.window.Date().getTime()).to.equal(0)
          })
        },
        experimental: () => {
          cy.clock(0, []).then(function (clock) {
            // @ts-expect-error - `details()` is internal to the driver clock
            const { methods } = clock.details()

            expect(methods).to.include('setTimeout')
            expect(methods).to.include('Date')
            expect(methods).not.to.include('queueMicrotask')
          })

          autNow().should('eq', 0)
        },
      })
    })

    // WebKit does not implement requestIdleCallback
    it('fakes cancelIdleCallback alongside requestIdleCallback by default', { browser: '!webkit' }, function () {
      byDriver({
        legacy: () => {
          cy.clock().then(function (clock) {
            const callback = cy.stub()

            // @ts-expect-error - `details()` is internal to the driver clock
            expect(clock.details().methods).to.include('requestIdleCallback')
            // @ts-expect-error - `details()` is internal to the driver clock
            expect(clock.details().methods).to.include('cancelIdleCallback')

            const id = this.window.requestIdleCallback(callback)

            this.window.cancelIdleCallback(id)
            clock.tick(1000)

            expect(callback).not.to.be.called
          })
        },
        experimental: () => {
          cy.clock().then(function (clock) {
            // @ts-expect-error - `details()` is internal to the driver clock
            expect(clock.details().methods).to.include('requestIdleCallback')
            // @ts-expect-error - `details()` is internal to the driver clock
            expect(clock.details().methods).to.include('cancelIdleCallback')

            cy.window().evaluate((win: ClockWindow) => {
              win.fired = 0

              const id = win.requestIdleCallback(() => {
                win.fired!++
              })

              win.cancelIdleCallback(id)
            })

            cy.then(() => clock.tick(1000))
            readAut('fired').should('eq', 0)
          })
        },
      })
    })

    it('cancels an idle callback that was scheduled with a timeout', { browser: '!webkit' }, function () {
      byDriver({
        legacy: () => {
          cy.clock().then(function (clock) {
            const callback = cy.stub()

            const id = this.window.requestIdleCallback(callback, { timeout: 500 })

            this.window.cancelIdleCallback(id)
            clock.tick(1000)

            expect(callback).not.to.be.called
          })
        },
        experimental: () => {
          cy.clock().then(function (clock) {
            cy.window().evaluate((win: ClockWindow) => {
              win.fired = 0

              const id = win.requestIdleCallback(() => {
                win.fired!++
              }, { timeout: 500 })

              win.cancelIdleCallback(id)
            })

            cy.then(() => clock.tick(1000))
            readAut('fired').should('eq', 0)
          })
        },
      })
    })

    it('takes Date now arg', () => {
      byDriver({
        legacy: () => {
          // April 15, 2017
          const now = new Date(2017, 3, 15)
          const nowTimestamp = now.getTime()

          cy.clock(now).then(function (clock) {
            expect(new this.window.Date().getTime()).to.equal(nowTimestamp)
            clock.tick(4321)
            expect(new this.window.Date().getTime()).to.equal(nowTimestamp + 4321)
          })
        },
        experimental: () => {
          // April 15, 2017
          const now = new Date(2017, 3, 15)
          const nowTimestamp = now.getTime()

          cy.clock(now).then((clock) => {
            autNow().should('eq', nowTimestamp)
            cy.then(() => clock.tick(4321))
            autNow().should('eq', nowTimestamp + 4321)
          })
        },
      })
    })

    context('setSystemTime', () => {
      it('takes number now arg', () => {
        byDriver({
          legacy: () => {
            const now = 1111111111111

            cy.clock().then(function (clock) {
              expect(new this.window.Date().getTime()).to.equal(0)
              clock.setSystemTime(now)
              expect(new this.window.Date().getTime()).to.equal(now)
            })
          },
          experimental: () => {
            const now = 1111111111111

            cy.clock().then((clock) => {
              autNow().should('eq', 0)
              cy.then(() => clock.setSystemTime(now))
              autNow().should('eq', now)
            })
          },
        })
      })

      it('takes Date now arg', () => {
        byDriver({
          legacy: () => {
            // April 15, 2017
            const now = new Date(2017, 3, 15)
            const nowTimestamp = now.getTime()

            cy.clock().then(function (clock) {
              expect(new this.window.Date().getTime()).to.equal(0)
              clock.setSystemTime(now)
              expect(new this.window.Date().getTime()).to.equal(nowTimestamp)
            })
          },
          experimental: () => {
            // April 15, 2017
            const now = new Date(2017, 3, 15)
            const nowTimestamp = now.getTime()

            cy.clock().then((clock) => {
              autNow().should('eq', 0)
              cy.then(() => clock.setSystemTime(now))
              autNow().should('eq', nowTimestamp)
            })
          },
        })
      })

      it('defaults to 0 ms with no argument', () => {
        byDriver({
          legacy: () => {
            const now = 1111111111111

            cy.clock(now).then(function (clock) {
              expect(new this.window.Date().getTime()).to.equal(now)
              clock.setSystemTime()
              expect(new this.window.Date().getTime()).to.equal(0)
            })
          },
          experimental: () => {
            const now = 1111111111111

            cy.clock(now).then((clock) => {
              autNow().should('eq', now)
              cy.then(() => clock.setSystemTime())
              autNow().should('eq', 0)
            })
          },
        })
      })

      it('combines correctly with tick', () => {
        byDriver({
          legacy: () => {
            const now = 1111111111111

            cy.clock().then(function (clock) {
              expect(new this.window.Date().getTime()).to.equal(0)
              clock.tick(4321)
              expect(new this.window.Date().getTime()).to.equal(4321)
              clock.setSystemTime(now)
              expect(new this.window.Date().getTime()).to.equal(now)
              clock.tick(4321)
              expect(new this.window.Date().getTime()).to.equal(now + 4321)
            })
          },
          experimental: () => {
            const now = 1111111111111

            cy.clock().then((clock) => {
              autNow().should('eq', 0)
              cy.then(() => clock.tick(4321))
              autNow().should('eq', 4321)
              cy.then(() => clock.setSystemTime(now))
              autNow().should('eq', now)
              cy.then(() => clock.tick(4321))
              autNow().should('eq', now + 4321)
            })
          },
        })
      })

      it('doesn\'t call timers on setSystemTime, but does on tick', function () {
        byDriver({
          legacy: () => {
            cy.clock().then(function (clock) {
              let callCount = 0

              this.window.setTimeout(() => {
                callCount++
              })

              clock.setSystemTime(1111111)
              expect(callCount).to.equal(0)
              // @ts-expect-error - relies on the undocumented 0ms default for `ms`
              clock.tick()
              expect(callCount).to.equal(1)
            })
          },
          experimental: () => {
            cy.clock().then(function (clock) {
              cy.window().evaluate((win: ClockWindow) => {
                win.fired = 0

                win.setTimeout(() => {
                  win.fired!++
                })
              })

              cy.then(() => clock.setSystemTime(1111111))
              readAut('fired').should('eq', 0)
              // @ts-expect-error - relies on the undocumented 0ms default for `ms`
              cy.then(() => clock.tick())
              readAut('fired').should('eq', 1)
            })
          },
        })
      })

      it('doesn\'t shift the time left for timers to trigger', function () {
        byDriver({
          legacy: () => {
            cy.clock(0).then(function (clock) {
              let callCount = 0

              this.window.setTimeout(() => {
                callCount++
              }, 100)

              clock.setSystemTime(1111111)
              clock.tick(99)
              expect(callCount).to.equal(0)
              clock.tick(1)
              expect(callCount).to.equal(1)
            })
          },
          experimental: () => {
            cy.clock(0).then(function (clock) {
              cy.window().evaluate((win: ClockWindow) => {
                win.fired = 0

                win.setTimeout(() => {
                  win.fired!++
                }, 100)
              })

              cy.then(() => {
                clock.setSystemTime(1111111)
                clock.tick(99)
              })

              readAut('fired').should('eq', 0)
              cy.then(() => clock.tick(1))
              readAut('fired').should('eq', 1)
            })
          },
        })
      })
    })

    it('restores window time methods when calling restore', (done) => {
      byDriver({
        legacy: () => {
          cy.clock().then(function (clock) {
            this.window.setTimeout(() => {
              expect(this.setTimeoutSpy).to.be.calledOnce
              clock.restore()
              expect(this.window.setTimeout).to.equal(this.setTimeoutSpy)
              this.window.setTimeout(() => {
                expect(this.setTimeoutSpy).to.be.calledTwice

                done()
              })
            })

            // @ts-expect-error - relies on the undocumented 0ms default for `ms`
            clock.tick()
          })
        },
        experimental: () => {
          cy.clock().then((clock) => {
            expectTimerFaked(clock)
            cy.then(() => clock.restore())
            // the AUT's own setTimeout fires without a tick
            cy.window().evaluate((win: ClockWindow) => {
              win.setTimeout(() => {
                win.fired!++
              })
            })

            readAut('fired').should('eq', 2)
            cy.then(() => done())
          })
        },
      })
    })

    it('unsets clock after restore', () => {
      cy.clock().then(function (clock) {
        expect(cy.state('clock')).to.exist
        clock.restore()
        expect(cy.state('clock')).to.be.null
        expect(this.clock).to.be.null
      })
    })

    it('automatically restores clock on \'restore\' event', () => {
      cy.clock().then(async (clock) => {
        const r = cy.spy(clock, 'restore')

        await Cypress.action('runner:test:before:after:run:async', {}, Cypress.state('runnable'), { nextTestHasTestIsolationOn: false })

        expect(r).to.be.calledOnce
      })
    })

    it('returns clock on subsequent calls, ignoring arguments', () => {
      cy
      .clock()
      .clock(400)
      .then((clock) => {
        // @ts-expect-error - `details()` is internal to the driver clock
        expect(clock.details().now).to.equal(0)
      })
    })

    it('new Date() is an instance of Date', () => {
      byDriver({
        legacy: () => {
          cy.clock()

          cy.window().then((win) => {
            expect(new win.Date()).to.be.an.instanceof(win.Date)
            expect(new win.Date() instanceof win.Date).to.be.true
          })
        },
        experimental: () => {
          cy.clock()

          cy.evaluate(() => new Date() instanceof Date).should('be.true')
        },
      })
    })

    // this test was written to catch a bug in lolex (dep, now @sinonjs/fake-timers) 3 and was fixed by lolex 4 upgrade,
    it(`doesn't override window.performance members`, () => {
      byDriver({
        legacy: () => {
          cy.visit('/fixtures/empty.html')
          cy.clock()
          .then((clock) => {
            cy.window().then((win) => {
              expect(win.performance.getEntries()).to.deep.eq([])
              clock.restore()
              expect(win.performance.getEntries().length).to.be.at.least(1)
            })
          })
        },
        experimental: () => {
          cy.visit('/fixtures/empty.html')
          cy.clock()
          .then((clock) => {
            cy.evaluate(() => performance.getEntries()).should('deep.eq', [])
            cy.then(() => clock.restore())
            cy.evaluate(() => performance.getEntries().length).should('be.at.least', 1)
          })
        },
      })
    })

    it('overwrites without crashing', () => {
      Cypress.Commands.overwrite('clock', (originalCommand, ...args) => {
        return originalCommand(...args)
      })

      cy.clock()
    })

    context('errors', () => {
      it('throws if now is not a number (or options object)', (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.equal('`cy.clock()` only accepts a number or an `options` object for its first argument. You passed: `"250"`')
          expect(err.docsUrl).to.equal('https://on.cypress.io/clock')

          done()
        })

        // @ts-expect-error - testing an invalid `now` argument
        cy.clock('250')
      })

      it('throws if methods is not an array (or options object)', (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.equal('`cy.clock()` only accepts an array of function names or an `options` object for its second argument. You passed: `"setTimeout"`')
          expect(err.docsUrl).to.equal('https://on.cypress.io/clock')

          done()
        })

        // @ts-expect-error - testing an invalid `methods` argument
        cy.clock(0, 'setTimeout')
      })

      it('throws if methods is not an array of strings (or options object)', (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.equal('`cy.clock()` only accepts an array of function names or an `options` object for its second argument. You passed: `[42]`')
          expect(err.docsUrl).to.equal('https://on.cypress.io/clock')

          done()
        })

        // @ts-expect-error - testing an invalid `methods` argument
        cy.clock(0, [42])
      })
    })

    context('arg for which functions to replace', () => {
      it('replaces specified functions', (done) => {
        byDriver({
          legacy: () => {
            cy.clock(null, ['setTimeout']).then(function (clock) {
              this.window.setTimeout(() => {
                expect(this.setTimeoutSpy).to.be.calledOnce

                done()
              })

              // @ts-expect-error - relies on the undocumented 0ms default for `ms`
              clock.tick()
            })
          },
          experimental: () => {
            cy.clock(null, ['setTimeout']).then(function (clock) {
              expectTimerFaked(clock)
              cy.then(() => done())
            })
          },
        })
      })

      it('does not replace other functions', function (done) {
        byDriver({
          legacy: () => {
            cy.clock(null, ['setTimeout']).then((clock) => {
              const interval = this.window.setInterval(() => {
                this.window.clearInterval(interval)
                expect(this.setIntervalSpy).to.be.called
                this.window.setTimeout(() => {
                  expect(this.setTimeoutSpy).to.be.calledOnce

                  done()
                })

                // @ts-expect-error - relies on the undocumented 0ms default for `ms`
                clock.tick()
              }, 5)
            })
          },
          experimental: () => {
            cy.clock(null, ['setTimeout']).then((clock) => {
              cy.window().evaluate((win: ClockWindow) => {
                win.fired = 0
                win.intervalFired = false

                const interval = win.setInterval(() => {
                  win.clearInterval(interval)
                  win.intervalFired = true
                  win.setTimeout(() => {
                    win.fired!++
                  })
                }, 5)
              })

              // the real setInterval fires on its own, and the faked setTimeout waits for a tick
              readAut('intervalFired').should('be.true')
              readAut('fired').should('eq', 0)
              // @ts-expect-error - relies on the undocumented 0ms default for `ms`
              cy.then(() => clock.tick())
              readAut('fired').should('eq', 1)
              cy.then(() => done())
            })
          },
        })
      })
    })

    context('options', () => {
      beforeEach(function () {
        this.logged = false
        cy.on('log:added', (attrs, log) => {
          if (log.get('name') === 'clock') {
            this.logged = true
          }
        })

        return null
      })

      it('can be first arg', function () {
        cy.clock({ log: false }).then(() => {
          expect(this.logged).to.be.false
        })
      })

      it('can be second arg', function () {
        cy.clock(new Date().getTime(), { log: false }).then(() => {
          expect(this.logged).to.be.false
        })
      })

      it('can be third arg', function () {
        cy.clock(new Date().getTime(), ['setTimeout'], { log: false }).then(() => {
          expect(this.logged).to.be.false
        })
      })
    })

    context('window changes', () => {
      it('binds to default window before visit', () => {
        byDriver({
          legacy: () => {
            cy.clock(null, ['setTimeout']).then((clock) => {
              const onSetTimeout = cy.spy()

              cy.state('window').setTimeout(onSetTimeout)
              // @ts-expect-error - relies on the undocumented 0ms default for `ms`
              clock.tick()

              expect(onSetTimeout).to.be.called
            })
          },
          experimental: () => {
            cy.clock(null, ['setTimeout']).then((clock) => {
              cy.window().evaluate((win: ClockWindow) => {
                win.fired = 0

                win.setTimeout(() => {
                  win.fired!++
                })
              })

              // @ts-expect-error - relies on the undocumented 0ms default for `ms`
              cy.then(() => clock.tick())
              readAut('fired').should('eq', 1)
            })
          },
        })
      })

      it('re-binds to new window when window changes', () => {
        byDriver({
          legacy: () => {
            const newWindow = {
              setTimeout (..._args: unknown[]) {},
              clearTimeout () {},
              Date: function Date () {},
              XMLHttpRequest: {
                prototype: {},
              },
              Function,
            }

            cy.clock(null, ['setTimeout']).then((clock) => {
              Cypress.emit('driver:window:before:load', newWindow)
              const onSetTimeout = cy.spy()

              newWindow.setTimeout(onSetTimeout)
              // @ts-expect-error - relies on the undocumented 0ms default for `ms`
              clock.tick()

              expect(onSetTimeout).to.be.called
            })
          },
          experimental: () => {
            cy.clock(null, ['setTimeout']).then((clock) => {
              // the AUT gets a new window by loading a page, rather than from a driver event
              cy.visit('/fixtures/generic.html')
              cy.window().evaluate((win: ClockWindow) => {
                win.fired = 0

                win.setTimeout(() => {
                  win.fired!++
                })
              })

              // @ts-expect-error - relies on the undocumented 0ms default for `ms`
              cy.then(() => clock.tick())
              readAut('fired').should('eq', 1)
            })
          },
        })
      })

      it('binds to window if called before visit', () => {
        cy.clock()
        cy.visit('/fixtures/dom.html')// should not throw
      })

      // https://github.com/cypress-io/cypress/issues/2850
      describe('called before cy.visit() in consecutive tests', () => {
        it('works the first time', () => {
          byDriver({
            legacy: () => {
              cy.clock()
              cy.visit('/fixtures/generic.html')
              cy.window().then((win) => {
                // override the setTimeout function now
                // @ts-expect-error - replacing setTimeout with a no-op on purpose
                win.setTimeout = () => {}
              })
            },
            experimental: () => {
              cy.clock()
              cy.visit('/fixtures/generic.html')
              cy.window().evaluate((win: ClockWindow) => {
                // override the setTimeout function now
                Reflect.set(win, 'setTimeout', () => {})
              })
            },
          })
        })

        it('works the second time', () => {
          cy.clock()
          cy.visit('/fixtures/generic.html')
        })

        it('works the third time', () => {
          byDriver({
            legacy: () => {
              cy.clock().then((clock) => {
                cy.visit('/fixtures/generic.html')
                cy.window().then((win) => {
                  // override the setTimeout function now
                  // @ts-expect-error - replacing setTimeout with a no-op on purpose
                  win.setTimeout = () => { }

                  // manually restore the clock
                  clock.restore()
                })

                cy.clock().then((clock2) => {
                  clock2.restore()
                })
              })
            },
            experimental: () => {
              cy.clock().then((clock) => {
                cy.visit('/fixtures/generic.html')
                cy.window().evaluate((win: ClockWindow) => {
                  // override the setTimeout function now
                  Reflect.set(win, 'setTimeout', () => { })
                })

                // manually restore the clock
                cy.then(() => clock.restore())

                cy.clock().then((clock2) => {
                  clock2.restore()
                })
              })
            },
          })
        })

        it('works the fourth time', () => {
          cy.clock()
          cy.visit('/fixtures/generic.html')
        })
      })
    })

    context('logging', () => {
      beforeEach(function () {
        this.logs = []
        this.hiddenLogs = []

        cy.on('log:added', (attrs, log) => {
          const name = log.get('name')

          if (['clock', 'tick', 'restore'].includes(name)) {
            return this.logs.push(log)
          }
        })
      })

      it('logs when created', function () {
        cy.clock().then(() => {
          const log = this.logs[0]

          expect(this.logs.length).to.equal(1)
          expect(log.get('name')).to.eq('clock')
          expect(log.get('message')).to.eq('')
          expect(log.get('type')).to.eq('parent')
          expect(log.get('state')).to.eq('passed')
          expect(log.get('snapshots').length).to.eq(1)
          expect(log.get('snapshots')[0]).to.be.an('object')
        })
      })

      it('does not log when auto-restored', function (done) {
        cy.clock().then(() => {
          Cypress.emit('test:before:run', {})
          expect(this.logs.length).to.equal(1)

          done()
        })
      })

      it('can turn off logging when protocol is disabled', function () {
        cy.state('isProtocolEnabled', false)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLogs.push(log)
        })

        cy.clock({ log: false }).then((clock) => {
          // @ts-expect-error - relies on the undocumented 0ms default for `ms`
          clock.tick()
          clock.restore()
          expect(this.logs.length).to.equal(0)
          expect(this.hiddenLogs.length).to.equal(0)
        })
      })

      it('can send hidden log when protocol is enabled', function () {
        byDriver({
          legacy: () => {
            cy.state('isProtocolEnabled', true)
            cy.on('_log:added', (attrs, log) => {
              this.hiddenLogs.push(log)
            })

            cy.clock({ log: false }).then((clock) => {
              // @ts-expect-error - relies on the undocumented 0ms default for `ms`
              clock.tick()
              clock.restore()
              expect(this.logs.length).to.equal(0)
              expect(this.hiddenLogs.length).to.equal(3)

              expect(this.hiddenLogs[0].get('name'), 'log name').to.eq('clock')
              expect(this.hiddenLogs[0].get('hidden'), 'log hidden').to.be.true
              expect(this.hiddenLogs[0].get('snapshots').length, 'log snapshot length').to.eq(1)

              expect(this.hiddenLogs[1].get('name'), 'log name').to.eq('tick')
              expect(this.hiddenLogs[1].get('hidden'), 'log hidden').to.be.true
              expect(this.hiddenLogs[1].get('snapshots').length, 'log snapshot length').to.eq(2)

              expect(this.hiddenLogs[2].get('name'), 'log name').to.eq('restore')
              expect(this.hiddenLogs[2].get('hidden'), 'log hidden').to.be.true
              expect(this.hiddenLogs[2].get('snapshots').length, 'log snapshot length').to.eq(1)
            })
          },
          experimental: () => {
            cy.state('isProtocolEnabled', true)
            cy.on('_log:added', (attrs, log) => {
              this.hiddenLogs.push(log)
            })

            cy.clock({ log: false }).then((clock) => {
              // @ts-expect-error - relies on the undocumented 0ms default for `ms`
              clock.tick()
              clock.restore()
            })

            // the tick's after snapshot is taken once the AUT has run the tick, which the next command waits for
            cy.then(() => {
              expect(this.logs.length).to.equal(0)
              expect(this.hiddenLogs.length).to.equal(3)

              expect(this.hiddenLogs[0].get('name'), 'log name').to.eq('clock')
              expect(this.hiddenLogs[0].get('hidden'), 'log hidden').to.be.true
              expect(this.hiddenLogs[0].get('snapshots').length, 'log snapshot length').to.eq(1)

              expect(this.hiddenLogs[1].get('name'), 'log name').to.eq('tick')
              expect(this.hiddenLogs[1].get('hidden'), 'log hidden').to.be.true
              expect(this.hiddenLogs[1].get('snapshots').length, 'log snapshot length').to.eq(2)

              expect(this.hiddenLogs[2].get('name'), 'log name').to.eq('restore')
              expect(this.hiddenLogs[2].get('hidden'), 'log hidden').to.be.true
              expect(this.hiddenLogs[2].get('snapshots').length, 'log snapshot length').to.eq(1)
            })
          },
        })
      })

      it('only logs the first call', function () {
        cy
        .clock()
        .clock()
        .clock()
        .then(() => {
          expect(this.logs.length).to.equal(1)
        })
      })

      context('#consoleProps', () => {
        beforeEach(() => {
          cy.clock(100, ['setTimeout']).then(function (clock) {
            this.clock = clock
            this.clock.tick(100)
          })
        })

        it('includes clock\'s now value', function () {
          const consoleProps = this.logs[0].invoke('consoleProps')

          expect(consoleProps.props['Now']).to.equal(100)
        })

        it('includes methods replaced by clock', function () {
          const consoleProps = this.logs[0].invoke('consoleProps')

          expect(consoleProps.props['Methods replaced']).to.eql(['setTimeout'])
        })

        it('logs ticked amount on tick', function () {
          const createdConsoleProps = this.logs[0].invoke('consoleProps')

          expect(createdConsoleProps.props['Ticked']).to.be.undefined

          const tickedConsoleProps = this.logs[1].invoke('consoleProps')

          expect(tickedConsoleProps.props['Ticked']).to.equal('100 milliseconds')
        })

        it('properties are unaffected by future actions', function () {
          this.clock.tick(100)
          this.clock.restore()
          const consoleProps = this.logs[1].invoke('consoleProps')

          expect(consoleProps.props['Now']).to.equal(200)
          expect(consoleProps.props['Methods replaced']).to.eql(['setTimeout'])
        })
      })
    })
  })

  describe('#tick', () => {
    beforeEach(function () {
      this.logs = []

      cy.on('log:added', (attrs, log) => {
        if (log.get('name') === 'tick') {
          this.logs.push(log)
        }
      })
    })

    it('moves time ahead and triggers callbacks', function (done) {
      byDriver({
        legacy: () => {
          cy
          .clock()
          .then(() => {
            return this.window.setTimeout(() => {
              done()
            }, 1000)
          }).tick(1000)
        },
        experimental: () => {
          cy.clock()
          cy.window().evaluate((win: ClockWindow) => {
            win.fired = 0

            win.setTimeout(() => {
              win.fired!++
            }, 1000)
          })

          cy.tick(1000)
          readAut('fired').should('eq', 1)
          // done() from the AUT's timer would end the test while the tick is still being applied
          cy.then(() => done())
        },
      })
    })

    it('returns the clock object', () => {
      cy
      .clock()
      .tick(1000).then(function (clock) {
        expect(clock).to.equal(this.clock)
      })
    })

    it('defaults to 0ms', () => {
      cy.clock()
      // @ts-expect-error - testing the undocumented 0ms default for `ms`
      .tick().then(function (clock) {
        const consoleProps = this.logs[0].invoke('consoleProps')

        expect(consoleProps.props['Ticked']).to.equal('0 milliseconds')
      })
    })

    context('errors', () => {
      it('throws if there is not a clock', (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.equal('`cy.tick()` cannot be called without first calling `cy.clock()`')
          expect(err.docsUrl).to.equal('https://on.cypress.io/tick')

          done()
        })

        cy.tick(1000)
      })

      it('throws if ms is not undefined or a number', (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.equal('`clock.tick()`/`cy.tick()` only accepts a number as their argument. You passed: `"100"`')
          expect(err.docsUrl).to.equal('https://on.cypress.io/tick')

          done()
        })

        // @ts-expect-error - testing an invalid `ms` argument
        cy.clock().tick('100')
      })
    })

    context('logging', () => {
      it('logs number of milliseconds', () => {
        cy
        .clock()
        .tick(250)
        .then(function () {
          const log = this.logs[0]

          expect(this.logs.length).to.equal(1)
          expect(log.get('name')).to.eq('tick')
          expect(log.get('message')).to.eq('250ms')
        })
      })

      it('logs before and after snapshots', () => {
        cy
        .clock()
        .tick(250)
        .then(function () {
          const log = this.logs[0]

          expect(log.get('snapshots').length).to.eq(2)
          expect(log.get('snapshots')[0].name).to.equal('before')
          expect(log.get('snapshots')[1].name).to.equal('after')
        })
      })

      it('can turn off logging when protocol is disabled', function () {
        cy.state('isProtocolEnabled', false)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy
        .clock()
        .tick(10, { log: false })
        .then(function () {
          const { hiddenLog } = this

          expect(this.logs.length).to.equal(0)
          expect(hiddenLog).to.be.undefined
        })
      })

      it('can send hidden log when protocol is enabled', function () {
        cy.state('isProtocolEnabled', true)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy
        .clock()
        .tick(10, { log: false })
        .then(function () {
          const { hiddenLog } = this

          expect(this.logs.length).to.equal(0)

          expect(hiddenLog).to.be.ok
          expect(hiddenLog.get('name'), 'log name').to.eq('tick')
          expect(hiddenLog.get('hidden'), 'log hidden').to.be.true
          expect(hiddenLog.get('snapshots').length, 'log snapshot length').to.eq(2)
        })
      })
    })
  })

  describe('#restore', () => {
    context('logging', () => {
      beforeEach(function () {
        this.logs = []

        cy.on('log:added', (attrs, log) => {
          const name = log.get('name')

          if (['clock', 'tick', 'restore'].includes(name)) {
            return this.logs.push(log)
          }
        })
      })

      it('logs when restored', function () {
        cy.clock().then((clock) => {
          clock.restore()

          const log = this.logs[1]

          expect(this.logs.length).to.equal(2)
          expect(log.get('name')).to.eq('restore')
          expect(log.get('message')).to.eq('')
        })
      })

      it('logs snapshot', () => {
        cy.clock().then(function (clock) {
          clock.restore()
          const log = this.logs[0]

          expect(log.get('snapshots').length).to.eq(1)
        })
      })

      it('can turn off logging when protocol is disabled', function () {
        cy.state('isProtocolEnabled', false)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.clock().then(function (clock) {
          // @ts-expect-error - `restore()` accepts log options internally
          clock.restore({ log: false })

          const { hiddenLog } = this
          const lastLog = this.logs[0]

          expect(lastLog.get('name'), 'log name').to.not.eq('restore')

          expect(hiddenLog).to.be.undefined
        })
      })

      it('can send hidden log when protocol is enabled', function () {
        cy.state('isProtocolEnabled', true)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.clock().then(function (clock) {
          // @ts-expect-error - `restore()` accepts log options internally
          clock.restore({ log: false })

          const { hiddenLog } = this
          const lastLog = this.logs[0]

          expect(lastLog.get('name'), 'log name').to.not.eq('restore')

          expect(hiddenLog).to.be.ok
          expect(hiddenLog.get('name'), 'log name').to.eq('restore')
          expect(hiddenLog.get('hidden'), 'log hidden').to.be.true
          expect(hiddenLog.get('snapshots').length, 'log snapshot length').to.eq(1)
        })
      })
    })
  })
})
