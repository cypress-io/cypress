import { byDriver } from '../../support/driver'

// https://github.com/cypress-io/cypress/issues/2118
it('will exit even if an beforeload event dialog is present in a child window', function () {
  byDriver({
    legacy: () => {
      cy.window().invoke('open', '/fixtures/blocking_beforeunload_event.html')
    },
    experimental: () => {
      cy.evaluate(() => {
        window.open('/fixtures/blocking_beforeunload_event.html')
      })
    },
  })
})
