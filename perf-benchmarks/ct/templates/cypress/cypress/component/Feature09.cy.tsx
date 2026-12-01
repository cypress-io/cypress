// bench-tags: dom
import { Feature09 } from '../../src/features/Feature09'

describe('Feature09 · Notification center', () => {
  beforeEach(() => {
    cy.mount(<Feature09 />)
  })

  it('shows the unread count', () => {
    cy.get('[data-test=notifications-unread-badge]').should('have.text', '3')
    cy.get('[data-test=notifications-item]').should('have.length', 7)
    cy.get('[data-test=notifications-tab][data-id=unread]').should('have.text', 'Unread (3)')
    cy.get('[data-test=notifications-item][data-id=n1] [data-test=notifications-time]').should('have.text', '2 hours ago')
  })

  it('filters to unread notifications', () => {
    cy.get('[data-test=notifications-tab][data-id=unread]').click().should('have.attr', 'aria-selected', 'true')
    cy.get('[data-test=notifications-item]').should('have.length', 3)
    cy.get('[data-test=notifications-tab][data-id=all]').should('have.attr', 'aria-selected', 'false')
  })

  it('marks a single notification as read', () => {
    cy.get('[data-test=notifications-item][data-id=n1] [data-test=notifications-mark-read]').click()
    cy.get('[data-test=notifications-unread-badge]').should('have.text', '2')
    cy.get('[data-test=notifications-item][data-id=n1] [data-test=notifications-mark-read]').should('not.exist')
  })

  it('marks everything as read', () => {
    cy.get('[data-test=notifications-mark-all]').click()
    cy.get('[data-test=notifications-unread-badge]').should('not.exist')
    cy.get('[data-test=notifications-mark-all]').should('be.disabled')
    cy.get('[data-test=notifications-tab][data-id=unread]').click()
    cy.get('[data-test=notifications-empty]').should('have.text', 'You’re all caught up')
  })

  it('dismisses a notification', () => {
    cy.get('[data-test=notifications-item][data-id=n5] [data-test=notifications-dismiss]').click()
    cy.get('[data-test=notifications-item]').should('have.length', 6)
    cy.get('[data-test=notifications-item][data-id=n5]').should('not.exist')
    cy.get('[data-test=notifications-tab][data-id=all]').should('have.text', 'All (6)')
  })
})
