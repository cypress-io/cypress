// bench-tags: typing, dom
import { Feature06 } from '../../src/features/Feature06'

function fillAccountStep () {
  cy.get('[data-test=signup-name]').type('Ava Thompson')
  cy.get('[data-test=signup-email]').type('ava.thompson@example.com')
  cy.get('[data-test=signup-password]').type('Fernhill!2024')
}

describe('Feature06 · Signup wizard', () => {
  it('shows errors when the first step is empty', () => {
    cy.mount(<Feature06 />)
    cy.get('[data-test=signup-next]').click()
    cy.get('[data-test=signup-error-name]').should('have.text', 'Enter your full name')
    cy.get('[data-test=signup-error-email]').should('have.text', 'Enter your work email')
    cy.get('[data-test=signup-error-password]').should('have.text', 'Use at least 8 characters')
    cy.get('[data-test=signup-step]').should('have.text', 'Step 1 of 3 · Account')
  })

  it('rejects an invalid email address', () => {
    cy.mount(<Feature06 />)
    cy.get('[data-test=signup-name]').type('Ava Thompson')
    cy.get('[data-test=signup-email]').type('ava.thompson@example')
    cy.get('[data-test=signup-password]').type('Fernhill!2024')
    cy.get('[data-test=signup-next]').click()
    cy.get('[data-test=signup-error-email]').should('have.text', 'Enter a valid email address')
    cy.get('[data-test=signup-error-name]').should('not.exist')
  })

  it('moves to the workspace step with valid details', () => {
    cy.mount(<Feature06 />)
    fillAccountStep()
    cy.get('[data-test=signup-next]').click()
    cy.get('[data-test=signup-step]').should('have.text', 'Step 2 of 3 · Workspace')
    cy.get('[data-test=signup-company]').should('be.visible')
  })

  it('keeps what was entered when going back', () => {
    cy.mount(<Feature06 />)
    fillAccountStep()
    cy.get('[data-test=signup-next]').click()
    cy.get('[data-test=signup-company]').type('Fernhill Outfitters')
    cy.get('[data-test=signup-back]').click()
    cy.get('[data-test=signup-name]').should('have.value', 'Ava Thompson')
    cy.get('[data-test=signup-next]').click()
    cy.get('[data-test=signup-company]').should('have.value', 'Fernhill Outfitters')
  })

  it('reviews the details and creates the account', () => {
    cy.mount(<Feature06 onComplete={cy.stub().as('onComplete')} />)
    fillAccountStep()
    cy.get('[data-test=signup-next]').click()
    cy.get('[data-test=signup-company]').type('Fernhill Outfitters')
    cy.get('[data-test=signup-team-size]').select('11–50')
    cy.get('[data-test=signup-next]').click()
    cy.get('[data-test=signup-review]').should('contain.text', 'ava.thompson@example.com').and('contain.text', '11–50')
    cy.get('[data-test=signup-submit]').should('be.disabled')
    cy.get('[data-test=signup-terms]').check()
    cy.get('[data-test=signup-submit]').click()
    cy.get('[data-test=signup-done]').should('contain.text', 'Welcome aboard, Ava!')
    cy.get('@onComplete').should('have.been.calledOnceWith', {
      name: 'Ava Thompson',
      email: 'ava.thompson@example.com',
      company: 'Fernhill Outfitters',
      teamSize: '11–50',
      role: 'Engineering',
    })
  })
})
