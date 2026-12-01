// bench-tags: navigation, dom
import users from '../../fixtures/users.json'

const ava = users.customer
const DEFAULT_PREFS = { theme: 'system', currency: 'USD', compact: false }
const LIGHT_BACKGROUND = 'rgb(251, 250, 247)'
const DARK_BACKGROUND = 'rgb(18, 24, 27)'

const storedPrefs = () => cy.window().its('localStorage').invoke('getItem', 'fh_prefs')
const expectStoredPrefs = (expected: typeof DEFAULT_PREFS) => {
  storedPrefs().should((raw) => expect(JSON.parse(String(raw))).to.deep.equal(expected))
}

describe('Account preferences', () => {
  beforeEach(() => {
    cy.resetDb()
    cy.login()
    cy.visit('/account/preferences')
    cy.getByTest('prefs-form').should('be.visible')
  })

  it('switches the theme on html[data-theme] and saves it to localStorage', () => {
    cy.title().should('eq', 'Preferences · Fernhill Outfitters')
    cy.get('html').should('have.attr', 'data-theme', 'system')
    cy.getByTest('prefs-theme-system').should('be.checked')
    cy.getByTest('prefs-saved').should('have.text', '')

    cy.getByTest('prefs-theme-dark').check()
    cy.get('html').should('have.attr', 'data-theme', 'dark')
    cy.get('body').should('have.css', 'background-color', DARK_BACKGROUND)
    cy.getByTest('prefs-saved').should('have.text', 'Preferences saved')
    expectStoredPrefs({ ...DEFAULT_PREFS, theme: 'dark' })

    cy.getByTest('prefs-theme-light').check()
    cy.get('html').should('have.attr', 'data-theme', 'light')
    cy.get('body').should('have.css', 'background-color', LIGHT_BACKGROUND)
    expectStoredPrefs({ ...DEFAULT_PREFS, theme: 'light' })
  })

  it('reformats prices on every page after a currency change', () => {
    cy.getByTest('prefs-currency').should('have.value', 'USD')
    cy.getByTest('prefs-currency-example').should('have.text', '$100.00')

    cy.getByTest('prefs-currency').select('EUR')
    cy.getByTest('prefs-currency-example').should('have.text', '€92.00')

    cy.getByTest('account-nav-orders').click()
    cy.get('[data-test="account-order-row"][data-id="1497"]').getByTest('account-order-total').should('have.text', '€949.38')

    cy.visit('/products/1')
    cy.getByTest('product-title').should('have.text', 'Summit Ridge Shell Jacket')
    cy.getByTest('product-price').should('have.text', '€174.79')

    cy.visit('/account/preferences')
    cy.getByTest('prefs-currency').should('have.value', 'EUR').select('GBP')
    cy.getByTest('prefs-currency-example').should('have.text', '£79.00')

    cy.getByTest('header-search-input').type('summit{enter}')
    cy.location('pathname').should('eq', '/products')
    cy.location('search').should('eq', '?q=summit')
    cy.get('[data-test="product-card"][data-id="1"]').getByTest('product-card-price').should('have.text', '£150.09')
    expectStoredPrefs({ ...DEFAULT_PREFS, currency: 'GBP' })
  })

  it('toggles compact mode on the body', () => {
    cy.get('body').should('not.have.class', 'compact').and('have.css', 'font-size', '16px')

    cy.getByTest('prefs-compact').should('not.be.checked').check()
    cy.get('body').should('have.class', 'compact').and('have.css', 'font-size', '14px')
    expectStoredPrefs({ ...DEFAULT_PREFS, compact: true })

    cy.getByTest('prefs-compact').uncheck()
    cy.get('body').should('not.have.class', 'compact').and('have.css', 'font-size', '16px')
    expectStoredPrefs(DEFAULT_PREFS)
  })

  it('keeps the preferences after a reload', () => {
    cy.getByTest('prefs-theme-dark').check()
    cy.getByTest('prefs-currency').select('EUR')
    cy.getByTest('prefs-compact').check()
    cy.get('body').should('have.class', 'compact')

    cy.reload()
    cy.get('html').should('have.attr', 'data-theme', 'dark')
    cy.get('body').should('have.class', 'compact')
    cy.getByTest('prefs-theme-dark').should('be.checked')
    cy.getByTest('prefs-currency').should('have.value', 'EUR')
    cy.getByTest('prefs-compact').should('be.checked')
    cy.getByTest('prefs-currency-example').should('have.text', '€92.00')
    cy.getByTest('prefs-saved').should('have.text', '')

    cy.visit('/')
    cy.get('html').should('have.attr', 'data-theme', 'dark')
    cy.get('body').should('have.class', 'compact')
    cy.get('[data-test="home-featured-grid"] [data-test="product-card"][data-id="1"]')
      .getByTest('product-card-price')
      .should('have.text', '€174.79')
  })

  it('falls back to the defaults when localStorage is cleared', () => {
    cy.getByTest('prefs-theme-dark').check()
    cy.getByTest('prefs-currency').select('GBP')
    cy.getByTest('prefs-compact').check()
    cy.get('body').should('have.class', 'compact')
    expectStoredPrefs({ theme: 'dark', currency: 'GBP', compact: true })

    cy.clearLocalStorage()
    cy.reload()

    cy.get('html').should('have.attr', 'data-theme', 'system')
    cy.get('body').should('not.have.class', 'compact')
    cy.getByTest('prefs-theme-system').should('be.checked')
    cy.getByTest('prefs-currency').should('have.value', 'USD')
    cy.getByTest('prefs-compact').should('not.be.checked')
    cy.getByTest('prefs-currency-example').should('have.text', '$100.00')
    storedPrefs().should('be.null')
    // Clearing storage leaves the session cookie alone, so Ava is still signed in.
    cy.getByTest('account-email').should('have.text', ava.email)
  })

  it('lists the stored keys with getAllLocalStorage', () => {
    cy.getByTest('prefs-theme-dark').check()
    cy.getByTest('prefs-currency').select('GBP')
    cy.getByTest('prefs-compact').check()
    cy.get('body').should('have.class', 'compact')

    cy.visit('/products/1')
    cy.getByTest('product-title').should('have.text', 'Summit Ridge Shell Jacket')
    cy.getByTest('product-price').should('have.text', '£150.09')
    // The view is recorded once the product has loaded.
    cy.window().its('localStorage').invoke('getItem', 'fh_recent').should('equal', '[1]')

    cy.getAllLocalStorage().then((storage) => {
      const origin = new URL(String(Cypress.config('baseUrl'))).origin

      expect(Object.keys(storage)).to.deep.equal([origin])
      expect(Object.keys(storage[origin]).sort()).to.deep.equal(['fh_prefs', 'fh_recent'])
      expect(JSON.parse(String(storage[origin].fh_prefs))).to.deep.equal({ theme: 'dark', currency: 'GBP', compact: true })
      expect(JSON.parse(String(storage[origin].fh_recent))).to.deep.equal([1])
    })
  })
})
