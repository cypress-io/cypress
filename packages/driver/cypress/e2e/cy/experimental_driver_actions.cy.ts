// Actions under the experimental driver behave as they do with the legacy driver, against a cross-origin AUT
const ACTIONS_PAGE = 'http://www.foobar.com:3500/fixtures/experimental-driver-actions.html'

const expectFailure = (done: Mocha.Done, message: string) => {
  cy.on('fail', (err) => {
    expect(err.message).to.include(message)

    done()
  })
}

describe('experimental driver: actions', () => {
  beforeEach(() => {
    cy.visit(ACTIONS_PAGE)
  })

  describe('animations', () => {
    beforeEach(() => {
      cy.get('#start').click()
    })

    it('waits for an element to stop animating before clicking it', () => {
      cy.get('#moving-button').click()
      cy.get('#moved-at').should('have.text', 'moving-button:600')
    })

    it('waits for an element to stop animating before checking it', () => {
      cy.get('#moving-checkbox').check()
      cy.get('#moved-at').should('have.text', 'moving-checkbox:600')
    })

    it('waits for an element to stop animating before selecting from it', () => {
      cy.get('#moving-select').select('banana')
      cy.get('#moved-at').should('have.text', 'moving-select:600')
    })

    it('acts on an animating element with waitForAnimations: false', () => {
      cy.get('#moving-button').click({ waitForAnimations: false })
      cy.get('#moved-at').its('textContent').should('match', /^moving-button:\d+$/).and('not.eq', 'moving-button:600')
    })
  })

  describe('click modifiers', () => {
    const cases: [string, Partial<Cypress.ClickOptions>, string][] = [
      ['controlKey', { controlKey: true }, 'ctrl:true alt:false meta:false shift:false'],
      ['optionKey', { optionKey: true }, 'ctrl:false alt:true meta:false shift:false'],
      ['cmdKey', { cmdKey: true }, 'ctrl:false alt:false meta:true shift:false'],
      ['commandKey', { commandKey: true }, 'ctrl:false alt:false meta:true shift:false'],
    ]

    cases.forEach(([alias, options, state]) => {
      it(`holds the modifier for ${alias}`, () => {
        cy.get('#modifiers').click(options)
        cy.get('#modifier-state').should('have.text', state)
      })
    })
  })

  describe('check and uncheck with values', () => {
    it('yields only the checkboxes it was given the values of', () => {
      // eslint-disable-next-line cypress/unsafe-to-chain-command -- checks what the command yields
      cy.get('.color').check(['red', 'blue'])
      .should('have.length', 2)
      .and('be.checked')

      cy.get('.color:checked').should('have.length', 2)
    })

    it('yields the matches to the next command', () => {
      cy.get('.color').check('green')
      // eslint-disable-next-line cypress/unsafe-to-chain-command -- checks what the command yields
      cy.get('.color').check(['red', 'blue']).uncheck()
      cy.get('.color:checked').should('have.length', 1).and('have.value', 'green')
    })

    it('aliases the matches', () => {
      // eslint-disable-next-line cypress/unsafe-to-chain-command -- checks what the command yields
      cy.get('.color').check(['red', 'blue']).as('picked')
      cy.get('@picked').should('have.length', 2)
    })

    it('yields the matches when unchecking', () => {
      cy.get('.color').check()
      // eslint-disable-next-line cypress/unsafe-to-chain-command -- checks what the command yields
      cy.get('.color').uncheck(['green', 'yellow'])
      .should('have.length', 2)
      .and('not.be.checked')

      cy.get('.color:checked').should('have.length', 2)
    })

    it('includes a match that was already checked', () => {
      cy.get('.color').check('red')
      // eslint-disable-next-line cypress/unsafe-to-chain-command -- checks what the command yields
      cy.get('.color').check(['red', 'blue']).should('have.length', 2)
    })

    it('matches the value property rather than the attribute', () => {
      // eslint-disable-next-line cypress/unsafe-to-chain-command -- checks what the command yields
      cy.get('.fruit').check('cherry')
      .should('have.length', 1)
      .and('have.id', 'banana')
    })
  })

  describe('check and uncheck on an element already in that state', () => {
    it('clears indeterminate when checking a checked checkbox', () => {
      cy.get('#indeterminate-checked').check()
      cy.get('#indeterminate-checked').should('be.checked')
      cy.get('#indeterminate-checked').its('indeterminate').should('be.false')
    })

    it('clears indeterminate when unchecking an unchecked checkbox', () => {
      cy.get('#indeterminate-unchecked').uncheck()
      cy.get('#indeterminate-unchecked').should('not.be.checked')
      cy.get('#indeterminate-unchecked').its('indeterminate').should('be.false')
    })

    it('fails on a hidden checkbox', (done) => {
      expectFailure(done, 'cy.check()` failed because this element is not visible')

      cy.get('#hidden-checked').check()
    })

    it('passes on a hidden checkbox with force: true', () => {
      cy.get('#hidden-checked').check({ force: true })
      cy.get('#hidden-checked').should('be.checked')
    })

    it('notes that no operation took place', () => {
      let checkLog

      cy.on('log:added', (attrs, log) => {
        if (attrs.name === 'check') {
          checkLog = log
        }
      })

      cy.get('#indeterminate-checked').check()
      cy.then(() => {
        expect(checkLog.invoke('consoleProps').props.Note).to.eq('This checkbox was already checked. No operation took place.')
      })
    })
  })

  describe('type errors', () => {
    it('fails on {tab}', (done) => {
      expectFailure(done, '`{tab}` isn\'t a supported character sequence.')

      cy.get('#text').type('{tab}')
    })

    it('fails on an unknown special character sequence', (done) => {
      expectFailure(done, 'Special character sequence: `{foo}` is not recognized.')

      cy.get('#text').type('{foo}')
    })
  })
})

// the page stays loaded between these tests, so the agent that typed in the first is the one the second calls
describe('experimental driver: modifiers held by type({ release: false })', { testIsolation: false }, () => {
  before(() => {
    cy.visit(ACTIONS_PAGE)
  })

  it('holds the modifier for the rest of the test', () => {
    cy.get('#text').type('{ctrl}', { release: false })
    cy.get('#text').type('b')
    cy.get('#modifier-state').should('have.text', 'ctrl:true alt:false meta:false shift:false')
  })

  it('releases it before the next test', () => {
    cy.get('#text').type('b')
    cy.get('#modifier-state').should('have.text', 'ctrl:false alt:false meta:false shift:false')
  })
})
