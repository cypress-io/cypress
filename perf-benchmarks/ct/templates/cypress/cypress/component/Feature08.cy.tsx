// bench-tags: typing, dom
import { Feature08 } from '../../src/features/Feature08'

describe('Feature08 · Inventory manager', () => {
  beforeEach(() => {
    cy.mount(<Feature08 />)
  })

  it('flags products that are low on stock', () => {
    cy.get('[data-test=inventory-row]').should('have.length', 5)
    cy.get('[data-test=inventory-low-count]').should('have.text', '2 items low on stock')
    cy.get('[data-test=inventory-row][data-id=SB-1180] [data-test=inventory-low]').should('be.visible')
    cy.get('[data-test=inventory-row][data-id=TR-2041] [data-test=inventory-low]').should('not.exist')
  })

  it('opens and closes the add-product dialog', () => {
    cy.get('[data-test=inventory-open-add]').click()
    cy.get('[data-test=inventory-modal]').should('be.visible').and('have.attr', 'role', 'dialog')
    cy.get('[data-test=inventory-cancel]').click()
    cy.get('[data-test=inventory-modal]').should('not.exist')
  })

  it('validates the SKU format', () => {
    cy.get('[data-test=inventory-open-add]').click()
    cy.get('[data-test=inventory-name]').type('Canyon Rain Shell')
    cy.get('[data-test=inventory-sku]').type('canyon-1')
    cy.get('[data-test=inventory-save]').click()
    cy.get('[data-test=inventory-error-sku]').should('have.text', 'Use the format ABC-1234')
    cy.get('[data-test=inventory-modal]').should('be.visible')
  })

  it('adds a product from the dialog', () => {
    cy.get('[data-test=inventory-open-add]').click()
    cy.get('[data-test=inventory-name]').type('Canyon Rain Shell')
    cy.get('[data-test=inventory-sku]').type('JK-5520')
    cy.get('[data-test=inventory-category]').select('Jackets')
    cy.get('[data-test=inventory-stock-input]').type('2')
    cy.get('[data-test=inventory-price]').type('219')
    cy.get('[data-test=inventory-save]').click()
    cy.get('[data-test=inventory-modal]').should('not.exist')
    cy.get('[data-test=inventory-row]').should('have.length', 6)
    cy.get('[data-test=inventory-row][data-id=JK-5520]').should('contain.text', 'Canyon Rain Shell').find('[data-test=inventory-low]').should('exist')
    cy.get('[data-test=inventory-low-count]').should('have.text', '3 items low on stock')
  })

  it('restocks an item with the stepper', () => {
    cy.get('[data-test=inventory-row][data-id=AC-0457]').within(() => {
      cy.get('[data-test=inventory-increment]').click()
      cy.get('[data-test=inventory-stock]').should('have.text', '5')
      cy.get('[data-test=inventory-low]').should('not.exist')
    })
    cy.get('[data-test=inventory-low-count]').should('have.text', '1 item low on stock')
  })
})
