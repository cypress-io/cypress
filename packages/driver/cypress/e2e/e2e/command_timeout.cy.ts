import { byDriver } from '../../support/driver'

declare global {
  namespace Cypress {
    interface Chainable {
      runnableTimerIsRunning(): Chainable<boolean>
    }
  }
}

Cypress.Commands.add('runnableTimerIsRunning', () => {
  return cy.wrap(Boolean(cy.state('runnable').timer))
})

describe('runnable timer during commands', () => {
  it('is running during the first command of the test body', () => {
    cy.runnableTimerIsRunning().should('be.true')
  })

  it('is running during a command after one that handles its own timeout', () => {
    cy.wrap(1)
    cy.runnableTimerIsRunning().should('be.true')
  })

  describe('in a hook', () => {
    const timerIsRunning: boolean[] = []

    beforeEach(() => {
      cy.runnableTimerIsRunning().then((isRunning) => {
        timerIsRunning.push(isRunning)
      })

      cy.wrap(1)
      cy.runnableTimerIsRunning().then((isRunning) => {
        timerIsRunning.push(isRunning)
      })
    })

    it('is running during the first command and after one that handles its own timeout', () => {
      expect(timerIsRunning).to.deep.eq([true, true])
    })
  })

  it('does not time out the test while the page it navigated to loads', { defaultCommandTimeout: 500 }, () => {
    cy.visit('/fixtures/generic.html')
    byDriver({
      legacy: () => {
        cy.window().then((win) => {
          win.location.href = 'http://localhost:3500/timeout?ms=1500'
        })
      },
      experimental: () => {
        cy.evaluate(() => {
          window.location.href = 'http://localhost:3500/timeout?ms=1500'
        })
      },
    })
  })
})
