/* eslint-disable cypress/no-unnecessary-waiting -- these specs check that cleared and paused timers do not fire, so real time has to pass */
import { byDriver } from '../../support/driver'

// NOTE: basically the same as a cy.wait(...) but uses setTimeout instead of Promise.delay
// since firefox will sometimes have `Promise.delay(10)` fire faster than a `setTimeout(..., 1)`
const cyWaitTimeout = (n) => cy.wrap(new Promise((resolve) => window.setTimeout(resolve, n)))

describe('driver/src/cy/timers', () => {
  // The tests assign their callbacks and results onto the AUT window so that
  // assertions can read them back through `cy.window().its(...)`.
  type TimerWindow = Cypress.AUTWindow & {
    bar?: string | null
    foo?: string | null
    setBar?: () => void
    setFoo?: (bar: string, baz: string) => void
    stub?: sinon.SinonStub
    calls?: number
    rafArgs?: unknown[][]
    id1?: number
    id2?: number
    result?: { id2: number, ret: void }
  }

  // The experimental driver's window locator can't read what the AUT sets on its window. A command
  // chained after an .evaluate() runs it again, so one that schedules a timer stores what it returns
  // on the window for this to read. The agent's own timers in the AUT take ids from the same
  // sequence, so the tests only check that a later timer gets a higher id.
  const readAut = (key: keyof TimerWindow) => {
    return cy.window().evaluate({ args: key }, (win: TimerWindow, key: keyof TimerWindow) => win[key])
  }

  beforeEach(() => {
    cy.visit('/fixtures/generic.html')
  })

  it('setTimeout is called through', () => {
    byDriver({
      legacy: () => {
        cy
        .log('setTimeout should be called')
        .window()
        .then((win: TimerWindow) => {
          win.setBar = () => {
            win.bar = 'bar'
          }

          const id1 = win.setTimeout(win.setBar, 1)

          cy
          .window().its('bar').should('eq', 'bar')
          .log('setTimeout should not be called')
          .then(() => {
            win.bar = null

            const id2 = win.setTimeout(win.setBar!, 2)

            expect(id2).to.eq(id1 + 1)

            const ret = win.clearTimeout(id2)

            expect(ret).to.be.undefined
          })
          .wait(100)
          .window().its('bar').should('be.null')
        })
      },
      experimental: () => {
        cy.log('setTimeout should be called')
        cy.window().evaluate((win: TimerWindow) => {
          win.setBar = () => {
            win.bar = 'bar'
          }

          win.id1 = win.setTimeout(win.setBar, 1)
        })

        readAut('id1').then((id1) => {
          readAut('bar').should('eq', 'bar')
          cy.log('setTimeout should not be called')
          cy.window().evaluate((win: TimerWindow) => {
            win.bar = null

            const id2 = win.setTimeout(win.setBar!, 2)

            win.result = { id2, ret: win.clearTimeout(id2) }
          })

          readAut('result').then(({ id2, ret }) => {
            expect(id2).to.be.greaterThan(id1)
            expect(ret).to.be.undefined
          })

          cy.wait(100)
          readAut('bar').should('be.null')
        })
      },
    })
  })

  it('setTimeout can pass multiple parameters to the target function', () => {
    byDriver({
      legacy: () => {
        cy
        .log('setTimeout should call target with two parameters')
        .window()
        .then((win: TimerWindow) => {
          win.foo = null
          win.setFoo = (bar, baz) => {
            win.foo = bar + baz
          }

          win.setTimeout(win.setFoo, 0, 'bar', 'baz')

          cy
          .window().its('foo').should('eq', 'barbaz')
        })
      },
      experimental: () => {
        cy.log('setTimeout should call target with two parameters')
        cy.window().evaluate((win: TimerWindow) => {
          win.foo = null
          win.setFoo = (bar, baz) => {
            win.foo = bar + baz
          }

          win.setTimeout(win.setFoo, 0, 'bar', 'baz')
        })

        readAut('foo').should('eq', 'barbaz')
      },
    })
  })

  it('setInterval is called through', () => {
    byDriver({
      legacy: () => {
        cy
        .log('setInterval should be called')
        .window()
        .then((win: TimerWindow) => {
          win.setBar = () => {
            win.bar = 'bar'
          }

          const id1 = win.setInterval(win.setBar, 1)

          cy
          .window().its('bar').should('eq', 'bar')
          .log('setInterval should not be called')
          .then(() => {
            win.clearInterval(id1)

            win.bar = null

            const id2 = win.setInterval(win.setBar!, 2)

            expect(id2).to.eq(id1 + 1)

            const ret = win.clearInterval(id2)

            expect(ret).to.be.undefined
          })
          .wait(100)
          .window().its('bar').should('be.null')
        })
      },
      experimental: () => {
        cy.log('setInterval should be called')
        cy.window().evaluate((win: TimerWindow) => {
          win.setBar = () => {
            win.bar = 'bar'
          }

          win.id1 = win.setInterval(win.setBar, 1)
        })

        readAut('id1').then((id1) => {
          readAut('bar').should('eq', 'bar')
          cy.log('setInterval should not be called')
          cy.window().evaluate({ args: id1 }, (win: TimerWindow, id1: number) => {
            win.clearInterval(id1)

            win.bar = null

            const id2 = win.setInterval(win.setBar!, 2)

            win.result = { id2, ret: win.clearInterval(id2) }
          })

          readAut('result').then(({ id2, ret }) => {
            expect(id2).to.be.greaterThan(id1)
            expect(ret).to.be.undefined
          })

          cy.wait(100)
          readAut('bar').should('be.null')
        })
      },
    })
  })

  it('setInterval can pass multiple parameters to the target function', () => {
    byDriver({
      legacy: () => {
        cy
        .log('setInterval should call target with two parameters')
        .window()
        .then((win: TimerWindow) => {
          win.foo = null
          win.setFoo = (bar, baz) => {
            win.foo = bar + baz
          }

          const id1 = win.setInterval(win.setFoo, 1, 'bar', 'baz')

          cy
          .window().its('foo').should('eq', 'barbaz')
          .then(() => {
            win.clearInterval(id1)
          })
        })
      },
      experimental: () => {
        cy.log('setInterval should call target with two parameters')
        cy.window().evaluate((win: TimerWindow) => {
          win.foo = null
          win.setFoo = (bar, baz) => {
            win.foo = bar + baz
          }

          win.id1 = win.setInterval(win.setFoo, 1, 'bar', 'baz')
        })

        readAut('id1').then((id1) => {
          readAut('foo').should('eq', 'barbaz')
          cy.window().evaluate({ args: id1 }, (win: TimerWindow, id1: number) => {
            win.clearInterval(id1)
          })
        })
      },
    })
  })

  it('requestAnimationFrame is called through', () => {
    byDriver({
      legacy: () => {
        cy
        .log('requestAnimationFrame should be called')
        .window()
        .then((win: TimerWindow) => {
          const rafStub = cy
          .stub()
          .callsFake(() => {
            win.bar = 'bar'
          })

          // @ts-expect-error - intentionally passing extra arguments that should not be forwarded
          const id1 = win.requestAnimationFrame(rafStub, 'foo', 'bar', 'baz')

          // the timer id is 1 by default since
          // timers increment and always start at 0
          expect(id1).to.eq(1)

          cy
          .window().its('bar').should('eq', 'bar')
          .log('requestAnimationFrame should not be called')
          .then(() => {
            // requestAnimationFrame should have passed through
            // its high res timestamp from performance.now()
            expect(rafStub).to.be.calledWithMatch(Number)
            expect(rafStub.firstCall.args.length).to.eq(1)

            win.bar = null

            const id2 = win.requestAnimationFrame(rafStub)

            expect(id2).to.eq(2)

            const ret = win.cancelAnimationFrame(id2)

            expect(ret).to.be.undefined
          })
          .wait(100)
          .window().its('bar').should('be.null')
        })
      },
      experimental: () => {
        cy.log('requestAnimationFrame should be called')
        // the callback records its arguments in the AUT, where it runs
        cy.window().evaluate((win: TimerWindow) => {
          win.rafArgs = []

          const record = (...args) => {
            win.rafArgs!.push(args)
            win.bar = 'bar'
          }

          // @ts-expect-error - intentionally passing extra arguments that should not be forwarded
          win.id1 = win.requestAnimationFrame(record, 'foo', 'bar', 'baz')
        })

        readAut('id1').then((id1) => {
          // the timer id is 1 by default since
          // timers increment and always start at 0
          expect(id1).to.eq(1)
        })

        readAut('bar').should('eq', 'bar')
        cy.log('requestAnimationFrame should not be called')
        readAut('rafArgs').then((rafArgs) => {
          // requestAnimationFrame should have passed through
          // its high res timestamp from performance.now()
          expect(rafArgs, JSON.stringify(rafArgs)).to.have.length(1)
          expect(rafArgs[0]).to.have.length(1)
          expect(rafArgs[0][0]).to.be.a('number')
        })

        cy.window().evaluate((win: TimerWindow) => {
          win.bar = null

          const id2 = win.requestAnimationFrame(() => {
            win.bar = 'bar'
          })

          win.result = { id2, ret: win.cancelAnimationFrame(id2) }
        })

        readAut('result').then(({ id2, ret }) => {
          expect(id2).to.be.greaterThan(1)
          expect(ret).to.be.undefined
        })

        cy.wait(100)
        readAut('bar').should('be.null')
      },
    })
  })

  it('delays calls to requestAnimationFrame when paused', () => {
    byDriver({
      legacy: () => {
        cy
        .window()
        .then((win: TimerWindow) => {
          win.bar = null

          const rafStub = cy
          .stub()
          .callsFake((arg) => {
            win.bar = 'bar'
          })

          // prevent timers from firing, add to queue
          return cy.pauseTimers(true)
          .then(() => {
            const id1 = win.requestAnimationFrame(rafStub)

            expect(id1).to.eq(1)

            let unpausedAt: number

            cy
            .wait(100)
            .log('requestAnimationFrame should NOT have fired when paused')
            .window().its('bar').should('be.null')
            .log('requestAnimationFrame should now fire when unpaused')
            .then(() => {
              unpausedAt = win.performance.now()

              // now go ahead and run all the queued timers
              return cy.pauseTimers(false)
            })

            cy.window().its('bar').should('eq', 'bar')
            .and(() => {
              // The callback's frame came due during the wait, so a timestamp from
              // before unpausing means it was given that frame's stale time
              expect(rafStub).to.be.calledOnce
              expect(rafStub.firstCall.args[0]).to.be.at.least(unpausedAt)
            })
            .then(() => {
              win.bar = 'foo'

              return cy.pauseTimers(true)
            })
            .then(() => {
              const id2 = win.requestAnimationFrame(rafStub)

              expect(id2).to.eq(2)

              const ret = win.cancelAnimationFrame(id2)

              expect(ret).to.be.undefined

              return cy.pauseTimers(false)
            })
            .wait(100)
            .window().its('bar').should('eq', 'foo')
          })
        })
      },
      experimental: () => {
        cy.window().evaluate((win: TimerWindow) => {
          win.bar = null
          win.rafArgs = []
        })

        // prevent timers from firing, add to queue
        cy.then(() => cy.pauseTimers(true))
        cy.window().evaluate((win: TimerWindow) => {
          win.id1 = win.requestAnimationFrame((...args) => {
            win.rafArgs!.push(args)
            win.bar = 'bar'
          })
        })

        readAut('id1').then((id1) => {
          expect(id1).to.eq(1)
        })

        cy.wait(100)
        cy.log('requestAnimationFrame should NOT have fired when paused')
        readAut('bar').should('be.null')
        cy.log('requestAnimationFrame should now fire when unpaused')
        cy.window().evaluate((win: TimerWindow) => win.performance.now()).then((unpausedAt) => {
          // now go ahead and run all the queued timers
          cy.then(() => cy.pauseTimers(false))

          readAut('bar').should('eq', 'bar')
          readAut('rafArgs').then((rafArgs) => {
            // The callback's frame came due during the wait, so a timestamp from
            // before unpausing means it was given that frame's stale time
            expect(rafArgs, JSON.stringify(rafArgs)).to.have.length(1)
            expect(rafArgs[0][0]).to.be.at.least(unpausedAt)
          })
        })

        cy.window().evaluate((win: TimerWindow) => {
          win.bar = 'foo'
        })

        cy.then(() => cy.pauseTimers(true))
        cy.window().evaluate((win: TimerWindow) => {
          const id2 = win.requestAnimationFrame(() => {
            win.bar = 'bar'
          })

          win.result = { id2, ret: win.cancelAnimationFrame(id2) }
        })

        readAut('result').then(({ id2, ret }) => {
          expect(id2).to.be.greaterThan(1)
          expect(ret).to.be.undefined
        })

        cy.then(() => cy.pauseTimers(false))
        cy.wait(100)
        readAut('bar').should('eq', 'foo')
      },
    })
  })

  it('delays calls to setTimeout when paused', () => {
    byDriver({
      legacy: () => {
        cy
        .window()
        .then((win: TimerWindow) => {
          win.bar = null

          win.setBar = () => {
            win.bar = 'bar'
          }

          // prevent timers from firing, add to queue
          return cy.pauseTimers(true)
          .then(() => {
            const id1 = win.setTimeout(win.setBar!, 1)

            cyWaitTimeout(1)
            .log('setTimeout should NOT have fired when paused')
            .window().its('bar').should('be.null')
            .log('setTimeout should now fire when unpaused')
            .then(() => {
              // now go ahead and run all the queued timers
              return cy.pauseTimers(false)
            })
            .then(() => {
              expect(win.bar).to.eq('bar')
            })
            .then(() => {
              win.bar = 'foo'

              return cy.pauseTimers(true)
            })
            .then(() => {
              const id2 = win.setTimeout(win.setBar!, 1)

              expect(id2).to.eq(id1 + 1)

              const ret = win.clearTimeout(id2)

              expect(ret).to.be.undefined

              return cy.pauseTimers(false)
            })

            cyWaitTimeout(1)
            .window().its('bar').should('eq', 'foo')
          })
        })
      },
      experimental: () => {
        cy.window().evaluate((win: TimerWindow) => {
          win.bar = null

          win.setBar = () => {
            win.bar = 'bar'
          }
        })

        // prevent timers from firing, add to queue
        cy.then(() => cy.pauseTimers(true))
        cy.window().evaluate((win: TimerWindow) => {
          win.id1 = win.setTimeout(win.setBar!, 1)
        })

        readAut('id1').then((id1) => {
          cyWaitTimeout(1)
          .log('setTimeout should NOT have fired when paused')

          readAut('bar').should('be.null')
          cy.log('setTimeout should now fire when unpaused')
          // now go ahead and run all the queued timers
          cy.then(() => cy.pauseTimers(false))
          readAut('bar').then((bar) => {
            expect(bar).to.eq('bar')
          })

          cy.window().evaluate((win: TimerWindow) => {
            win.bar = 'foo'
          })

          cy.then(() => cy.pauseTimers(true))
          cy.window().evaluate((win: TimerWindow) => {
            const id2 = win.setTimeout(win.setBar!, 1)

            win.result = { id2, ret: win.clearTimeout(id2) }
          })

          readAut('result').then(({ id2, ret }) => {
            expect(id2).to.be.greaterThan(id1)
            expect(ret).to.be.undefined
          })

          cy.then(() => cy.pauseTimers(false))

          cyWaitTimeout(1)
          readAut('bar').should('eq', 'foo')
        })
      },
    })
  })

  it('delays timers queued before pausing but have not fired yet', () => {
    byDriver({
      legacy: () => {
        cy
        .log('setTimeout should be delayed until timers have been unpaused')
        .window()
        .then((win: TimerWindow) => {
          win.bar = null

          win.setBar = () => {
            win.bar = 'bar'
          }

          const id1 = win.setTimeout(win.setBar, 10)

          return cy.pauseTimers(true)
          .then(() => {
            cyWaitTimeout(10)

            cy.window().its('bar').should('be.null')
            .log('setTimeout should be immediately flushed after unpausing')
            .then(() => {
              return cy.pauseTimers(false)
            })
            .then(() => {
              expect(win.bar).to.eq('bar')
            })
            .log('canceling the timeout after timers are paused still cancels')
            .then(() => {
              win.bar = null

              const id2 = win.setInterval(win.setBar!, 10)

              expect(id2).to.eq(id1 + 1)

              return cy.pauseTimers(true)
              .then(() => {
              // clearing interval on a timer is officially supported by browsers
                win.clearInterval(id2)
              })
            })
            .wait(100)
            .window().its('bar').should('be.null')
          })
        })
      },
      experimental: () => {
        cy.log('setTimeout should be delayed until timers have been unpaused')
        cy.window().evaluate((win: TimerWindow) => {
          win.bar = null

          win.setBar = () => {
            win.bar = 'bar'
          }

          // longer than legacy's 10ms, which the round trip to pause the AUT's timers can take
          win.id1 = win.setTimeout(win.setBar, 500)
        })

        cy.then(() => cy.pauseTimers(true))
        readAut('id1').then((id1) => {
          cyWaitTimeout(500)

          readAut('bar').should('be.null')
          cy.log('setTimeout should be immediately flushed after unpausing')
          cy.then(() => cy.pauseTimers(false))
          readAut('bar').then((bar) => {
            expect(bar).to.eq('bar')
          })

          cy.log('canceling the timeout after timers are paused still cancels')
          cy.window().evaluate((win: TimerWindow) => {
            win.bar = null

            win.id2 = win.setInterval(win.setBar!, 10)
          })

          readAut('id2').then((id2) => {
            expect(id2).to.be.greaterThan(id1)

            cy.then(() => cy.pauseTimers(true))
            // clearing interval on a timer is officially supported by browsers
            cy.window().evaluate({ args: id2 }, (win: TimerWindow, id2: number) => {
              win.clearInterval(id2)
              // the 10ms interval can fire in the round trips before the pause, which legacy makes synchronously
              win.bar = null
            })
          })

          cy.wait(100)
          readAut('bar').should('be.null')
        })
      },
    })
  })

  describe('accepts different types of timer function', () => {
    it('string', () => {
      byDriver({
        legacy: () => {
          cy
          .window()
          .then((win: TimerWindow) => {
            win.stub = cy.stub()

            win.setTimeout('this.stub()', 1)

            cyWaitTimeout(1)
            .then(() => {
              expect(win.stub).to.be.called
            })
          })
        },
        experimental: () => {
          cy.window().then((win) => {
            Reflect.set(win, 'stub', cy.stub().as('stub'))
          })

          cy.window().evaluate((win: TimerWindow) => {
            win.setTimeout('this.stub()', 1)
          })

          cy.get('@stub').should('be.called')
        },
      })
    })

    const codes: [string, unknown][] = [
      ['undefined', undefined],
      ['boolean', true],
      ['number', 42],
      ['array', []],
      ['object', {}],
    ]

    codes.forEach(([name, value]) => {
      it(name, () => {
        byDriver({
          legacy: () => {
            cy
            .window()
            .then((win: TimerWindow) => {
              win.eval = cy.stub()

              // @ts-expect-error - intentionally passing a non-function handler for the browser to eval
              win.setTimeout(value, 1)

              cyWaitTimeout(1)
              .then(() => {
                expect(win.eval).to.be.called
              })
            })
          },
          experimental: () => {
            cy.window().then((win) => {
              Reflect.set(win, 'eval', cy.stub().as('eval'))
            })

            cy.window().evaluate({ args: { value } }, (win: TimerWindow, { value }: { value: unknown }) => {
              // @ts-expect-error - intentionally passing a non-function handler for the browser to eval
              win.setTimeout(value, 1)
            })

            cy.get('@eval').should('be.called')
          },
        })
      })
    })
  })

  it('can cancel setIntervals paused or unpaused', () => {
    byDriver({
      legacy: () => {
        // 1. setInterval works unpaused and can be canceled after N calls
        // 2. setInterval stops invoking when paused and when resumed invokes all paused calls

        cy
        .log('cancels the interval after 3 calls')
        .window()
        .then((win) => {
          const cancelAfter3Calls = cy
          .stub()
          .onThirdCall()
          .callsFake(() => {
            win.clearInterval(timerId)
          })

          const timerId = win.setInterval(cancelAfter3Calls, 10)

          cy
          .wait(100)
          .then(() => {
            expect(cancelAfter3Calls).to.be.calledThrice
          })
        })
        .log('cancels the interval after 3 calls even when paused')
        .window()
        .then((win) => {
          const cancelAfter3Calls = cy
          .stub()
          .onThirdCall()
          .callsFake(() => {
            // this tests that we're properly overloading clearTimeouts to clear intervals
            // because this is official supported by all browsers
            // clearTimeout(N)
            // clearInterval(N) yup same thing all good
            win.clearTimeout(timerId)
          })

          cy.pauseTimers(true)

          const timerId = win.setInterval(cancelAfter3Calls, 10)

          cy
          .wait(200)
          .then(() => {
            return cy.pauseTimers(false)
          })
          .then(() => {
            expect(cancelAfter3Calls).to.be.calledThrice
          })
        })

        //
        // setInterval(cb, 100)
        // cb() 100
        // cb() 200
        // cb() 300 <-- cancel
        //
        // when paused...
        // setInterval(cb, 100)
        // cb() 100
        // cb() 200
        // cb() 300 <-- would normally cancel callback but didn't because of pause
        // cb() 400 <-- return early, do not call
        // cb() 500 <-- return early, do not call
        // cb() 600 <-- return early, do not call
        // ...
        //
      },
      experimental: () => {
        // the interval cancels itself from the AUT, where it runs, after its third call
        cy.log('cancels the interval after 3 calls')
        cy.window().evaluate((win: TimerWindow) => {
          win.calls = 0

          const timerId = win.setInterval(() => {
            win.calls!++

            if (win.calls === 3) {
              win.clearInterval(timerId)
            }
          }, 10)
        })

        cy.wait(100)
        readAut('calls').should('eq', 3)

        cy.log('cancels the interval after 3 calls even when paused')
        cy.then(() => cy.pauseTimers(true))
        cy.window().evaluate((win: TimerWindow) => {
          win.calls = 0

          const timerId = win.setInterval(() => {
            win.calls!++

            if (win.calls === 3) {
              // this tests that we're properly overloading clearTimeouts to clear intervals
              // because this is official supported by all browsers
              win.clearTimeout(timerId)
            }
          }, 10)
        })

        cy.wait(200)
        cy.then(() => cy.pauseTimers(false))
        readAut('calls').then((calls) => {
          expect(calls).to.eq(3)
        })
      },
    })
  })

  // TODO(webkit): fix+unskip
  it('does not fire queued timers if page transitions while paused', { browser: '!webkit' }, () => {
    byDriver({
      legacy: () => {
        // at least in chrome... whenever the page is unloaded
        // the browser WILL CANCEL outstanding macrotasks automatically
        // and invoking them does nothing
        cy
        .log('the browser should automatically cancel timers from unloaded windows')
        .window()
        .then((win) => {
          const stub1 = cy.stub()

          // we're setting setTimeout to 500ms because
          // there were times where the driver's webserver
          // was sending bytes after 200ms (TTFB) that caused
          // this test to be flaky.
          win.setTimeout(stub1, 500)

          // force the window to sync reload
          win.location.reload()

          cy
          .wait(800)
          .then(() => {
            expect(stub1).not.to.be.called
          })
          .log('queued timers are not called on unloaded windows')
          .window()
          .then((win) => {
            const stub2 = cy.stub()

            cy.pauseTimers(true)

            win.setTimeout(stub2, 10)

            cy
            .wait(100)
            .then(() => {
              expect(stub2).not.to.be.called
            })
            .reload()
            .then(() => {
              cy.pauseTimers(false)

              expect(stub2).not.to.be.called
            })
          })
        })
      },
      experimental: () => {
        cy.log('the browser should automatically cancel timers from unloaded windows')
        cy.window().then((win) => {
          Reflect.set(win, 'stub1', cy.stub().as('stub1'))
          Reflect.set(win, 'stub2', cy.stub().as('stub2'))
        })

        // we're setting setTimeout to 500ms because
        // there were times where the driver's webserver
        // was sending bytes after 200ms (TTFB) that caused
        // this test to be flaky.
        cy.window().evaluate((win: TimerWindow & { stub1: () => void }) => {
          win.setTimeout(win.stub1, 500)

          // force the window to sync reload
          win.location.reload()
        })

        cy.wait(800)
        cy.get('@stub1').should('not.be.called')
        cy.log('queued timers are not called on unloaded windows')
        cy.then(() => cy.pauseTimers(true))
        cy.window().evaluate((win: TimerWindow & { stub2: () => void }) => {
          win.setTimeout(win.stub2, 10)
        })

        cy.wait(100)
        cy.get('@stub2').should('not.be.called')
        cy.reload()
        cy.then(() => cy.pauseTimers(false))
        cy.get('@stub2').should('not.be.called')
      },
    })
  })
})
