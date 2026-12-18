import { byDriver, isExperimentalDriver } from '../../../support/driver'

const UNSUPPORTED_MESSAGE = '`cy.prompt` is currently not supported with the experimental driver, but will be supported in a future release.'

// The experimental driver fails cy.prompt as soon as it's called
const expectPromptUnsupported = (done?: Mocha.Done) => {
  cy.on('fail', (err) => {
    expect(err.message).to.include(UNSUPPORTED_MESSAGE)

    done?.()
  })
}

describe('src/cy/commands/prompt', () => {
  afterEach(() => {
    Cypress.testingType = 'e2e'
  })

  // TODO: (cy.prompt) We will look into supporting other browsers
  // as this is rolled out. We will add error messages for other browsers
  // and add tests if necessary
  if (!Cypress.isBrowser('webkit') && !Cypress.isBrowser('firefox')) {
    it('executes the prompt command - contributor PR', (done) => {
      cy.env(['CI', 'RECORD_KEY']).then(({ CI, RECORD_KEY }) => {
        const contributorPr = CI && !RECORD_KEY && Cypress.config('isTextTerminal')

        if (!contributorPr) {
          done()

          return
        }

        cy.on('fail', (err) => {
          expect(err.message).to.include(isExperimentalDriver() ? UNSUPPORTED_MESSAGE : 'Record key not provided')

          done()
        })

        cy.visit('http://www.foobar.com:3500/fixtures/prompt.html')
        cy.prompt(['Click the "click me" button'])
      })
    })

    it('executes the prompt command', () => {
      byDriver({
        legacy: () => {
          cy.env(['CI', 'RECORD_KEY']).then(({ CI, RECORD_KEY }) => {
            const contributorPr = CI && !RECORD_KEY && Cypress.config('isTextTerminal')

            if (contributorPr) {
              return
            }

            cy.visit('http://www.foobar.com:3500/fixtures/prompt.html')
            cy.prompt(['Click the "click me" button'])
            cy.get('#log').should('contain', 'clicked')
          })
        },
        experimental: () => {
          expectPromptUnsupported()

          cy.visit('http://www.foobar.com:3500/fixtures/prompt.html')
          cy.prompt(['Click the "click me" button'])
          cy.then(() => {
            throw new Error('expected `cy.prompt` to fail')
          })
        },
      })
    })
  }

  it('fails when testingType is component', (done) => {
    cy.on('fail', (err) => {
      byDriver({
        legacy: () => {
          expect(err.message).to.eq('`cy.prompt` is currently only supported in end-to-end tests.')
        },
        // the experimental driver fails cy.prompt before it checks the testing type
        experimental: () => {
          expect(err.message).to.include(UNSUPPORTED_MESSAGE)
        },
      })

      done()
    })

    Cypress.testingType = 'component'

    cy.visit('http://www.foobar.com:3500/fixtures/prompt.html')

    cy.prompt(['Click the "click me" button'])
  })
})
