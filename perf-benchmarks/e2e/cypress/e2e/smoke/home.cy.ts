// bench-tags: navigation, dom, typing
const FEATURED_IDS = [1, 14, 27, 101, 233, 342, 518, 777]

describe('Home page', () => {
  beforeEach(() => {
    cy.visit('/')
  })

  it('shows the hero, the featured products in order and every category', () => {
    cy.title().should('eq', 'Fernhill Outfitters · Gear for every trail')
    cy.getByTest('home-hero-title').should('have.text', 'Gear for every trail')

    cy.getByTest('home-featured-grid')
      .getByTest('product-card')
      .should('have.length', 8)
      .then(($cards) => Cypress._.map($cards, (card) => Number(card.getAttribute('data-id'))))
      .should('deep.equal', FEATURED_IDS)

    cy.getByTest('home-category')
      .should('have.length', 8)
      .first()
      .should('have.attr', 'data-id', 'Jackets')
      .and('have.attr', 'href', '/products?category=Jackets')
  })

  it('searches the catalog from the header', () => {
    cy.getByTest('header-search-input').type('summit{enter}')

    cy.location('pathname').should('eq', '/products')
    cy.location('search').should('eq', '?q=summit')
    cy.getByTest('catalog-query').should('have.text', 'summit')
    cy.getByTest('product-card')
      .first()
      .should('have.attr', 'data-id', '1')
      .and('contain.text', 'Summit Ridge Shell Jacket')
  })

  it('adds a featured product to the cart', () => {
    cy.getByTest('header-cart-count').should('not.exist')

    cy.get('[data-test="home-featured-grid"] [data-test="product-card"][data-id="1"]').within(() => {
      cy.getByTest('product-card-add').click()
    })

    cy.getByTest('toast-message').should('have.text', 'Summit Ridge Shell Jacket added to your cart')
    cy.getByTest('header-cart-count').should('have.text', '1')
    cy.window()
      .its('localStorage')
      .invoke('getItem', 'fh_cart')
      .then((raw) => JSON.parse(String(raw)))
      .should('deep.equal', [{ productId: 1, variantId: '1-s-slate', qty: 1 }])
  })
})
