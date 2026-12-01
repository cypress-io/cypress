// bench-tags: dom
import { Feature03 } from '../../src/features/Feature03'

describe('Feature03 · Order table', () => {
  beforeEach(() => {
    cy.mount(<Feature03 />)
  })

  it('renders the first page of orders', () => {
    cy.get('[data-test=orders-row]').should('have.length', 5).first().should('have.attr', 'data-id', 'FH-1041')
    cy.get('[data-test=orders-page]').should('have.text', 'Page 1 of 3')
    cy.get('[data-test=orders-prev]').should('be.disabled')
  })

  it('sorts by total when the header is clicked', () => {
    cy.get('[data-test=orders-sort-total]').click()
    cy.get('[data-test=orders-header-total]').should('have.attr', 'aria-sort', 'ascending')
    cy.get('[data-test=orders-cell-total]').first().should('have.text', '$18.25')
    cy.get('[data-test=orders-sort-total]').click()
    cy.get('[data-test=orders-header-total]').should('have.attr', 'aria-sort', 'descending')
    cy.get('[data-test=orders-cell-total]').first().should('have.text', '$1,204.10')
  })

  it('filters by status', () => {
    cy.get('[data-test=orders-status]').select('Shipped')
    cy.get('[data-test=orders-row]').should('have.length', 4)
    cy.get('[data-test=orders-cell-status]').each(($status) => {
      expect($status).to.have.text('Shipped')
    })
    cy.get('[data-test=orders-page]').should('have.text', 'Page 1 of 1')
  })

  it('pages through the results', () => {
    cy.get('[data-test=orders-next]').click()
    cy.get('[data-test=orders-page]').should('have.text', 'Page 2 of 3')
    cy.get('[data-test=orders-row]').first().should('have.attr', 'data-id', 'FH-1046')
    cy.get('[data-test=orders-next]').click()
    cy.get('[data-test=orders-row]').should('have.length', 2)
    cy.get('[data-test=orders-next]').should('be.disabled')
    cy.get('[data-test=orders-prev]').click()
    cy.get('[data-test=orders-page]').should('have.text', 'Page 2 of 3')
  })

  it('sorts by placed date, newest first', () => {
    cy.get('[data-test=orders-sort-placed]').click()
    cy.get('[data-test=orders-sort-placed]').click()
    cy.get('[data-test=orders-header-placed]').should('have.attr', 'aria-sort', 'descending')
    cy.get('[data-test=orders-row]').first().should('have.attr', 'data-id', 'FH-1052')
    cy.get('[data-test=orders-cell-placed]').first().should('have.text', 'Oct 30, 2026')
  })
})
