// Queries added with Commands.addQuery() and overwritten with Commands.overwriteQuery(). The
// experimental driver gives them a locator as their subject and can't read the AUT for them, so
// one that reads the AUT itself fails at once, while one built from built-in queries still works.

// NOTE: set for the whole run by CYPRESS_INTERNAL_EXPERIMENTAL_DRIVER, so this spec runs in both the default and experimental-driver runs, and skips the tests for the other driver
const experimentalDriver = Cypress.config('experimentalDriver' as keyof Cypress.Config) === true
const itWithExperimentalDriver = experimentalDriver ? it : it.skip
const itWithLegacyDriver = experimentalDriver ? it.skip : it

// long enough that a failure retried until the timeout can't pass for one that failed at once
const COMMAND_TIMEOUT = 10000

declare global {
  namespace Cypress {
    interface Chainable {
      getButton(label: string): Chainable<JQuery<HTMLElement>>
      getByTextFromDocument(text: string): Chainable<JQuery<HTMLElement>>
      findBySelector(selector: string): Chainable<JQuery<HTMLElement>>
      getWithJquery(selector: string): Chainable<JQuery<HTMLElement>>
      selectedText(): Chainable<string>
    }
  }
}

Cypress.Commands.addQuery('getButton', (label: string) => {
  // Safe because get and contains are queries, so cy.now() returns their function rather than a promise
  const getButtons = cy.now('get', 'button') as (subject: unknown) => unknown
  const containing = cy.now('contains', label) as (subject: unknown) => unknown

  return (subject) => containing(getButtons(subject))
})

// reads the AUT's document as @testing-library/cypress does when a query has no subject
Cypress.Commands.addQuery('getByTextFromDocument', (text: string) => {
  return () => {
    const doc: Document = cy.state('window').document

    return Cypress.$(Array.from(doc.querySelectorAll('body *')).filter((el) => el.textContent === text))
  }
})

// reads the subject's DOM element
Cypress.Commands.addQuery('findBySelector', (selector: string) => {
  return (subject) => {
    const [container]: Element[] = Cypress.dom.unwrap(subject)

    return Cypress.$(container.querySelectorAll(selector))
  }
})

// searches the AUT with Cypress.$(), as some plugins do
Cypress.Commands.addQuery('getWithJquery', (selector: string) => {
  return () => Cypress.$(selector)
})

// calls one of the window's methods on a window subject
Cypress.Commands.addQuery('selectedText', () => {
  return (subject: Window) => subject.getSelection()?.toString() ?? ''
})

let filterGetToVisible = false

// an overwrite stays for the rest of the spec, so it only filters in the tests that turn it on
Cypress.Commands.overwriteQuery('get', function (originalFn, ...args) {
  const innerFn = originalFn.apply(this, args)

  if (!filterGetToVisible) {
    return innerFn
  }

  return (subject) => innerFn(subject).filter(':visible')
})

const expectImmediateFailure = (done: Mocha.Done, ...messages: string[]) => {
  const start = Date.now()

  cy.on('fail', (err) => {
    expect(Date.now() - start).to.be.lessThan(COMMAND_TIMEOUT)
    expect(err.message).not.to.include('Timed out retrying')
    messages.forEach((message) => expect(err.message).to.include(message))

    done()
  })
}

describe('custom queries', { defaultCommandTimeout: COMMAND_TIMEOUT }, () => {
  beforeEach(() => {
    filterGetToVisible = false

    cy.visit('/fixtures/custom-command-subjects.html')
  })

  it('a query built from built-in queries with cy.now() finds the element', () => {
    cy.getButton('Archive').should('have.attr', 'aria-disabled', 'true')
    cy.get('body').getButton('Save').should('have.text', 'Save')
  })

  it('an overwrite that yields what originalFn returns finds the element', () => {
    cy.get('#greeting').should('have.text', 'Welcome')
  })

  itWithLegacyDriver('an overwrite reads what originalFn found as jQuery', () => {
    filterGetToVisible = true

    cy.get('button').should('have.length', 2)
  })

  itWithLegacyDriver('a query reads the AUT\'s document', () => {
    cy.getByTextFromDocument('Welcome').should('have.id', 'greeting')
  })

  itWithLegacyDriver('a query reads its subject\'s DOM element', () => {
    cy.get('body').findBySelector('#greeting').should('have.text', 'Welcome')
  })

  itWithLegacyDriver('a query searches the AUT with Cypress.$()', () => {
    cy.getWithJquery('#greeting').should('have.text', 'Welcome')
  })

  itWithLegacyDriver('a query calls a method of its window subject', () => {
    cy.window().selectedText().should('eq', '')
  })

  itWithExperimentalDriver('an overwrite that reads what originalFn found as jQuery fails at once', (done) => {
    expectImmediateFailure(done,
      'The `Cypress.Commands.overwriteQuery()` of `cy.get()` read the AUT directly',
      '`.filter()` can\'t be used on an element locator.',
      'cy.now(\'get\', \'button\')')

    filterGetToVisible = true

    cy.get('button')
  })

  itWithExperimentalDriver('a query that reads the AUT\'s document fails at once', (done) => {
    expectImmediateFailure(done, 'The custom query `cy.getByTextFromDocument()` read the AUT directly')

    cy.getByTextFromDocument('Welcome')
  })

  itWithExperimentalDriver('a query that reads its subject\'s DOM element fails at once', (done) => {
    expectImmediateFailure(done,
      'The custom query `cy.findBySelector()` threw a `TypeError` while its subject was a locator, so it may have read the AUT directly',
      'TypeError')

    cy.get('body').findBySelector('#greeting')
  })

  itWithExperimentalDriver('a query that searches the AUT with Cypress.$() fails at once', (done) => {
    expectImmediateFailure(done,
      'The custom query `cy.getWithJquery()` read the AUT directly',
      '`Cypress.$(\'#greeting\')` can\'t query the AUT')

    cy.getWithJquery('#greeting')
  })

  itWithExperimentalDriver('a query that calls a method of its window subject fails at once', (done) => {
    expectImmediateFailure(done,
      'The custom query `cy.selectedText()` threw a `TypeError` while its subject was a locator, so it may have read the AUT directly',
      'TypeError')

    cy.window().selectedText()
  })
})

// eslint-disable-next-line mocha/no-exports -- exports nothing: it makes TypeScript and webpack treat this spec as a module
export {}
