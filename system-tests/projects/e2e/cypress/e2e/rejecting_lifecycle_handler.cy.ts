const event = Cypress.expose('LIFECYCLE_EVENT')

Cypress.on(event, async () => {
  throw new Error(`handler on ${event} rejected`)
})

describe('rejecting lifecycle handler', () => {
  it('first test', () => {
    cy.wrap(true).should('be.true')
  })

  it('second test', () => {
    cy.wrap(true).should('be.true')
  })
})
