describe('experimental driver: Cypress cookies on the application\'s origin in a cross-origin AUT', { browser: '!webkit' }, () => {
  const originUrl = 'https://www.foobar.com:3502'

  const fetchWithCookies = (cookies: string[]) => {
    cy.intercept(`${originUrl}/dump-headers`).as('req')

    cy.visit('/fixtures/primary-origin.html')
    cy.get('a[data-cy="cookie-https"]').click()

    // a cookie set by a response stays in the server's cookie jar, which a document.cookie write of a Cypress cookie does not
    cy.evaluate({ args: { cookies } }, ({ cookies }) => {
      return Promise.all(cookies.map((cookie) => fetch(`/set-cookie?cookie=${cookie}; Path=/`))).then(() => undefined)
    })

    cy.reload()
    cy.evaluate(() => document.cookie).should('include', '__cypress.unload=true')

    // started on its own, since a command chained after cy.evaluate() runs its function again
    cy.evaluate(() => {
      Reflect.set(window, '__dumpedHeaders', fetch('/dump-headers').then((res) => res.text()))
    })

    return cy.evaluate(() => Reflect.get(window, '__dumpedHeaders'))
  }

  it('sends only the application\'s cookies with its requests', () => {
    fetchWithCookies(['__cypress.unload=true', 'session_id=8f2c1e9a40b7']).then((headersReceived) => {
      expect(headersReceived).to.include('"cookie":"session_id=8f2c1e9a40b7"')
    })

    cy.wait('@req').its('request.headers.cookie').should('eq', 'session_id=8f2c1e9a40b7')
  })

  it('sends no cookies when the application has none', () => {
    fetchWithCookies(['__cypress.unload=true']).then((headersReceived) => {
      expect(headersReceived).not.to.include('"cookie"')
    })

    cy.wait('@req').its('request.headers.cookie').should('be.undefined')
  })
})
