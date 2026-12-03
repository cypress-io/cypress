// eslint-disable-next-line mocha/no-exports -- exports nothing: it makes TypeScript and webpack treat this spec as a module
export {}

// @ts-expect-error - custom command names are not in the Chainable types
Cypress.Commands.add('runnableTimerIsRunning', () => {
  return Promise.resolve(Boolean(cy.state('runnable').timer))
})

describe('command timeout for the first commands of a test', () => {
  it('is running during the first command of the test body', () => {
    // @ts-expect-error - custom command names are not in the Chainable types
    cy.runnableTimerIsRunning().should('be.true')
  })

  describe('in the first hook', () => {
    let timerIsRunning: boolean

    beforeEach(() => {
      // @ts-expect-error - custom command names are not in the Chainable types
      cy.runnableTimerIsRunning().then((isRunning: boolean) => {
        timerIsRunning = isRunning
      })
    })

    it('is running during the first command of the hook', () => {
      expect(timerIsRunning).to.be.true
    })
  })
})
