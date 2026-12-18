import { byDriver } from '../../support/driver'

// https://github.com/cypress-io/cypress/issues/741
describe('zone.js', () => {
  it('can serialize XHRs without blowing out the stack', () => {
    byDriver({
      legacy: () => {
        cy
        .visit('/fixtures/zonejs.html')
        .window().then({ timeout: 30000 }, (win) => {
          return new Promise<void>((resolve, reject) => {
            const xhr = new win.XMLHttpRequest()

            xhr.open('HEAD', '/')
            xhr.send()

            xhr.onload = () => {
              try {
                Cypress.Log.toSerializedJSON(xhr)

                resolve()
              } catch (err) {
                reject(err)
              }
            }
          })
        })
      },
      experimental: () => {
        cy.visit('/fixtures/zonejs.html')
        // The XHR can't reach the test's log serializer, so it's serialized the way a value
        // crosses from the AUT instead: yielded from cy.evaluate()
        cy.evaluate({ timeout: 30000 }, () => {
          return new Promise<XMLHttpRequest>((resolve) => {
            const xhr = new XMLHttpRequest()

            xhr.open('HEAD', '/')
            xhr.send()

            xhr.onload = () => resolve(xhr)
          })
        })
      },
    })
  })
})
