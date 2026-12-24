import { Transpiled } from './transpiled'
import React from 'react'
import { mount } from '@cypress/react'

describe('Transpiled', () => {
  it('counts clicks', () => {
    mount(<Transpiled />)
    cy.contains('count: 0').click()
    cy.contains('count: 1').click()
    cy.contains('count: 2')
  })

  it('counts clicks 2', () => {
    mount(<Transpiled />)
    cy.contains('count: 0').click()
    cy.contains('count: 1').click()
    cy.contains('count: 2')
  })
})

describe('Counter mounted before each test', () => {
  beforeEach(() => {
    mount(<Transpiled />)
  })

  it('goes to 3', () => {
    cy.contains('count: 0')
    cy.contains('count:').click()
    cy.contains('count:').click()
    cy.contains('count:').click()
    cy.contains('count: 3')
  })
})
