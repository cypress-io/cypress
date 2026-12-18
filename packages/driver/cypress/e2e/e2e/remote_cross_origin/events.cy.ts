describe('experimental driver: events in a cross-origin AUT', { browser: '!webkit' }, () => {
  it('window:before:load event', () => {
    // a handler runs on every page, where legacy's run only on the pages of the origin that added them
    cy.onPage('window:before:load', (win) => {
      Reflect.set(win, win.location.hostname === 'www.foobar.com' ? 'testSecondaryWindowBeforeLoad' : 'testPrimaryOriginBeforeLoad', true)
    })

    cy.visit('/fixtures/primary-origin.html')

    cy.evaluate(() => Reflect.get(window, 'testPrimaryOriginBeforeLoad')).should('be.true')

    cy.get('a[data-cy="cross-origin-secondary-link"]').click()
    cy.evaluate(() => Reflect.get(window, 'testSecondaryWindowBeforeLoad')).should('be.true')
    cy.evaluate(() => Reflect.get(window, 'testPrimaryOriginBeforeLoad')).should('be.undefined')
    cy
    .get('[data-cy="window-before-load"]')
    .should('have.text', 'Window Before Load Called')

    cy.visit('/fixtures/primary-origin.html')

    cy.evaluate(() => Reflect.get(window, 'testPrimaryOriginBeforeLoad')).should('be.true')
    cy.evaluate(() => Reflect.get(window, 'testSecondaryWindowBeforeLoad')).should('be.undefined')
  })

  describe('post window load events', () => {
    beforeEach(() => {
      cy.visit('/fixtures/primary-origin.html')
      cy.get('a[data-cy="cross-origin-secondary-link"]').click()
    })

    it('form:submitted', () => {
      cy.on('form:submitted', cy.stub().as('formSubmitted'))

      cy.get('form').submit()
      cy.get('@formSubmitted').should('have.been.calledOnce')
    })

    // the experimental driver doesn't fire window:before:unload or window:unload (guides/experimental-driver.md, Commands)
    it('window:before:unload', () => {
      cy.on('window:before:unload', cy.stub().as('beforeUnload'))

      cy.visit('/fixtures/primary-origin.html')
      cy.location('pathname').should('eq', '/fixtures/primary-origin.html')

      cy.get('@beforeUnload').should('not.have.been.called')
    })

    it('window:unload', () => {
      cy.on('window:unload', cy.stub().as('unload'))

      cy.visit('/fixtures/primary-origin.html')
      cy.location('pathname').should('eq', '/fixtures/primary-origin.html')

      cy.get('@unload').should('not.have.been.called')
    })

    it('window:alert', () => {
      cy.on('window:alert', cy.stub().as('alert'))

      cy.location('host').should('equal', 'www.foobar.com:3500')
      cy.get('[data-cy="alert"]').click()
      cy.get('@alert').should('have.been.calledOnceWith', 'the alert text')
    })

    it('window:confirm', () => {
      cy.on('window:confirm', cy.stub().as('confirm'))

      cy.location('host').should('equal', 'www.foobar.com:3500')
      cy.get('[data-cy="confirm"]').click()
      cy.get('@confirm').should('have.been.calledOnceWith', 'the confirm text')
    })

    it('window:confirmed - true when no window:confirm listeners return false', () => {
      cy.on('window:confirmed', cy.stub().as('confirmed'))

      cy.on('window:confirm', () => {})
      cy.on('window:confirm', () => {
        return true
      })

      cy.get('[data-cy="confirm"]').click()
      cy.get('@confirmed').should('have.been.calledOnceWith', 'the confirm text', true)
    })

    // the server has already accepted the confirm, so a handler that returns false only warns (guides/experimental-driver.md, Dialogs)
    it('window:confirmed - false when any window:confirm listeners return false', () => {
      cy.on('window:confirmed', cy.stub().as('confirmed'))
      cy.spy(Cypress.utils, 'warning').as('warning')

      cy.on('window:confirm', () => {
        return false
      })

      cy.on('window:confirm', () => {})

      cy.get('[data-cy="confirm"]').click()
      cy.get('@confirmed').should('have.been.calledOnceWith', 'the confirm text', true)
      cy.get('@warning').should('have.been.calledOnce')
      .and('have.been.calledWithMatch', 'with the experimental driver the confirm `the confirm text` was already accepted')
    })
  })
})
