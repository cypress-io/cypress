// bench-tags: dom
import { Feature12 } from '../../src/features/Feature12'

const stat = (id: string) => `[data-test=analytics-stat][data-id=${id}]`

describe('Feature12 · Analytics dashboard', () => {
  beforeEach(() => {
    cy.mount(<Feature12 />)
  })

  it('shows the last 7 days by default', () => {
    cy.get(`${stat('visitors')} [data-test=analytics-stat-value]`).should('have.text', '9,184')
    cy.get(`${stat('revenue')} [data-test=analytics-stat-value]`).should('have.text', '$14,660.00')
    cy.get('[data-test=analytics-bar]').should('have.length', 7)
  })

  it('updates the totals for the last 30 days', () => {
    cy.get('[data-test=analytics-range]').select('Last 30 days')
    cy.get(`${stat('visitors')} [data-test=analytics-stat-value]`).should('have.text', '41,795')
    cy.get(`${stat('revenue')} [data-test=analytics-stat-value]`).should('have.text', '$64,268.00')
    cy.get('[data-test=analytics-bar]').should('have.length', 30)
  })

  it('compares against the previous period', () => {
    cy.get('[data-test=analytics-stat-delta]').should('not.exist')
    cy.get('[data-test=analytics-compare]').check()
    cy.get(`${stat('visitors')} [data-test=analytics-stat-delta]`).should('have.text', '−9.7%')
    cy.get(`${stat('conversions')} [data-test=analytics-stat-delta]`).should('have.text', '−3.7%')
  })

  it('switches the chart metric', () => {
    cy.get('[data-test=analytics-metric][data-id=revenue]').click().should('have.attr', 'aria-pressed', 'true')
    cy.get('[data-test=analytics-metric][data-id=visitors]').should('have.attr', 'aria-pressed', 'false')
    cy.get('[data-test=analytics-chart-label]').should('have.text', 'Daily revenue')
    cy.get('[data-test=analytics-bar]').last().should('have.attr', 'aria-label', 'Oct 31: $2,548.00')
  })

  it('expands the top pages section', () => {
    cy.get('[data-test=analytics-top-pages]').should('not.exist')
    cy.get('[data-test=analytics-top-pages-toggle]').click().should('have.attr', 'aria-expanded', 'true')
    cy.get('[data-test=analytics-page-row]').should('have.length', 5).first().should('contain.text', 'Summit Ridge Shell Jacket')
    cy.get('[data-test=analytics-top-pages-toggle]').click()
    cy.get('[data-test=analytics-top-pages]').should('not.exist')
  })
})
