/// <reference types="cypress/types/experimental-driver" />

// Each test checks a command's yield twice: its type in `cypress/types/experimental-driver`, which fails
// to compile when it's wrong, and the kind of locator the experimental driver yields at run time.
const PAGE = 'http://www.foobar.com:3500/fixtures/experimental-driver-audit.html'

type Equals<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false

const expectExactType = <Actual, Expected>(..._notExpected: Equals<Actual, Expected> extends true ? [] : [actualTypeDiffers: never]) => {}

// `expectYield<string>()(cy.wrap('Jane'))` fails to compile unless the chain yields exactly `string`, and
// returns the chain, so assertions chain straight off it
const expectYield = <Expected>() => <S>(chain: Cypress.Chainable<S>, ..._notExpected: Equals<S, Expected> extends true ? [] : [yieldsAnotherType: never]) => chain

const kindOf = (value: unknown) => Reflect.get(Object(value), '__cypressLocator')

const yieldsElementLocator = <S>(chain: Cypress.Chainable<S>, ..._notALocator: Equals<S, Cypress.ElementLocator> extends true ? [] : [yieldsAnotherType: never]) => {
  chain.then((subject) => {
    expect(kindOf(subject)).to.eq('element')
  })
}

describe('experimental driver: the types match what commands yield', () => {
  beforeEach(() => {
    cy.visit(PAGE)
  })

  it('queries yield element locators', () => {
    yieldsElementLocator(cy.get('#list'))
    yieldsElementLocator(cy.get<HTMLInputElement>('#text'))
    yieldsElementLocator(cy.get('#list').find('li'))
    yieldsElementLocator(cy.contains('Two'))
    yieldsElementLocator(cy.contains('li', 'Two'))
    yieldsElementLocator(cy.getByRole('button', { name: 'Submit' }))
    yieldsElementLocator(cy.root())
    cy.get('#text').focus()
    yieldsElementLocator(cy.focused())
    yieldsElementLocator(cy.get('#host').shadow())
  })

  it('traversals yield element locators', () => {
    yieldsElementLocator(cy.get('li').first())
    yieldsElementLocator(cy.get('li').last())
    yieldsElementLocator(cy.get('li').eq(1))
    yieldsElementLocator(cy.get('li').filter('.two'))
    yieldsElementLocator(cy.get('li').not('.two'))
    yieldsElementLocator(cy.get('#list').children())
    yieldsElementLocator(cy.get('#list').children('li'))
    yieldsElementLocator(cy.get('#two').closest('ul'))
    yieldsElementLocator(cy.get('#two').parent())
    yieldsElementLocator(cy.get('#two').parents('ul'))
    yieldsElementLocator(cy.get('#two').parentsUntil('body'))
    yieldsElementLocator(cy.get('#two').siblings())
    yieldsElementLocator(cy.get('#two').next())
    yieldsElementLocator(cy.get('#two').nextAll())
    yieldsElementLocator(cy.get('li').first().nextUntil('li:last-child'))
    yieldsElementLocator(cy.get('#two').prev())
    yieldsElementLocator(cy.get('#two').prevAll('li'))
    yieldsElementLocator(cy.get('li').last().prevUntil('li:first-child'))
  })

  it('an alias yields what it holds', () => {
    cy.wrap({ name: 'Jane Doe' }).as('user')
    expectYield<{ name: string }>()(cy.get<{ name: string }>('@user')).its('name').should('eq', 'Jane Doe')
  })

  it('cy.document() yields a document locator', () => {
    expectYield<Cypress.DocumentLocator>()(cy.document()).then((subject) => {
      expect(kindOf(subject)).to.eq('document')
    })

    cy.document().its('title').should('eq', 'Audit Page')
  })

  it('.each() passes an element locator for each element', () => {
    cy.get('li').each((item, index, subject) => {
      expectExactType<typeof item, Cypress.ElementLocator>()
      expectExactType<typeof index, number>()
      expectExactType<typeof subject, Cypress.ElementLocator>()
      expect(kindOf(item)).to.eq('element')
    })
  })

  it('.its() and .invoke() read the element, and yield any', () => {
    expectYield<any>()(cy.get('#text').its('validationMessage')).should('eq', '')
    expectYield<any>()(cy.get('#text').invoke('getAttribute', 'id')).should('eq', 'text')
    expectYield<any>()(cy.get('li.item').invoke({ multiple: true }, 'getAttribute', 'class')).should('deep.equal', ['item', 'item two', 'item'])
    expectYield<any>()(cy.get('li').its('0.textContent')).should('eq', 'One')
  })

  it('subjects that aren\'t locators keep their public types', () => {
    expectYield<number>()(cy.wrap({ total: (): number => 42 }).invoke('total')).should('eq', 42)
    expectYield<string>()(cy.wrap({ name: 'Jane Doe' }).its('name')).should('eq', 'Jane Doe')

    cy.wrap(['Jane Doe', 'John Doe']).each((fullName: string) => {
      expect(fullName).to.match(/Doe$/)
    })
  })
})

// eslint-disable-next-line mocha/no-exports -- exports nothing: it makes TypeScript and webpack treat this spec as a module
export {}
