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

describe('command timeout for the first commands of a test', () => {
  it('is running during the first command of the test body', () => {
    cy.runnableTimerIsRunning().should('be.true')
  })

  describe('in the first hook', () => {
    let timerIsRunning: boolean

    beforeEach(() => {
      cy.runnableTimerIsRunning().then((isRunning) => {
        timerIsRunning = isRunning
      })
    })

    it('is running during the first command of the hook', () => {
      expect(timerIsRunning).to.be.true
    })
  })
})

// eslint-disable-next-line mocha/no-exports -- exports nothing: it makes TypeScript and webpack treat this spec as a module
export {}
