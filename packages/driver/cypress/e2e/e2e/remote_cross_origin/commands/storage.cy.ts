// eslint-disable-next-line mocha/no-exports -- exports nothing: it makes TypeScript and webpack treat this spec as a module
export {}

const setStorage = () => {
  cy.visit('http://localhost:3500/fixtures/set-storage.html?nums=1,2')
  cy.visit('http://www.foobar.com:3500/fixtures/set-storage.html?nums=3,4')
}

describe('experimental driver: storage in a cross-origin AUT', () => {
  beforeEach(() => {
    cy.visit('/fixtures/primary-origin.html')
    cy.get('a[data-cy="cross-origin-secondary-link"]').click()
  })

  it('.getAllLocalStorage', () => {
    setStorage()

    cy.getAllLocalStorage().should('deep.include', {
      'http://localhost:3500': {
        key1: 'value1',
        key2: 'value2',
      },
      'http://www.foobar.com:3500': {
        key3: 'value3',
        key4: 'value4',
      },
    })
  })

  it('.clearAllLocalStorage', () => {
    setStorage()

    cy.clearAllLocalStorage()
    cy.getAllLocalStorage().should('deep.equal', {})
  })

  it('.getAllSessionStorage', () => {
    setStorage()

    cy.getAllSessionStorage().should('deep.include', {
      'http://www.foobar.com:3500': {
        key13: 'value13',
        key14: 'value14',
      },
    })
  })

  it('.clearAllSessionStorage', () => {
    setStorage()

    cy.clearAllSessionStorage()
    cy.getAllSessionStorage().should('deep.equal', {})
  })

  it('.clearLocalStorage()', () => {
    cy.document().invoke('defaultView.localStorage.setItem', 'foo', 'bar')
    cy.document().invoke('defaultView.localStorage.getItem', 'foo').should('equal', 'bar')

    cy.clearLocalStorage()
    cy.document().invoke('defaultView.localStorage.getItem', 'foo').should('be.null')
  })

  it('.clearLocalStorage() matches a string key literally and a RegExp key anywhere in the name', () => {
    ['cart[items]', 'carti', 'app.theme', 'app-theme', 'themeColor'].forEach((key) => {
      cy.document().invoke('defaultView.localStorage.setItem', key, 'true')
    })

    cy.clearLocalStorage('cart[items]')
    cy.clearLocalStorage('app.theme')
    cy.document().invoke('defaultView.localStorage.getItem', 'cart[items]').should('be.null')
    cy.document().invoke('defaultView.localStorage.getItem', 'carti').should('equal', 'true')
    cy.document().invoke('defaultView.localStorage.getItem', 'app.theme').should('be.null')
    cy.document().invoke('defaultView.localStorage.getItem', 'app-theme').should('equal', 'true')

    cy.clearLocalStorage(/theme/)
    cy.document().invoke('defaultView.localStorage.getItem', 'app-theme').should('be.null')
    cy.document().invoke('defaultView.localStorage.getItem', 'themeColor').should('be.null')
    cy.document().invoke('defaultView.localStorage.getItem', 'carti').should('equal', 'true')
  })
})
