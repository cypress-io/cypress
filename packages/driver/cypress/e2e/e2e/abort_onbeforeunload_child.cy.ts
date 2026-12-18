import { byDriver } from '../../support/driver'

// https://github.com/cypress-io/cypress/issues/2118
it('will exit even if an onbeforeunload dialog is present in a child window', function () {
  byDriver({
    legacy: () => {
      cy.window().invoke('open', '/fixtures/blocking_onbeforeunload.html')
    },
    experimental: () => {
      cy.evaluate(() => {
        window.open('/fixtures/blocking_onbeforeunload.html')
      })
    },
  })
})
