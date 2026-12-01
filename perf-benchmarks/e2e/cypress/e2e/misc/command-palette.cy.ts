// bench-tags: typing, intercept, navigation, dom
const PAGE_IDS = [
  'page:/',
  'page:/products',
  'page:/cart',
  'page:/checkout',
  'page:/account',
  'page:/account/orders',
  'page:/account/addresses',
  'page:/account/preferences',
  'page:/account/data',
  'page:/journal',
  'page:/about',
  'page:/faq',
  'page:/contact',
]
const PALETTE_SEARCH = { method: 'GET', pathname: '/api/products', query: { pageSize: '5' } }

const itemIds = ($items: JQuery<HTMLElement>) => Cypress._.map($items, (item) => item.getAttribute('data-id'))
const selectedItem = () => cy.get('[data-test="palette-item"][aria-selected="true"]')
const productItems = () => cy.get('[data-test="palette-item"][data-kind="product"]')
const openPalette = () => cy.get('body').type('{ctrl}k')

describe('Command palette', () => {
  beforeEach(() => {
    // Product search results come from the seed, which admin specs change.
    cy.resetDb()
  })

  it('opens with Ctrl+K', () => {
    cy.visit('/faq')
    cy.getByTest('faq').should('be.visible')
    cy.getByTest('palette').should('not.exist')

    openPalette()

    cy.getByTest('palette').should('be.visible').and('have.attr', 'role', 'dialog')
    cy.getByTest('palette-input').should('have.focus').and('have.value', '')
    cy.getByTest('palette-group-recent').should('not.exist')
    cy.getByTest('palette-group-page').should('have.text', 'Pages')
    cy.getByTest('palette-item').should(($items) => expect(itemIds($items)).to.deep.equal(PAGE_IDS))
    selectedItem().should('have.length', 1).and('have.attr', 'data-id', 'page:/')

    // A mousedown on the backdrop closes it; the shortcut also works from a text field.
    cy.getByTest('palette-backdrop').click('topLeft')
    cy.getByTest('palette').should('not.exist')
    cy.getByTest('header-search-input').type('{ctrl}k')
    cy.getByTest('palette-input').should('have.focus')
    cy.getByTest('header-search-input').should('have.value', '')
  })

  it('filters pages and products as the user types', () => {
    cy.intercept(PALETTE_SEARCH).as('paletteSearch')
    cy.visit('/')
    openPalette()

    cy.getByTest('palette-input').type('ord')

    // No debounce: one product search per keystroke.
    cy.get('@paletteSearch.all').should('have.length', 3)
    cy.get('@paletteSearch.all').should((searches) => {
      const queries = Cypress._.map(searches, (search: any) => new URL(search.request.url).searchParams.get('q'))

      expect(queries).to.deep.equal(['o', 'or', 'ord'])
    })
    cy.getByTest('palette-item').should(($items) => {
      expect(itemIds($items)).to.deep.equal(['page:/account/orders', 'product:9', 'product:56', 'product:68', 'product:116', 'product:120'])
    })
    cy.getByTest('palette-group-page').should('exist')
    cy.getByTest('palette-group-product').should('exist')
    cy.get('[data-test="palette-item"][data-id="product:9"]').should('contain.text', 'Fjord Bluff Wind Shell').and('contain.text', '$104.99')
    cy.getByTest('palette-loading').should('not.exist')

    cy.getByTest('palette-input').type('{selectall}snowshoe')
    cy.getByTest('palette-empty').should('have.text', 'No results for “snowshoe”')
    cy.getByTest('palette-item').should('not.exist')
  })

  it('moves the selection with ArrowDown and ArrowUp', () => {
    cy.visit('/')
    openPalette()
    selectedItem().should('have.attr', 'data-id', 'page:/')

    cy.getByTest('palette-input').type('{downarrow}{downarrow}')
    selectedItem().should('have.attr', 'data-id', 'page:/cart')
    cy.getByTest('palette-input').should('have.attr', 'aria-activedescendant', 'palette-opt-2')

    cy.getByTest('palette-input').type('{uparrow}')
    selectedItem().should('have.attr', 'data-id', 'page:/products')

    // The selection wraps around at both ends.
    cy.getByTest('palette-input').type('{uparrow}{uparrow}')
    selectedItem().should('have.attr', 'data-id', 'page:/contact')
    cy.getByTest('palette-input').should('have.attr', 'aria-activedescendant', 'palette-opt-12')
    cy.getByTest('palette-input').type('{downarrow}')
    selectedItem().should('have.length', 1).and('have.attr', 'data-id', 'page:/')
  })

  it('opens the selected item with Enter', () => {
    cy.visit('/')
    openPalette()
    cy.getByTest('palette-input').type('summit')
    productItems().should(($items) => {
      expect(itemIds($items)).to.deep.equal(['product:1', 'product:39', 'product:86', 'product:121', 'product:138'])
    })

    cy.getByTest('palette-input').type('{downarrow}{downarrow}')
    selectedItem().should('have.attr', 'data-id', 'product:86').and('contain.text', 'Summit Point Softshell Jacket')
    cy.getByTest('palette-input').type('{enter}')

    cy.getByTest('palette').should('not.exist')
    cy.location('pathname').should('eq', '/products/86')
    cy.getByTest('product-title').should('have.text', 'Summit Point Softshell Jacket')
    cy.title().should('eq', 'Summit Point Softshell Jacket · Fernhill Outfitters')

    openPalette()
    cy.getByTest('palette-input').type('faq{enter}')
    cy.location('pathname').should('eq', '/faq')
    cy.getByTest('faq').should('be.visible')
    cy.getByTest('palette').should('not.exist')
  })

  it('closes with Escape without navigating or saving the query', () => {
    cy.visit('/about')
    openPalette()
    cy.getByTest('palette-input').type('tent')
    productItems().should('have.length', 5)

    cy.getByTest('palette-input').type('{esc}')

    cy.getByTest('palette').should('not.exist')
    cy.getByTest('palette-backdrop').should('not.exist')
    cy.location('pathname').should('eq', '/about')
    cy.window().its('localStorage').invoke('getItem', 'fh_palette_recent').should('be.null')

    // Reopening starts from an empty query.
    cy.getByTest('palette-open').click()
    cy.getByTest('palette-input').should('have.focus').and('have.value', '')
    cy.getByTest('palette-item').should('have.length', PAGE_IDS.length)
  })

  it('keeps recent queries in localStorage across reloads', () => {
    const origin = new URL(String(Cypress.config('baseUrl'))).origin

    cy.visit('/')
    openPalette()
    cy.getByTest('palette-input').type('granite')
    productItems().first().should('have.attr', 'data-id', 'product:2')
    cy.getByTest('palette-input').type('{enter}')
    cy.location('pathname').should('eq', '/products/2')
    cy.getByTest('product-title').should('have.text', 'Granite Pass Hiking Boot')

    openPalette()
    cy.getByTest('palette-input').type('headlamp')
    productItems().first().should('have.attr', 'data-id', 'product:152')
    cy.getByTest('palette-input').type('{enter}')
    cy.location('pathname').should('eq', '/products/152')
    cy.getByTest('product-title').should('have.text', 'Larch Ridge Headlamp')

    cy.getAllLocalStorage().then((storage) => {
      expect(JSON.parse(String(storage[origin].fh_palette_recent))).to.deep.equal(['headlamp', 'granite'])
    })

    cy.reload()
    cy.getByTest('product-title').should('have.text', 'Larch Ridge Headlamp')
    openPalette()
    cy.getByTest('palette-group-recent').should('have.text', 'Recent searches')
    cy.get('[data-test="palette-item"][data-kind="recent"]').should(($items) => {
      expect(itemIds($items)).to.deep.equal(['recent:headlamp', 'recent:granite'])
    })
    selectedItem().should('have.attr', 'data-id', 'recent:headlamp')

    // Enter on a recent query fills the input instead of navigating.
    cy.getByTest('palette-input').type('{downarrow}{enter}')
    cy.getByTest('palette-input').should('have.value', 'granite')
    productItems().first().should('have.attr', 'data-id', 'product:2')
    cy.location('pathname').should('eq', '/products/152')

    // Using it again moves it to the front without a duplicate.
    cy.getByTest('palette-input').type('{enter}')
    cy.location('pathname').should('eq', '/products/2')
    cy.getByTest('product-title').should('have.text', 'Granite Pass Hiking Boot')
    cy.getAllLocalStorage().then((storage) => {
      expect(JSON.parse(String(storage[origin].fh_palette_recent))).to.deep.equal(['granite', 'headlamp'])
    })
  })
})

export {}
