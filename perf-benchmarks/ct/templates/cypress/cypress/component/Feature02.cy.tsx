// bench-tags: typing, dom
import { Feature02 } from '../../src/features/Feature02'

describe('Feature02 · Invoice editor', () => {
  beforeEach(() => {
    cy.mount(<Feature02 />)
  })

  it('shows the starting line items and totals', () => {
    cy.get('[data-test=invoice-line]').should('have.length', 2)
    cy.get('[data-test=invoice-subtotal]').should('have.text', '$1,380.00')
    cy.get('[data-test=invoice-tax]').should('have.text', '$113.85')
    cy.get('[data-test=invoice-total]').should('have.text', '$1,493.85')
  })

  it('recalculates when a quantity changes', () => {
    cy.get('[data-test=invoice-line][data-id=line-1]').within(() => {
      cy.get('[data-test=invoice-line-quantity]').clear().type('3')
      cy.get('[data-test=invoice-line-total]').should('have.text', '$1,350.00')
    })
    cy.get('[data-test=invoice-subtotal]').should('have.text', '$1,830.00')
  })

  it('adds a new line item', () => {
    cy.get('[data-test=invoice-add-line]').click()
    cy.get('[data-test=invoice-line]').should('have.length', 3).last().within(() => {
      cy.get('[data-test=invoice-line-description]').type('Photography licence')
      cy.get('[data-test=invoice-line-price]').type('125')
      cy.get('[data-test=invoice-line-total]').should('have.text', '$125.00')
    })
    cy.get('[data-test=invoice-subtotal]').should('have.text', '$1,505.00')
  })

  it('removes a line item', () => {
    cy.get('[data-test=invoice-line][data-id=line-1] [data-test=invoice-line-remove]').click()
    cy.get('[data-test=invoice-line]').should('have.length', 1)
    cy.get('[data-test=invoice-subtotal]').should('have.text', '$480.00')
  })

  it('applies the selected tax rate and payment terms', () => {
    cy.get('[data-test=invoice-due]').should('have.text', 'Due December 1, 2026')
    cy.get('[data-test=invoice-tax-rate]').select('VAT (20%)')
    cy.get('[data-test=invoice-tax]').should('have.text', '$276.00')
    cy.get('[data-test=invoice-total]').should('have.text', '$1,656.00')
    cy.get('[data-test=invoice-terms]').select('Net 60')
    cy.get('[data-test=invoice-due]').should('have.text', 'Due December 31, 2026')
  })
})
