import type { Log } from '../../../src/cypress/log'

// https://github.com/cypress-io/cypress/issues/28553
//
// `cy.press` dispatches a trusted key event, which gives the page sticky
// activation, so its `beforeunload` handler can open a "Leave site?" dialog.
describe('beforeunload dialogs', { browser: '!webkit' }, () => {
  const beforeUnloadLogs: Log[] = []
  // Firefox accepts the dialog itself, before Cypress could, so it isn't logged there
  const loggedDialogs = Cypress.isBrowser('firefox') ? 0 : 1

  const visitActivatedPage = () => {
    cy.visit('/fixtures/blocking_beforeunload_event.html')
    cy.press(Cypress.Keyboard.Keys.TAB)
    cy.window().its('navigator.userActivation.hasBeenActive').should('be.true')
  }

  beforeEach(() => {
    beforeUnloadLogs.length = 0

    cy.on('log:added', (attrs, log) => {
      if (attrs.name === 'beforeunload') {
        beforeUnloadLogs.push(log)
      }
    })
  })

  it('accepts a beforeunload dialog on cy.reload()', () => {
    visitActivatedPage()
    cy.reload()
    cy.wrap(beforeUnloadLogs).should('have.length', loggedDialogs)
  })

  it('logs the beforeunload dialog it accepts', { browser: { family: 'chromium' } }, () => {
    visitActivatedPage()
    cy.reload()
    cy.wrap(beforeUnloadLogs).should('have.length', 1).then(([log]) => {
      expect(log.get('message')).to.equal('accepted the "Leave site?" dialog')
      expect(log.get('event')).to.be.true
      expect(log.get('state')).to.equal('passed')
      expect(log.invoke('consoleProps').props.URL).to.include('/fixtures/blocking_beforeunload_event.html')
    })
  })

  it('accepts a beforeunload dialog when the AUT navigates', () => {
    visitActivatedPage()
    cy.window().then((win) => {
      win.location.href = '/fixtures/generic.html'
    })

    cy.location('pathname').should('equal', '/fixtures/generic.html')
    cy.wrap(beforeUnloadLogs).should('have.length', loggedDialogs)
  })

  // the next test's navigation to about:blank opens this page's dialog, so if
  // Cypress didn't answer it, the next test would time out
  it('leaves a page with a beforeunload handler for the next test', () => {
    visitActivatedPage()
  })

  it('starts after the previous page asked to confirm leaving', () => {
    cy.visit('/fixtures/generic.html')
    cy.wrap(beforeUnloadLogs).should('be.empty')
  })
})
