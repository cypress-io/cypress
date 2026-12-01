// bench-tags: dom
import { Feature04 } from '../../src/features/Feature04'

describe('Feature04 · Booking scheduler', () => {
  beforeEach(() => {
    cy.mount(<Feature04 />)
  })

  it('lists the next seven days', () => {
    cy.get('[data-test=booking-day]').should('have.length', 7)
    cy.get('[data-test=booking-day]').first().should('have.text', 'Mon 2').and('have.attr', 'aria-pressed', 'true')
    cy.get('[data-test=booking-day]').last().should('have.text', 'Sun 8')
  })

  it('disables slots that are already booked', () => {
    cy.get('[data-test=booking-slot][data-id="09:00"]').should('be.disabled')
    cy.get('[data-test=booking-slot][data-id="13:30"]').should('be.disabled')
    cy.get('[data-test=booking-slot][data-id="10:30"]').should('be.enabled')
  })

  it('enables booking once a slot is picked', () => {
    cy.get('[data-test=booking-submit]').should('be.disabled')
    cy.get('[data-test=booking-slot][data-id="10:30"]').click().should('have.attr', 'aria-pressed', 'true')
    cy.get('[data-test=booking-submit]').should('be.enabled')
  })

  it('confirms a booking in the dialog', () => {
    cy.get('[data-test=booking-day][data-id="2026-11-03"]').click()
    cy.get('[data-test=booking-party]').select('4')
    cy.get('[data-test=booking-slot][data-id="10:30"]').click()
    cy.get('[data-test=booking-submit]').click()
    cy.get('[data-test=booking-modal]').should('be.visible')
    cy.get('[data-test=booking-summary]').should('have.text', 'Tuesday, November 3 at 10:30 for 4 guests')
    cy.get('[data-test=booking-confirm]').click()
    cy.get('[data-test=booking-modal]').should('not.exist')
    cy.get('[data-test=booking-confirmation]').should('have.text', 'Booked Tuesday, November 3 at 10:30')
    cy.get('[data-test=booking-slot][data-id="10:30"]').should('be.disabled')
  })

  it('keeps the slot free when the dialog is cancelled', () => {
    cy.get('[data-test=booking-slot][data-id="15:00"]').click()
    cy.get('[data-test=booking-submit]').click()
    cy.get('[data-test=booking-cancel]').click()
    cy.get('[data-test=booking-modal]').should('not.exist')
    cy.get('[data-test=booking-confirmation]').should('not.exist')
    cy.get('[data-test=booking-slot][data-id="15:00"]').should('be.enabled').and('have.attr', 'aria-pressed', 'true')
  })
})
