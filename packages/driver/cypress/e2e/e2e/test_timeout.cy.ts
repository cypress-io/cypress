import { byDriver, isExperimentalDriver } from '../../support/driver'

describe('testTimeout', () => {
  const collectLogs = () => {
    const logs: Cypress.Log[] = []

    cy.on('log:added', (attrs, log) => {
      logs.push(log)
    })

    return logs
  }

  it('fails the running command the way a command timeout does', { testTimeout: 200 }, () => {
    const logs = collectLogs()

    cy.on('fail', (err) => {
      const waitLog = logs.find((log) => log.get('name') === 'wait')

      expect(err.message).to.include('ran longer than `testTimeout` (`200ms`)')
      expect(waitLog?.get('state')).to.eq('failed')
      expect(waitLog?.get('error')).to.eq(err)
    })

    // eslint-disable-next-line cypress/no-unnecessary-waiting -- the wait has to outlast testTimeout to be the command the limit fails
    cy.wait(1000)
  })

  it('fails a command still waiting for the page to settle', { testTimeout: 200, pageLoadTimeout: 2000 }, () => {
    const logs = collectLogs()

    cy.on('fail', (err) => {
      const wrapLog = logs.find((log) => log.get('name') === 'wrap')

      expect(err.message).to.include('ran longer than `testTimeout` (`200ms`)')
      expect(wrapLog?.get('state')).to.eq('failed')
      expect(wrapLog?.get('error')).to.eq(err)
    })

    cy.then(() => {
      cy.isStable(false, 'beforeunload')
    })

    cy.wrap(null)
  })

  it('fails the test when the limit passes while the page settles after the last command', { testTimeout: 200, pageLoadTimeout: 2000 }, () => {
    const logs = collectLogs()

    cy.on('fail', (err) => {
      const errorLog = logs.find((log) => log.get('error') === err)

      expect(err.message).to.include('ran longer than `testTimeout` (`200ms`)')
      expect(errorLog?.get('state')).to.eq('failed')
    })

    cy.then(() => {
      cy.isStable(false, 'beforeunload')
    })
  })

  describe('with cy.session()', () => {
    const sessionId = 'test-timeout-validation'
    let validationMs = 0

    // cy.session() rejects a cached session whose setup or validate source
    // changed, so both tests pass the same functions.
    const setup = () => {}
    const validate = () => {
      // eslint-disable-next-line cypress/no-unnecessary-waiting -- validation has to outlast testTimeout for the limit to pass during it
      cy.wait(validationMs)
    }

    before(async () => {
      await Cypress.session.clearAllSavedSessions()
    })

    it('creates the session for the next test to restore', () => {
      cy.session(sessionId, setup, { validate })
    })

    it('fails the test when the limit passes while validating a restored session', { testTimeout: 1000 }, () => {
      validationMs = 2000

      const logs = collectLogs()

      cy.on('fail', (err) => {
        const sessionLog = logs.find((log) => log.get('sessionInfo')?.id === sessionId)
        const validateLog = logs.find((log) => log.get('displayName') === 'Validate session')

        expect(err.message).to.include('ran longer than `testTimeout` (`1000ms`)')
        expect(err.message).not.to.include('This error occurred while validating')
        expect(sessionLog?.get('state')).to.eq('failed')
        expect(validateLog?.get('state')).to.eq('failed')
      })

      cy.session(sessionId, setup, { validate })

      // Only reached if cy.session() recovers from the time limit and recreates
      // the session
      cy.then(() => {
        throw new Error('testTimeout should have failed the test while cy.session() validated the restored session')
      })
    })
  })

  describe('with cy.origin()', { browser: '!webkit' }, () => {
    const lateMessage = 'ran in cy.origin() after its command was canceled'
    const lateLogs: string[] = []

    // Listens on Cypress rather than cy so it keeps hearing the spec bridge's
    // logs after the test that ran cy.origin() has ended.
    const onLogAdded = (attrs) => {
      if (attrs.message === lateMessage) {
        lateLogs.push(attrs.message)
      }
    }

    before(() => {
      Cypress.on('log:added', onLogAdded)
    })

    after(() => {
      Cypress.removeListener('log:added', onLogAdded)
    })

    // The experimental driver has no cy.origin(), so it runs the callback's commands in place
    // against the cross-origin AUT
    const runSlowOriginCallback = (waitMs: number) => {
      cy.visit('/fixtures/primary-origin.html')
      cy.get('a[data-cy="cross-origin-secondary-link"]').click()

      byDriver({
        legacy: () => {
          cy.origin('http://www.foobar.com:3500', { args: { waitMs, lateMessage } }, ({ waitMs, lateMessage }) => {
            cy.wait(waitMs)
            cy.log(lateMessage)
          })
        },
        experimental: () => {
          cy.wait(waitMs)
          cy.log(lateMessage)
        },
      })
    }

    it('stops the clock while cy.pause() holds the cy.origin() callback', { testTimeout: 4000 }, () => {
      let resumed = false

      byDriver({
        legacy: () => {
          // Resumes after the limit, the way the reporter's Resume button does
          Cypress.primaryOriginCommunicator.once('paused', ({ origin }) => {
            setTimeout(() => {
              resumed = true
              Cypress.primaryOriginCommunicator.toSpecBridge(origin, 'resume:all')
              Cypress.emit('resume:all')
            }, 5000)
          })

          cy.visit('/fixtures/primary-origin.html')
          cy.get('a[data-cy="cross-origin-secondary-link"]').click()

          cy.origin('http://www.foobar.com:3500', () => {
            // cy.pause() does nothing in `cypress run` unless the run is interactive
            // @ts-expect-error - isInteractive is read-only to users, but the driver tests need it
            Cypress.config('isInteractive', true)

            cy.pause()
          })
        },
        experimental: () => {
          const isInteractive = Cypress.config('isInteractive')

          // Resumes after the limit, the way the reporter's Resume button does
          Cypress.once('paused', () => {
            setTimeout(() => {
              resumed = true
              Cypress.emit('resume:all')
            }, 5000)
          })

          cy.visit('/fixtures/primary-origin.html')
          cy.get('a[data-cy="cross-origin-secondary-link"]').click()

          cy.then(() => {
            // cy.pause() does nothing in `cypress run` unless the run is interactive
            // @ts-expect-error - isInteractive is read-only to users, but the driver tests need it
            Cypress.config('isInteractive', true)
          })

          cy.pause()

          cy.then(() => {
            // @ts-expect-error - isInteractive is read-only to users, but the driver tests need it
            Cypress.config('isInteractive', isInteractive)
          })
        },
      })

      cy.then(() => {
        expect(resumed).to.be.true
      })
    })

    it('fails cy.origin() when the limit passes during its callback', { testTimeout: 2000 }, () => {
      const logs = collectLogs()

      cy.on('fail', (err) => {
        const originLog = logs.find((log) => log.get('name') === (isExperimentalDriver() ? 'wait' : 'origin'))

        expect(err.message).to.include('ran longer than `testTimeout` (`2000ms`)')
        expect(originLog?.get('state')).to.eq('failed')
        expect(originLog?.get('error')).to.eq(err)
      })

      runSlowOriginCallback(3000)
    })

    // Checks for the cy.log() left in the previous test's callback. If the spec
    // bridge wasn't told to stop, it runs during this test and onLogAdded
    // records it.
    it('stops the commands left in the cy.origin() callback', () => {
      // eslint-disable-next-line cypress/no-unnecessary-waiting -- has to outlast the wait in the callback above for its next command to have run
      cy.wait(3000)

      cy.then(() => {
        expect(lateLogs).to.be.empty
      })
    })

    // The reporter's Stop button calls Cypress.stop(), which cancels the
    // command queue through cy.stop()
    // eslint-disable-next-line mocha/handle-done-callback -- the listener calls done once the event it waits for arrives
    it('stops the commands left in the cy.origin() callback when the run is stopped', (done) => {
      lateLogs.length = 0

      // Stops once the spec bridge reports the wait in the callback, which
      // means the callback is running
      const onWaitStarted = (attrs) => {
        if (attrs.name !== 'wait') return

        Cypress.removeListener('log:added', onWaitStarted)
        Cypress.cy.stop()

        // Long enough for the wait in the callback to finish and its next
        // command to run
        setTimeout(() => {
          try {
            expect(lateLogs).to.be.empty
            done()
          } catch (err) {
            done(err)
          }
        }, 3000)
      }

      Cypress.on('log:added', onWaitStarted)

      runSlowOriginCallback(2000)
    })
  })

  it('leaves a test without a limit to run as long as it takes', () => {
    expect(Cypress.config('testTimeout')).to.eq(0)

    // eslint-disable-next-line cypress/no-unnecessary-waiting -- the test has to take time for a limit to cut it short
    cy.wait(300)
  })

  describe('with defaultCommandTimeout', () => {
    const appendLater = (id: string, ms: number) => {
      byDriver({
        legacy: () => {
          cy.document().then((doc) => {
            setTimeout(() => {
              const el = doc.createElement('div')

              el.id = id
              doc.body.append(el)
            }, ms)
          })
        },
        experimental: () => {
          cy.evaluate({ args: { id, ms } }, ({ id, ms }) => {
            setTimeout(() => {
              const el = document.createElement('div')

              el.id = id
              document.body.append(el)
            }, ms)
          })
        },
      })
    }

    it('fails a command with its own timeout when that comes first', { defaultCommandTimeout: 200, testTimeout: 2000 }, () => {
      cy.on('fail', (err) => {
        expect(err.message).to.include('Timed out retrying after 200ms')
        expect(err.message).not.to.include('testTimeout')
      })

      cy.get('#never-added')
    })

    it('fails a command with testTimeout when that comes first', { defaultCommandTimeout: 2000, testTimeout: 200 }, () => {
      cy.on('fail', (err) => {
        expect(err.message).to.include('ran longer than `testTimeout` (`200ms`)')
        expect(err.message).not.to.include('Timed out retrying')
      })

      cy.get('#never-added')
    })

    // Each command's own timeout starts over when it begins, but testTimeout
    // keeps counting across commands.
    it('fails once commands that each finish within defaultCommandTimeout add up past testTimeout', { defaultCommandTimeout: 1500, testTimeout: 1000 }, () => {
      const found: string[] = []

      cy.on('fail', (err) => {
        expect(err.message).to.include('ran longer than `testTimeout` (`1000ms`)')
        expect(found).to.deep.eq(['first', 'second'])
      })

      for (const id of ['first', 'second', 'third']) {
        appendLater(id, 400)
        cy.get(`#${id}`).then(() => {
          found.push(id)
        })
      }

      cy.then(() => {
        throw new Error('testTimeout should have failed the test before every element was found')
      })
    })
  })
})
