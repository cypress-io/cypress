import ButtonCounter from './ButtonCounter.vue'
import { mount } from '@cypress/vue'

describe('ButtonCounter', () => {
  beforeEach(() => {
    mount(ButtonCounter)
  })

  it('starts with zero', () => {
    cy.contains('button', '0')
  })

  it('increments the counter on click', () => {
    cy.get('button').click()
    cy.get('button').click()
    cy.get('button').click()
    cy.get('button').contains('3')
  })

  it('emits "increment" event on click', () => {
    cy.get('button').click()
    cy.get('button').click()
    cy.then(() => {
      cy.wrap(Cypress.vueWrapper.emitted()).should('have.property', 'increment')
    })
  })
})
