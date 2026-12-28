import React from 'react'
import { mount } from 'cypress/react'

class CartSummary extends React.Component {
  componentWillUnmount () {
    throw new Error('CartSummary could not unsubscribe from the cart store')
  }

  render () {
    return <h1>Cart summary</h1>
  }
}

describe('component that throws when it unmounts', () => {
  it('first test', () => {
    mount(<CartSummary />)
    cy.contains('h1', 'Cart summary')
  })

  it('second test', () => {
    mount(<h1>Order history</h1>)
    cy.contains('h1', 'Order history')
  })
})
