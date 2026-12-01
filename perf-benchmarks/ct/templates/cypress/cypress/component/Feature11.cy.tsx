// bench-tags: typing, dom
import { Feature11 } from '../../src/features/Feature11'

const reply = 'We are shipping a replacement pole today.'

describe('Feature11 · Support ticket', () => {
  beforeEach(() => {
    cy.mount(<Feature11 />)
  })

  it('renders the conversation history', () => {
    cy.get('[data-test=ticket-message]').should('have.length', 3)
    cy.get('[data-test=ticket-message-author]').first().should('have.text', 'Grace Adeyemi')
    cy.get('[data-test=ticket-message-time]').last().should('have.text', '3 hours ago')
    cy.get('[data-test=ticket-priority]').should('have.text', 'High')
  })

  it('counts characters as the agent types', () => {
    cy.get('[data-test=ticket-counter]').should('have.text', '0 / 280')
    cy.get('[data-test=ticket-reply]').type(reply)
    cy.get('[data-test=ticket-counter]').should('have.text', `${reply.length} / 280`)
  })

  it('sends a reply', () => {
    cy.get('[data-test=ticket-send]').should('be.disabled')
    cy.get('[data-test=ticket-reply]').type(reply)
    cy.get('[data-test=ticket-send]').click()
    cy.get('[data-test=ticket-message]').should('have.length', 4).last().within(() => {
      cy.get('[data-test=ticket-message-author]').should('have.text', 'Morgan Reyes')
      cy.get('[data-test=ticket-message-body]').should('have.text', reply)
      cy.get('[data-test=ticket-message-time]').should('have.text', 'just now')
    })
    cy.get('[data-test=ticket-reply]').should('have.value', '')
    cy.get('[data-test=ticket-counter]').should('have.text', '0 / 280')
  })

  it('marks a reply as an internal note', () => {
    cy.get('[data-test=ticket-internal]').check()
    cy.get('[data-test=ticket-reply]').type('Order FH-1041 confirmed; warranty covers the pole.')
    cy.get('[data-test=ticket-send]').click()
    cy.get('[data-test=ticket-message]').last().find('[data-test=ticket-message-internal]').should('have.text', 'Internal note')
    cy.get('[data-test=ticket-internal]').should('not.be.checked')
  })

  it('locks the reply box when the ticket is resolved', () => {
    cy.get('[data-test=ticket-status]').select('Resolved')
    cy.get('[data-test=ticket-reply]').should('be.disabled')
    cy.get('[data-test=ticket-locked]').should('have.text', 'This ticket is resolved. Reopen it to reply.')
    cy.get('[data-test=ticket-status]').select('Open')
    cy.get('[data-test=ticket-reply]').should('be.enabled')
    cy.get('[data-test=ticket-locked]').should('not.exist')
  })
})
