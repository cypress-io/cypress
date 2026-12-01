// bench-tags: intercept, request, dom, navigation
const PRODUCTS = { method: 'GET', pathname: '/api/products' }
const LOAD_ERROR = 'We couldn\'t load products. Check your connection and try again.'

const cardIds = ($cards: JQuery<HTMLElement>) => Cypress._.map($cards, (card) => Number(card.getAttribute('data-id')))
// A 25% markdown, rounded to cents.
const salePrice = (price: number) => Math.round(price * 75) / 100

describe('Catalog with stubbed responses', () => {
  beforeEach(() => {
    // The live responses below are checked against seed prices and counts.
    cy.resetDb()
  })

  it('renders exactly the products from a fixture stub', () => {
    cy.intercept(PRODUCTS, { fixture: 'catalog-stub-products.json' }).as('products')
    cy.visit('/products')
    cy.wait('@products')

    cy.getByTest('product-card').should('have.length', 3).then(cardIds).should('deep.equal', [1201, 1202, 1203])
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–3 of 3 products')
    cy.getByTest('catalog-page-status').should('have.text', 'Page 1 of 1')
    cy.getByTest('catalog-page-next').should('be.disabled')

    cy.get('[data-test="product-card"][data-id="1201"]').within(() => {
      cy.getByTest('product-card-name').should('have.text', 'Ptarmigan Ridge 2P Tent').and('have.attr', 'href', '/products/1201')
      cy.getByTest('product-card-category').should('have.text', 'Tents')
      cy.getByTest('product-card-price').should('have.text', '$279.00').parent().should('have.text', 'From $279.00')
      cy.getByTest('product-card-rating').should('have.attr', 'data-rating', '4.6').and('contain.text', '4.6 (31)')
      cy.getByTest('product-card-add').should('be.enabled').and('have.text', 'Add to cart')
    })
    cy.get('[data-test="product-card"][data-id="1202"]').within(() => {
      cy.getByTest('product-card-price').should('have.text', '$149.50').parent().should('have.text', '$149.50')
      cy.getByTest('product-card-rating').should('have.attr', 'data-rating', '').and('have.text', 'No reviews yet')
    })
    cy.get('[data-test="product-card"][data-id="1203"]').within(() => {
      cy.getByTest('product-card-name').should('have.text', 'Kestrel Point Merino Hoodie')
      cy.getByTest('product-card-add').should('be.disabled').and('have.text', 'Out of stock')
    })
    cy.get('[data-test="catalog-category-count"][data-id="Tents"]').should('have.text', '1')
    cy.get('[data-test="catalog-category-count"][data-id="Kitchen"]').should('have.text', '0')
  })

  it('shows the empty state for an empty stubbed response', () => {
    cy.intercept({ ...PRODUCTS, query: { q: 'tent' } }, { fixture: 'catalog-empty.json' }).as('emptySearch')
    cy.visit('/products?q=tent')
    cy.wait('@emptySearch')

    cy.getByTest('catalog-empty').should('be.visible').and('contain.text', 'No products match your filters')
    cy.getByTest('catalog-result-count').should('have.text', '')
    cy.getByTest('catalog-grid').should('not.exist')
    cy.getByTest('catalog-category-count').should('have.length', 8).each(($count) => {
      expect($count.text()).to.eq('0')
    })

    // Only the search is stubbed: clearing it loads the live catalog.
    cy.getByTest('catalog-empty-clear').click()
    cy.location('search').should('eq', '')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 1,000 products')
    cy.get('@emptySearch.all').should('have.length', 1)
  })

  it('recovers from a server error when Retry is clicked', () => {
    cy.intercept({ ...PRODUCTS, times: 1 }, { statusCode: 500, body: { error: 'Search is temporarily unavailable' } }).as('failedProducts')
    cy.visit('/products')
    cy.wait('@failedProducts').its('response.statusCode').should('eq', 500)

    cy.getByTest('catalog-error').should('be.visible').and('contain.text', LOAD_ERROR)
    cy.getByTest('catalog-grid').should('not.exist')
    cy.getByTest('catalog-result-count').should('have.text', '')

    cy.getByTest('catalog-retry').click()

    cy.getByTest('catalog-error').should('not.exist')
    cy.getByTest('product-card').should('have.length', 24)
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 1,000 products')
    cy.get('@failedProducts.all').should('have.length', 1)
  })

  it('shows the loading skeleton until a slow response arrives', () => {
    cy.intercept(PRODUCTS, { fixture: 'catalog-stub-products.json', delay: 1500 }).as('slowProducts')
    cy.visit('/products')

    cy.getByTest('catalog-skeleton').should('be.visible').find('.card-skeleton').should('have.length', 12)
    cy.getByTest('catalog-skeleton').parent().should('have.attr', 'aria-busy', 'true')
    cy.getByTest('catalog-grid').should('not.exist')
    cy.getByTest('catalog-result-count').should('have.text', '')

    cy.wait('@slowProducts')

    cy.getByTest('catalog-skeleton').should('not.exist')
    cy.getByTest('catalog-grid').parent().should('have.attr', 'aria-busy', 'false')
    cy.getByTest('product-card').should('have.length', 3)
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–3 of 3 products')
  })

  it('shows the error state when the network request fails', () => {
    cy.visit('/products')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 1,000 products')
    cy.intercept({ ...PRODUCTS, query: { category: 'Tents' } }, { forceNetworkError: true }).as('offline')

    cy.get('[data-test="catalog-category"][data-id="Tents"]').check()

    cy.wait('@offline').should('have.property', 'error')
    cy.location('search').should('eq', '?category=Tents')
    cy.getByTest('catalog-error').should('be.visible').and('contain.text', LOAD_ERROR)
    cy.getByTest('catalog-grid').should('not.exist')
    cy.getByTest('catalog-pagination').should('not.exist')

    // Only Tents requests fail, so the other filters still work.
    cy.get('[data-test="catalog-category"][data-id="Tents"]').uncheck()
    cy.location('search').should('eq', '')
    cy.getByTest('catalog-error').should('not.exist')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 1,000 products')
  })

  it('renders prices rewritten in the live response', () => {
    cy.intercept(PRODUCTS, (req) => {
      req.continue((res) => {
        res.body.items = res.body.items.map((item: { price: number }) => ({ ...item, price: salePrice(item.price) }))
      })
    }).as('salePrices')
    cy.visit('/products')

    cy.wait('@salePrices').its('response.body.items.0').should('include', { id: 1, price: 142.49 })
    cy.get('[data-test="product-card"][data-id="1"]').getByTest('product-card-price').should('have.text', '$142.49')
    cy.get('[data-test="product-card"][data-id="2"]').getByTest('product-card-price').should('have.text', '$172.49')
    cy.get('[data-test="product-card"][data-id="4"]').getByTest('product-card-price').should('have.text', '$33.74')
    // The rewrite happened in the browser only.
    cy.request('/api/products/1').its('body.price').should('eq', 189.99)
  })

  it('sends the filters as query parameters with JSON headers', () => {
    cy.intercept(PRODUCTS).as('products')
    cy.visit('/products?q=tent&category=Tents&sort=price-asc&pageSize=48')

    cy.wait('@products').then(({ request, response }) => {
      const url = new URL(request.url)

      expect(request.method).to.eq('GET')
      expect(url.pathname).to.eq('/api/products')
      expect(Object.fromEntries(url.searchParams)).to.deep.equal({ q: 'tent', category: 'Tents', sort: 'price-asc', page: '1', pageSize: '48' })
      expect(request.headers).to.have.property('accept', 'application/json')
      expect(response?.statusCode).to.eq(200)
      expect(response?.headers).to.have.property('cache-control', 'no-store')
      expect(response?.headers['content-type']).to.match(/^application\/json/)
      expect(response?.body).to.include({ total: 120, page: 1, pageSize: 48, totalPages: 3, sort: 'price-asc' })
    })
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–48 of 120 products')

    cy.getByTest('catalog-page-next').click()

    cy.wait('@products').its('request.url').should((url) => {
      expect(Object.fromEntries(new URL(url).searchParams)).to.deep.equal({ q: 'tent', category: 'Tents', sort: 'price-asc', page: '2', pageSize: '48' })
    })
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 49–96 of 120 products')
  })

  it('renders a stubbed category list on the home page', () => {
    cy.intercept('GET', '/api/categories', { fixture: 'catalog-categories.json' }).as('categories')
    cy.visit('/')
    cy.wait('@categories')

    cy.getByTest('home-category').should(($tiles) => {
      expect(Cypress._.map($tiles, (tile) => tile.getAttribute('data-id'))).to.deep.equal(['Sleeping', 'Tents', 'Kitchen'])
    })
    cy.getByTest('home-category-count').should(($counts) => {
      expect(Cypress._.map($counts, (count) => count.textContent)).to.deep.equal(['42 products', '18 products', '1 product'])
    })

    cy.get('[data-test="home-category"][data-id="Kitchen"]').should('have.attr', 'href', '/products?category=Kitchen').click()

    cy.location('pathname').should('eq', '/products')
    cy.location('search').should('eq', '?category=Kitchen')
    cy.get('[data-test="catalog-category"][data-id="Kitchen"]').should('be.checked')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 138 products')
  })
})

export {}
