import React from 'react'
import { mount } from '@cypress/react'
import Counter from './counter'

describe('Counter using hooks', () => {
  it('works', () => {
    mount(<Counter />)
    cy.contains('You clicked 0 times')
    cy.contains('Click me').click()
    cy.contains('Click me').click()
    cy.contains('Click me').click()

    cy.contains('You clicked 3 times')
  })
})
