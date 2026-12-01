// bench-tags: typing, intercept, timers, navigation, request
const PRODUCTS = { method: 'GET', pathname: '/api/products' }
// The same instant the Playwright twin pauses its clock at.
const FROZEN_AT = Date.UTC(2026, 10, 1, 12, 0, 1)

const cardIds = ($cards: JQuery<HTMLElement>) => Cypress._.map($cards, (card) => Number(card.getAttribute('data-id')))

describe('Catalog search', () => {
  beforeEach(() => {
    // Admin specs add, reprice and delete products, and every count below is a seed fact.
    cy.resetDb()
  })

  it('sends a single debounced request while the user types quickly', () => {
    cy.intercept(PRODUCTS, cy.spy().as('productsRequest')).as('products')
    cy.clock(FROZEN_AT)
    cy.visit('/products')
    cy.wait('@products')
    cy.getByTest('product-card').should('have.length', 24)
    cy.get('@productsRequest').should('have.been.calledOnce')

    cy.getByTest('catalog-search').type('gran')
    cy.tick(200)
    cy.getByTest('catalog-search').type('ite')
    cy.tick(299)
    cy.location('search').should('eq', '')
    cy.get('@productsRequest').should('have.been.calledOnce')

    cy.tick(1)
    cy.location('search').should('eq', '?q=granite')
    cy.wait('@products').its('request.url').should((url) => {
      expect(new URL(url).searchParams.get('q')).to.eq('granite')
    })
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 36 products')
    cy.get('@productsRequest').should('have.been.calledTwice')
  })

  it('shows only products that match the query', () => {
    cy.visit('/products')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 1,000 products')

    cy.getByTest('catalog-search').type('headlamp')

    cy.location('search').should('eq', '?q=headlamp')
    cy.getByTest('catalog-query').should('have.text', 'headlamp')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–13 of 13 products')
    cy.getByTest('product-card-name').should('have.length', 13).each(($name) => {
      expect($name.text()).to.match(/\bHeadlamp\b/)
    })
    cy.get('[data-test="catalog-category-count"][data-id="Accessories"]').should('have.text', '13')
    cy.get('[data-test="catalog-category-count"][data-id="Tents"]').should('have.text', '0')
    cy.getByTest('catalog-page-status').should('have.text', 'Page 1 of 1')
  })

  it('shows the empty state when nothing matches', () => {
    cy.visit('/products')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 1,000 products')

    cy.getByTest('catalog-search').type('snowshoes')

    cy.location('search').should('eq', '?q=snowshoes')
    cy.getByTest('catalog-empty').should('be.visible').and('contain.text', 'No products match your filters')
    cy.getByTest('catalog-result-count').should('have.text', '')
    cy.getByTest('catalog-grid').should('not.exist')
    cy.getByTest('catalog-pagination').should('not.exist')
    cy.getByTest('catalog-category-count').should('have.length', 8).each(($count) => {
      expect($count.text()).to.eq('0')
    })

    cy.getByTest('catalog-empty-clear').click()
    cy.location('search').should('eq', '')
    cy.getByTest('catalog-search').should('have.value', '')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 1,000 products')
  })

  it('restores the full catalog when the search is cleared', () => {
    cy.visit('/products?q=granite')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 36 products')
    cy.getByTest('catalog-clear-filters').should('be.visible')

    cy.getByTest('catalog-search').clear()

    cy.location('search').should('eq', '')
    cy.getByTest('catalog-query').should('not.exist')
    cy.getByTest('catalog').find('h1').should('have.text', 'Shop all gear')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 1,000 products')
    cy.getByTest('product-card').first().should('have.attr', 'data-id', '1')
    cy.getByTest('catalog-clear-filters').should('not.exist')
  })

  it('keeps the query in the URL for deep links, back navigation and reloads', () => {
    cy.visit('/products?q=granite')
    cy.getByTest('catalog-search').should('have.value', 'granite')
    cy.getByTest('catalog-query').should('have.text', 'granite')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 36 products')
    cy.getByTest('product-card').should(($cards) => {
      expect(cardIds($cards).slice(0, 3)).to.deep.equal([2, 16, 24])
    })

    cy.getByTest('catalog-search').type('{selectall}summit')
    cy.location('search').should('eq', '?q=summit')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 46 products')
    cy.getByTest('product-card').first().should('have.attr', 'data-id', '1')

    cy.go('back')
    cy.location('search').should('eq', '?q=granite')
    cy.getByTest('catalog-search').should('have.value', 'granite')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 36 products')
    cy.getByTest('product-card').first().should('have.attr', 'data-id', '2')

    cy.reload()
    cy.location('search').should('eq', '?q=granite')
    cy.getByTest('catalog-search').should('have.value', 'granite')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 36 products')
  })

  it('matches the query regardless of letter case', () => {
    cy.visit('/products')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 1,000 products')

    cy.getByTest('catalog-search').type('SUMMIT Ridge')

    cy.location('search').should('eq', '?q=SUMMIT+Ridge')
    cy.getByTest('catalog-query').should('have.text', 'SUMMIT Ridge')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–3 of 3 products')
    cy.getByTest('product-card-name').first().should('have.text', 'Summit Ridge Shell Jacket')
    cy.request({ url: '/api/products', qs: { q: 'summit ridge' } }).its('body.items').then((items: Array<{ id: number }>) => {
      const lowerCaseIds = items.map((item) => item.id)

      expect(lowerCaseIds).to.deep.equal([1, 138, 610])
      cy.getByTest('product-card').should(($cards) => {
        expect(cardIds($cards)).to.deep.equal(lowerCaseIds)
      })
    })
  })

  it('takes a header search to the catalog', () => {
    cy.visit('/faq')
    cy.getByTest('header-search-input').type('  Granite  ')
    cy.getByTest('header-search-submit').click()

    cy.location('pathname').should('eq', '/products')
    cy.location('search').should('eq', '?q=Granite')
    cy.title().should('eq', 'Shop all gear · Fernhill Outfitters')
    cy.getByTest('nav-products').should('have.class', 'active')
    cy.getByTest('header-search-input').should('have.value', '')
    cy.getByTest('catalog-search').should('have.value', 'Granite')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 36 products')

    // A header search from a filtered catalog starts a fresh search.
    cy.get('[data-test="catalog-category"][data-id="Footwear"]').check()
    cy.location('search').should('eq', '?q=Granite&category=Footwear')
    cy.getByTest('header-search-input').type('stove{enter}')
    cy.location('search').should('eq', '?q=stove')
    cy.getByTest('catalog-search').should('have.value', 'stove')
    cy.get('[data-test="catalog-category"]:checked').should('not.exist')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–23 of 23 products')
  })

  it('handles special characters in the query', () => {
    cy.intercept(PRODUCTS).as('products')
    cy.visit('/products')
    cy.wait('@products')

    cy.getByTest('catalog-search').type('tent & tarp 100%')

    cy.location('search').should('eq', '?q=tent+%26+tarp+100%25')
    cy.wait('@products').its('request.url').should((url) => {
      const params = new URL(url).searchParams

      expect(params.get('q')).to.eq('tent & tarp 100%')
      expect([...params.keys()]).to.deep.equal(['q', 'page', 'pageSize'])
    })
    cy.getByTest('catalog-query').should('have.text', 'tent & tarp 100%')
    cy.getByTest('catalog-empty').should('be.visible')

    cy.getByTest('catalog-search').type('{selectall}two-door')
    cy.location('search').should('eq', '?q=two-door')
    cy.getByTest('product-card').should('have.length', 1).and('have.attr', 'data-id', '3')
    cy.getByTest('product-card-name').should('have.text', 'Cascade Crest Backpacking Tent')
  })
})

export {}
