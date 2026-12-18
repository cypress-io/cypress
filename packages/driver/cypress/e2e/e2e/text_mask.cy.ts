import { attachListeners } from '../../support/utils'
import { byDriver } from '../../support/driver'

let changed = 0

const expectOneChange = () => {
  byDriver({
    legacy: () => {
      cy.then(() => {
        expect(changed).to.eql(1)
      })
    },
    experimental: () => {
      cy.get('@input:change').should('have.callCount', 1)
    },
  })
}

// TODO(webkit): fix+unskip for webkit release
describe('src/cy/commands/actions/type text_mask_spec', { browser: '!webkit' }, () => {
  beforeEach(() => {
    cy.visit('/fixtures/text-mask.html')

    // reset number of change events before test
    changed = 0

    // count the number of change events
    byDriver<unknown>({
      legacy: () => {
        return cy.get('input').then(($els) => {
          return $els.change(($el) => {
            return changed++
          })
        })
      },
      experimental: () => {
        attachListeners(['change'])({ input: 'input' })
      },
    })
  })

  context('#type', () => {
    it('can type into phone', () => {
      cy.get('#phone').type('7701234567')
      cy.get('#phone').should('have.value', '(770) 123-4567')
      cy.get('#phone').blur()

      expectOneChange()
    })

    it('backspace works properly', () => {
      cy.get('#phone').clear()
      cy.get('#phone').type('7{backspace}7709{backspace}123')
      cy.get('#phone').should('have.value', '(770) 123-____')
      cy.get('#phone').blur()

      expectOneChange()
    })

    it('can accept bad key and arrowkeys in phone', () => {
      cy.get('#phone').clear()
      cy.get('#phone').type('{rightarrow}777q{leftarrow}{leftarrow}{leftarrow}01{leftarrow}{rightarrow}26{leftarrow}{leftarrow}345')
      cy.get('#phone').should('have.value', '(770) 123-4567')
      cy.get('#phone').blur()

      expectOneChange()
    })

    it('can type into date', () => {
      cy.get('#date').type('10282011')
      cy.get('#date').should('have.value', '10/28/2011')
      cy.get('#date').blur()

      expectOneChange()
    })

    it('can type into dollar', () => {
      cy.get('#dollar').type('50000')
      cy.get('#dollar').should('have.value', '50,000 $')
      cy.get('#dollar').blur()

      expectOneChange()
    })

    it('can type decimal into dollar', () => {
      cy.get('#dollar').clear()
      cy.get('#dollar').type('50.1234')
      cy.get('#dollar').should('have.value', '50.12 $')
      cy.get('#dollar').blur()

      expectOneChange()
    })

    it('can accept bad key and arrowkeys in dollar', () => {
      cy.get('#dollar').clear()
      cy.get('#dollar').type('50q{leftarrow}5{leftarrow}{rightarrow}00{rightarrow}{rightarrow}{backspace}{backspace}1{enter}')
      cy.get('#dollar').should('have.value', '55,001 $')

      expectOneChange()
    })

    it('can type into credit card', () => {
      cy.get('#card').clear()
      cy.get('#card').type('1214q{leftarrow}{leftarrow}2343{rightarrow}56567878{leftarrow}{del}8')
      cy.get('#card').should('have.value', '1212 3434 5656 7878')
      cy.get('#card').blur()

      expectOneChange()
    })

    it('can backspace in card', () => {
      cy.get('#card').clear()
      cy.get('#card').type(`1111222233334444${'{backspace}'.repeat(8)}`)
      cy.get('#card').should('have.value', '1111 2222 ____ ____')
      cy.get('#card').clear()
      cy.get('#card').type('1111222233334444{selectall}5555555555555555{backspace}')
      cy.get('#card').should('have.value', '5555 5555 5555 555_')
      cy.get('#card').blur()

      expectOneChange()
    })
  })
})
