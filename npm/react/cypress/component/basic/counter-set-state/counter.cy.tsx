import React from 'react'
import { mount } from '@cypress/react'
import { Counter } from './counter'

describe('Counter', () => {
  it('counts clicks', () => {
    mount(<Counter />)
    cy.contains('count: 0').click()
    cy.contains('count: 1').click()
    cy.contains('count: 2')
  })
})

describe('Counter mounted before each test', () => {
  beforeEach(() => {
    mount(<Counter />)
  })

  it('goes to 3', () => {
    cy.contains('count: 0')
    cy.contains('count:').click()
    cy.contains('count:').click()
    cy.contains('count:').click()
    cy.contains('count: 3')
  })
})
