import { byDriver } from '../../support/driver'

const expectOnChangeEvents = (count: number) => {
  byDriver({
    legacy: () => {
      cy.window().its('onChangeEvents').should('eq', count)
    },
    experimental: () => {
      cy.evaluate(() => Reflect.get(window, 'onChangeEvents')).should('eq', count)
    },
  })
}

// TODO(webkit): fix+unskip for webkit release
describe('react v16.0.0', { browser: '!webkit' }, () => {
  context('fires onChange events', () => {
    beforeEach(() => {
      cy.visit('/fixtures/react-16.html')
    })

    it('input', () => {
      cy.get('#react-container input[type=text]').type('foo')
      cy.get('#react-container input[type=text]').blur()

      expectOnChangeEvents(3)
    })

    it('email', () => {
      cy.get('#react-container input[type=email]').type('foo')
      cy.get('#react-container input[type=email]').blur()

      expectOnChangeEvents(3)
    })

    it('number', () => {
      cy.get('#react-container input[type=number]').type('123')
      cy.get('#react-container input[type=number]').blur()

      expectOnChangeEvents(3)
    })
  })
})
