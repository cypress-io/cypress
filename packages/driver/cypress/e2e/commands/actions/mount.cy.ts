import { byDriver } from '../../../support/driver'

const { $ } = Cypress

describe('src/cy/commands/actions/mount', () => {
  before(() => {
    byDriver({
      legacy: () => {
        cy
        .visit('/fixtures/dom.html')
        .then(function (win) {
          this.body = win.document.body.outerHTML
        })
      },
      experimental: () => {
        cy.visit('/fixtures/dom.html')
        cy.document().its('body.outerHTML').then(function (body) {
          this.body = body
        })
      },
    })
  })

  beforeEach(function () {
    byDriver({
      legacy: () => {
        const doc = cy.state('document')

        $(doc.body).empty().html(this.body)
      },
      experimental: () => {
        cy.get('body').evaluate({ args: { html: this.body } }, ([body]: HTMLElement[], { html }) => {
          body.innerHTML = html
        })
      },
    })
  })

  context('#mount', () => {
    it('throws when invoking', (done) => {
      cy.on('fail', (err) => {
        expect(err.message).to.include('`cy.mount()`')
        expect(err.docsUrl).to.eq('https://on.cypress.io/mount')

        done()
      })

      // @ts-expect-error: We're testing that this is not implemented
      cy.mount()
    })
  })
})
