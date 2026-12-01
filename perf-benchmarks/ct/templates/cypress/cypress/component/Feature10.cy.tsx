// bench-tags: typing, dom
import { Feature10 } from '../../src/features/Feature10'

describe('Feature10 · Expense tracker', () => {
  beforeEach(() => {
    cy.mount(<Feature10 />)
  })

  it('lists the expenses with the monthly total', () => {
    cy.get('[data-test=expenses-row]').should('have.length', 4)
    cy.get('[data-test=expenses-total]').should('have.text', '$1,369.58')
    cy.get('[data-test=expenses-remaining]').should('have.text', '$130.42 left of $1,500.00')
  })

  it('adds an expense', () => {
    cy.get('[data-test=expenses-description]').type('Printer toner')
    cy.get('[data-test=expenses-amount]').type('48.99')
    cy.get('[data-test=expenses-category]').select('Office')
    cy.get('[data-test=expenses-add]').click()
    cy.get('[data-test=expenses-row]').should('have.length', 5).last().should('contain.text', 'Printer toner').and('contain.text', 'Sun, Nov 15')
    cy.get('[data-test=expenses-total]').should('have.text', '$1,418.57')
    cy.get('[data-test=expenses-description]').should('have.value', '')
  })

  it('requires a positive amount', () => {
    cy.get('[data-test=expenses-description]').type('Courier fees')
    cy.get('[data-test=expenses-amount]').type('0')
    cy.get('[data-test=expenses-add]').click()
    cy.get('[data-test=expenses-error]').should('have.text', 'Enter an amount greater than zero')
    cy.get('[data-test=expenses-row]').should('have.length', 4)
  })

  it('filters the list by category', () => {
    cy.get('[data-test=expenses-filter]').select('Travel')
    cy.get('[data-test=expenses-row]').should('have.length', 1).and('contain.text', 'Flights to Denver')
    cy.get('[data-test=expenses-filter-total]').should('have.text', '$312.18')
  })

  it('warns when the month goes over budget', () => {
    cy.get('[data-test=expenses-description]').type('Conference tickets')
    cy.get('[data-test=expenses-amount]').type('400')
    cy.get('[data-test=expenses-add]').click()
    cy.get('[data-test=expenses-over]').should('have.text', 'Over budget by $269.58')
    cy.get('[data-test=expenses-row][data-id=e1] [data-test=expenses-delete]').click()
    cy.get('[data-test=expenses-over]').should('not.exist')
    cy.get('[data-test=expenses-remaining]').should('have.text', '$380.42 left of $1,500.00')
  })
})
