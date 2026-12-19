// Custom commands and overwrites with an element subject. The legacy driver gives them a jQuery
// object and the experimental driver an element locator, so the patterns the experimental driver
// guide documents for reading the subject are checked against both.

// set for the whole run by CYPRESS_INTERNAL_EXPERIMENTAL_DRIVER, so this spec runs in both the default and experimental-driver runs
const experimentalDriver = Cypress.config('experimentalDriver' as keyof Cypress.Config) === true
const itWithExperimentalDriver = experimentalDriver ? it : it.skip
const itWithLegacyDriver = experimentalDriver ? it.skip : it

// what a command got as its subject, read without asserting on a locator, which the experimental driver refuses
const kindOf = (value: unknown): string => {
  if (Cypress.dom.isJquery(value)) {
    return 'jquery'
  }

  if (Cypress.dom.isDocument(value)) {
    return 'document'
  }

  return Reflect.get(Object(value), '__cypressLocator') ?? typeof value
}

const ELEMENT_SUBJECT = experimentalDriver ? 'element' : 'jquery'

declare global {
  namespace Cypress {
    interface Chainable {
      shouldHaveText(text: string): Chainable<JQuery<HTMLElement>>
      readText(text: string): Chainable<JQuery<HTMLElement>>
      elementSubjectKind(): Chainable<string>
      anySubjectKind(): Chainable<string>
      optionalSubjectKind(): Chainable<string>
      elementOrDocumentSubjectKind(): Chainable<string>
      expectInertSubject(): Chainable<JQuery<HTMLElement>>
    }
  }
}

Cypress.Commands.add('shouldHaveText', { prevSubject: 'element' }, (subject, text) => {
  cy.wrap(subject).should('have.text', text)
})

// reads the subject as the legacy driver's jQuery object
Cypress.Commands.add('readText', { prevSubject: 'element' }, ($el, text) => {
  expect($el.text()).to.eq(text)
})

Cypress.Commands.add('elementSubjectKind', { prevSubject: 'element' }, (subject) => cy.wrap(kindOf(subject)))
Cypress.Commands.add('anySubjectKind', { prevSubject: true }, (subject) => cy.wrap(kindOf(subject)))
Cypress.Commands.add('optionalSubjectKind', { prevSubject: 'optional' }, (subject) => cy.wrap(kindOf(subject)))
Cypress.Commands.add('elementOrDocumentSubjectKind', { prevSubject: ['element', 'document'] }, (subject) => cy.wrap(kindOf(subject)))

Cypress.Commands.add('expectInertSubject', { prevSubject: 'element' }, ($el) => {
  expect(() => $el[0]).to.throw('`[0]` can\'t be used on an element locator')
  expect(() => $el.attr('id')).to.throw('`.attr()` can\'t be used on an element locator')
  expect(() => $el.find('span')).to.throw('`.find()` can\'t be used on an element locator')
})

const expectFailure = (done: Mocha.Done, ...messages: string[]) => {
  cy.on('fail', (err) => {
    messages.forEach((message) => expect(err.message).to.include(message))

    done()
  })
}

describe('custom command subjects', () => {
  beforeEach(() => {
    cy.visit('/fixtures/custom-command-subjects.html')
  })

  describe('Commands.add', () => {
    it('a prevSubject: element command gets the element subject', () => {
      cy.get('#greeting').elementSubjectKind().should('eq', ELEMENT_SUBJECT)
    })

    it('a prevSubject: true command gets the element subject', () => {
      cy.get('#greeting').anySubjectKind().should('eq', ELEMENT_SUBJECT)
    })

    it('a prevSubject: optional command gets the element subject, or nothing as a parent command', () => {
      cy.get('#greeting').optionalSubjectKind().should('eq', ELEMENT_SUBJECT)
      cy.optionalSubjectKind().should('eq', 'undefined')
    })

    it('a command whose prevSubject includes element gets the element subject', () => {
      cy.get('#greeting').elementOrDocumentSubjectKind().should('eq', ELEMENT_SUBJECT)
      cy.document().elementOrDocumentSubjectKind().should('eq', 'document')
    })

    it('a prevSubject: element command fails on a subject that isn\'t an element', (done) => {
      expectFailure(done, '`cy.elementSubjectKind()` failed because it requires a DOM element')

      cy.document().elementSubjectKind()
    })

    it('a prevSubject: element command asserts on its subject through cy.wrap()', () => {
      cy.get('#greeting').shouldHaveText('Welcome')
    })

    itWithLegacyDriver('a prevSubject: element command reads its subject as jQuery', () => {
      cy.get('#greeting').readText('Welcome')
    })

    itWithExperimentalDriver('a prevSubject: element command that reads its subject as jQuery fails with an error that names the alternative', (done) => {
      expectFailure(done, '`.text()` can\'t be used on an element locator', 'With the experimental driver enabled', 'cy.wrap($el).its(\'textContent\')')

      cy.get('#greeting').readText('Welcome')
    })

    itWithExperimentalDriver('a command\'s subject throws when read or indexed like jQuery', () => {
      cy.get('#greeting').expectInertSubject()
    })
  })

  describe('Commands.overwrite', () => {
    beforeEach(() => {
      Cypress.Commands.overwrite<'click', 'element'>('click', (originalFn, subject, ...args) => {
        return cy.wrap(subject).should('not.have.attr', 'aria-disabled', 'true').then(() => originalFn(subject, ...args))
      })
    })

    it('an overwrite asserts on its subject through cy.wrap() and passes it to originalFn', () => {
      cy.get('#save').click()
      cy.get('#result').should('have.text', 'saved')
    })

    it('an overwrite that asserts on its subject through cy.wrap() can fail the command', (done) => {
      expectFailure(done, 'not to have attribute \'aria-disabled\' with the value \'true\'')

      cy.get('#archive').click()
    })

    it('an overwrite that passes its subject straight to originalFn acts on the element', () => {
      Cypress.Commands.overwrite<'click', 'element'>('click', (originalFn, subject, ...args) => originalFn(subject, ...args))

      cy.get('#archive').click()
      cy.get('#result').should('have.text', 'archived')
    })

    describe('reading the subject as jQuery', () => {
      beforeEach(() => {
        Cypress.Commands.overwrite<'click', 'element'>('click', (originalFn, $el, ...args) => {
          if ($el.attr('aria-disabled') === 'true') {
            throw new Error('Clicked a disabled control')
          }

          return originalFn($el, ...args)
        })
      })

      itWithLegacyDriver('an overwrite reads its subject as jQuery', (done) => {
        expectFailure(done, 'Clicked a disabled control')

        cy.get('#archive').click()
      })

      itWithExperimentalDriver('an overwrite that reads its subject as jQuery fails with an error that names the alternative', (done) => {
        expectFailure(done, '`.attr()` can\'t be used on an element locator', 'With the experimental driver enabled', 'cy.wrap($el).should(\'have.attr\'')

        cy.get('#archive').click()
      })
    })
  })
})

// eslint-disable-next-line mocha/no-exports -- exports nothing: it makes TypeScript and webpack treat this spec as a module
export {}
