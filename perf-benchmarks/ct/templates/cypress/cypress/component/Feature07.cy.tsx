// bench-tags: typing, dom
import { Feature07 } from '../../src/features/Feature07'

const column = (id: string) => `[data-test=board-column][data-id=${id}]`

describe('Feature07 · Project board', () => {
  beforeEach(() => {
    cy.mount(<Feature07 />)
  })

  it('renders each column with its card count', () => {
    cy.get(`${column('todo')} [data-test=board-count]`).should('have.text', '3')
    cy.get(`${column('doing')} [data-test=board-count]`).should('have.text', '2')
    cy.get(`${column('done')} [data-test=board-count]`).should('have.text', '1')
  })

  it('moves a card to the next column', () => {
    cy.get('[data-test=board-card][data-id=t1] [data-test=board-card-forward]').click()
    cy.get(`${column('doing')} [data-test=board-card][data-id=t1]`).should('exist')
    cy.get(`${column('todo')} [data-test=board-count]`).should('have.text', '2')
    cy.get(`${column('doing')} [data-test=board-count]`).should('have.text', '3')
  })

  it('moves a card back', () => {
    cy.get('[data-test=board-card][data-id=t6] [data-test=board-card-back]').click()
    cy.get(`${column('doing')} [data-test=board-card][data-id=t6]`).should('contain.text', 'Launch referral program')
    cy.get(`${column('done')} [data-test=board-count]`).should('have.text', '0')
  })

  it('adds a card to To do', () => {
    cy.get('[data-test=board-add]').should('be.disabled')
    cy.get('[data-test=board-new-title]').type('Plan winter clearance sale')
    cy.get('[data-test=board-add]').click()
    cy.get(`${column('todo')} [data-test=board-card]`).should('have.length', 4).last().should('contain.text', 'Plan winter clearance sale')
    cy.get('[data-test=board-new-title]').should('have.value', '')
  })

  it('enforces the in-progress limit', () => {
    cy.get('[data-test=board-wip]').should('not.exist')
    cy.get('[data-test=board-card][data-id=t1] [data-test=board-card-forward]').click()
    cy.get('[data-test=board-wip]').should('have.text', 'In progress is at its limit (3)')
    cy.get('[data-test=board-card][data-id=t2] [data-test=board-card-forward]').should('be.disabled')
  })
})
