// Custom commands and overwrites get the element locator a query yields as their subject, against a cross-origin AUT
const PAGE = 'http://www.foobar.com:3500/fixtures/experimental-driver-custom-commands.html'

// a locator's kind, read without asserting on the locator, which the experimental driver refuses
const kindOf = (value: unknown): string => Reflect.get(Object(value), '__cypressLocator') ?? typeof value

declare global {
  namespace Cypress {
    interface Chainable {
      shouldHaveTrimmedText(text: string): Chainable<JQuery<HTMLElement>>
      readTrimmedText(text: string): Chainable<JQuery<HTMLElement>>
      elementSubjectKind(): Chainable<string>
      anySubjectKind(): Chainable<string>
      optionalSubjectKind(): Chainable<string>
      elementOrDocumentSubjectKind(): Chainable<string>
      expectInertSubject(): Chainable<JQuery<HTMLElement>>
    }
  }
}

Cypress.Commands.add('shouldHaveTrimmedText', { prevSubject: 'element' }, (subject, text) => {
  cy.wrap(subject).its('textContent').should((content) => {
    expect(content.trim()).to.eq(text)
  })
})

// reads the subject as the legacy driver's jQuery object
Cypress.Commands.add('readTrimmedText', { prevSubject: 'element' }, ($el, text) => {
  expect($el.text().trim()).to.eq(text)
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

describe('experimental driver: custom commands', () => {
  beforeEach(() => {
    cy.visit(PAGE)
  })

  describe('Commands.add', () => {
    it('a prevSubject: element command gets the element locator', () => {
      cy.get('#greeting').elementSubjectKind().should('eq', 'element')
    })

    it('a prevSubject: true command gets the element locator', () => {
      cy.get('#greeting').anySubjectKind().should('eq', 'element')
    })

    it('a prevSubject: optional command gets the element locator, or nothing as a parent command', () => {
      cy.get('#greeting').optionalSubjectKind().should('eq', 'element')
      cy.optionalSubjectKind().should('eq', 'undefined')
    })

    it('a command whose prevSubject includes element gets the element locator', () => {
      cy.get('#greeting').elementOrDocumentSubjectKind().should('eq', 'element')
      cy.document().elementOrDocumentSubjectKind().should('eq', 'document')
    })

    it('a prevSubject: element command reads its subject through cy.wrap()', () => {
      cy.get('#greeting').shouldHaveTrimmedText('Welcome')
    })

    it('a prevSubject: element command that reads its subject as jQuery fails with an error that names the alternative', (done) => {
      expectFailure(done, '`.text()` can\'t be used on an element locator', 'With the experimental driver enabled', 'cy.wrap($el).its(\'textContent\')')

      cy.get('#greeting').readTrimmedText('Welcome')
    })

    it('a prevSubject: element command fails on a subject that isn\'t an element', (done) => {
      expectFailure(done, '`cy.elementSubjectKind()` failed because it requires a DOM element')

      cy.document().elementSubjectKind()
    })

    it('a command\'s subject throws when read or indexed like jQuery', () => {
      cy.get('#greeting').expectInertSubject()
    })
  })

  describe('Commands.overwrite', () => {
    beforeEach(() => {
      Cypress.Commands.overwrite<'click', 'element'>('click', (originalFn, subject, ...args) => {
        return cy.wrap(subject).invoke('getAttribute', 'aria-disabled').then((disabled) => {
          if (disabled === 'true') {
            throw new Error('Clicked a disabled control')
          }

          return originalFn(subject, ...args)
        })
      })
    })

    it('an overwrite reads its subject through cy.wrap() and passes it to originalFn', () => {
      cy.get('#save').click()
      cy.get('#result').should('have.text', 'saved')
    })

    it('an overwrite that reads its subject through cy.wrap() can fail the command', (done) => {
      expectFailure(done, 'Clicked a disabled control')

      cy.get('#archive').click()
    })

    it('an overwrite that passes its subject straight to originalFn acts on the element', () => {
      Cypress.Commands.overwrite<'click', 'element'>('click', (originalFn, subject, ...args) => originalFn(subject, ...args))

      cy.get('#archive').click()
      cy.get('#result').should('have.text', 'archived')
    })

    it('an overwrite that reads its subject as jQuery fails with an error that names the alternative', (done) => {
      expectFailure(done, '`.attr()` can\'t be used on an element locator', 'With the experimental driver enabled', 'cy.wrap($el).should(\'have.attr\'')

      Cypress.Commands.overwrite<'click', 'element'>('click', (originalFn, $el, ...args) => {
        if ($el.attr('aria-disabled') === 'true') {
          throw new Error('Clicked a disabled control')
        }

        return originalFn($el, ...args)
      })

      cy.get('#archive').click()
    })
  })
})

// eslint-disable-next-line mocha/no-exports -- exports nothing: it makes TypeScript and webpack treat this spec as a module
export {}
