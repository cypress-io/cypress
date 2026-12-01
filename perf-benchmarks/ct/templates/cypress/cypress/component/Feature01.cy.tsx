// bench-tags: typing, dom
import { Feature01 } from '../../src/features/Feature01'

describe('Feature01 · Customer directory', () => {
  beforeEach(() => {
    cy.mount(<Feature01 />)
  })

  it('renders every customer with a count', () => {
    cy.get('[data-test=customers-row]').should('have.length', 8)
    cy.get('[data-test=customers-count]').should('have.text', '8 customers')
  })

  it('filters by name as the user types', () => {
    cy.get('[data-test=customers-search]').type('okafor')
    cy.get('[data-test=customers-row]').should('have.length', 1).and('contain.text', 'Liam Okafor')
    cy.get('[data-test=customers-count]').should('have.text', '1 customer')
  })

  it('filters by plan', () => {
    cy.get('[data-test=customers-plan]').select('Enterprise')
    cy.get('[data-test=customers-row]').should('have.length', 3)
    cy.get('[data-test=customers-row-plan]').each(($plan) => {
      expect($plan).to.have.text('Enterprise')
    })
  })

  it('shows an empty state when nothing matches', () => {
    cy.get('[data-test=customers-search]').type('Zanzibar')
    cy.get('[data-test=customers-row]').should('not.exist')
    cy.get('[data-test=customers-empty]').should('have.text', 'No customers match “Zanzibar”.')
  })

  it('opens the details of the selected customer', () => {
    cy.get('[data-test=customers-row][data-id=c-1005]').click()
    cy.get('[data-test=customers-detail]').within(() => {
      cy.get('[data-test=customers-detail-name]').should('have.text', 'Priya Raman')
      cy.contains('dd', 'priya.raman@example.com')
      cy.contains('dd', 'Enterprise · 320 seats')
      cy.contains('Customer since June 30, 2022')
    })
    cy.get('[data-test=customers-detail-close]').click()
    cy.get('[data-test=customers-detail]').should('not.exist')
  })
})
