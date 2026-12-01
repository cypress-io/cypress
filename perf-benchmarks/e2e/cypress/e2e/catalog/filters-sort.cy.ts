// bench-tags: dom, typing, navigation
const cardIds = ($cards: JQuery<HTMLElement>) => Cypress._.map($cards, (card) => Number(card.getAttribute('data-id')))
const amounts = ($prices: JQuery<HTMLElement>) => Cypress._.map($prices, (price) => Number(String(price.textContent).replace(/[$,]/g, '')))
const ratings = ($ratings: JQuery<HTMLElement>) => Cypress._.map($ratings, (rating) => Number(rating.getAttribute('data-rating')))
const ascending = (values: number[]) => [...values].sort((a, b) => a - b)
const descending = (values: number[]) => [...values].sort((a, b) => b - a)

const category = (name: string) => cy.get(`[data-test="catalog-category"][data-id="${name}"]`)
const facet = (name: string) => cy.get(`[data-test="catalog-category-count"][data-id="${name}"]`)

describe('Catalog filters and sorting', () => {
  beforeEach(() => {
    // Admin specs add, reprice and delete products, and every count below is a seed fact.
    cy.resetDb()
  })

  it('filters by a single category', () => {
    cy.visit('/products?page=3')
    cy.getByTest('catalog-page-status').should('have.text', 'Page 3 of 42')

    category('Tents').check()

    cy.location('search').should('eq', '?category=Tents')
    category('Tents').should('be.checked')
    cy.get('[data-test="catalog-category"]:checked').should('have.length', 1)
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 120 products')
    cy.getByTest('catalog-page-status').should('have.text', 'Page 1 of 5')
    cy.getByTest('product-card-category').should('have.length', 24).each(($category) => {
      expect($category.text()).to.eq('Tents')
    })
    // Facet counts ignore the category filter itself.
    facet('Tents').should('have.text', '120')
    facet('Packs').should('have.text', '125')

    category('Tents').uncheck()
    cy.location('search').should('eq', '')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 1,000 products')
  })

  it('combines several categories', () => {
    cy.visit('/products')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 1,000 products')

    category('Tents').check()
    cy.location('search').should('eq', '?category=Tents')
    category('Packs').check()

    cy.location('search').should('eq', '?category=Tents&category=Packs')
    cy.get('[data-test="catalog-category"]:checked').should('have.length', 2)
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 245 products')
    cy.getByTest('catalog-page-status').should('have.text', 'Page 1 of 11')
    cy.getByTest('product-card').should(($cards) => {
      expect(cardIds($cards).slice(0, 4)).to.deep.equal([3, 7, 13, 14])
    })
    cy.getByTest('product-card-category').should('have.length', 24).each(($category) => {
      expect($category.text()).to.be.oneOf(['Tents', 'Packs'])
    })

    category('Tents').uncheck()
    cy.location('search').should('eq', '?category=Packs')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 125 products')
    cy.getByTest('product-card').first().should('have.attr', 'data-id', '13')
  })

  it('filters by a price range', () => {
    cy.visit('/products')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 1,000 products')

    cy.getByTest('catalog-min-price').type('50')
    cy.getByTest('catalog-max-price').type('100')

    cy.location('search').should('eq', '?minPrice=50&maxPrice=100')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 190 products')
    cy.getByTest('product-card-price').should(($prices) => {
      expect($prices).to.have.length(24)
      amounts($prices).forEach((amount) => expect(amount).to.be.within(50, 100))
    })
    facet('Tents').should('have.text', '3')
    facet('Accessories').should('have.text', '49')

    cy.getByTest('catalog-max-price').type('{selectall}20')
    cy.getByTest('catalog-price-error').should('have.text', 'Min price can\'t be more than max price')
    cy.getByTest('catalog-min-price').should('have.attr', 'aria-invalid', 'true')
    cy.getByTest('catalog-max-price').should('have.attr', 'aria-invalid', 'true')
    cy.location('search').should('eq', '?minPrice=50&maxPrice=100')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 190 products')
  })

  it('sorts by price from low to high', () => {
    cy.visit('/products')
    cy.getByTest('catalog-sort').should('have.value', 'relevance')

    cy.getByTest('catalog-sort').select('price-asc')

    cy.location('search').should('eq', '?sort=price-asc')
    cy.getByTest('catalog-sort').find('option:selected').should('have.text', 'Price: low to high')
    cy.getByTest('product-card').first().should('have.attr', 'data-id', '157')
    cy.getByTest('product-card-price').first().should('have.text', '$9.99')
    cy.getByTest('product-card-price').should(($prices) => {
      expect($prices).to.have.length(24)
      expect(amounts($prices)).to.deep.equal(ascending(amounts($prices)))
    })
  })

  it('sorts by price from high to low', () => {
    cy.visit('/products')
    cy.getByTest('catalog-sort').should('have.value', 'relevance')

    cy.getByTest('catalog-sort').select('Price: high to low')

    cy.location('search').should('eq', '?sort=price-desc')
    cy.getByTest('catalog-sort').should('have.value', 'price-desc')
    cy.getByTest('product-card').should(($cards) => {
      expect(cardIds($cards).slice(0, 3)).to.deep.equal([77, 149, 193])
    })
    cy.getByTest('product-card-price').should(($prices) => {
      expect($prices).to.have.length(24)
      expect(amounts($prices).slice(0, 3)).to.deep.equal([499.99, 499.99, 499.99])
      expect(amounts($prices)).to.deep.equal(descending(amounts($prices)))
    })
  })

  it('sorts by rating', () => {
    cy.visit('/products')
    cy.getByTest('catalog-sort').should('have.value', 'relevance')

    cy.getByTest('catalog-sort').select('rating')

    cy.location('search').should('eq', '?sort=rating')
    cy.getByTest('catalog-sort').find('option:selected').should('have.text', 'Top rated')
    cy.getByTest('product-card').first().should('have.attr', 'data-id', '171').within(() => {
      cy.getByTest('product-card-name').should('have.text', 'Juniper Hollow Fleece Hoodie')
      cy.getByTest('product-card-rating').should('contain.text', '5.0 (8)')
    })
    cy.getByTest('product-card-rating').should(($ratings) => {
      expect($ratings).to.have.length(24)
      expect(ratings($ratings)).to.deep.equal(descending(ratings($ratings)))
    })
  })

  it('combines search, categories, a price limit and a sort order', () => {
    cy.visit('/products')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 1,000 products')

    cy.getByTest('catalog-search').type('summit')
    cy.location('search').should('eq', '?q=summit')
    category('Packs').check()
    cy.location('search').should('eq', '?q=summit&category=Packs')
    category('Tents').check()
    cy.location('search').should('eq', '?q=summit&category=Packs&category=Tents')
    cy.getByTest('catalog-max-price').type('200')
    cy.location('search').should('eq', '?q=summit&category=Packs&category=Tents&maxPrice=200')
    cy.getByTest('catalog-sort').select('price-asc')
    cy.location('search').should('eq', '?q=summit&category=Packs&category=Tents&maxPrice=200&sort=price-asc')

    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–7 of 7 products')
    cy.getByTest('product-card').should(($cards) => {
      expect(cardIds($cards)).to.deep.equal([283, 138, 981, 278, 965, 269, 638])
    })
    cy.getByTest('product-card-category').each(($category) => {
      expect($category.text()).to.be.oneOf(['Packs', 'Tents'])
    })
    cy.getByTest('product-card-price').should(($prices) => {
      expect(amounts($prices)).to.deep.equal([43.99, 72.99, 108.99, 112.99, 133.99, 170.99, 183.99])
    })
    facet('Packs').should('have.text', '5')
    facet('Tents').should('have.text', '2')
    facet('Jackets').should('have.text', '8')
  })

  it('resets the filters but keeps the sort order and page size', () => {
    const filtered = '?q=summit&category=Packs&minPrice=50&maxPrice=300&sort=price-desc&pageSize=48'

    cy.visit(`/products${filtered}`)
    cy.getByTest('catalog-search').should('have.value', 'summit')
    cy.get('[data-test="catalog-category"]:checked').should('have.length', 1).and('have.attr', 'data-id', 'Packs')
    cy.getByTest('catalog-min-price').should('have.value', '50')
    cy.getByTest('catalog-max-price').should('have.value', '300')
    cy.getByTest('catalog-sort').should('have.value', 'price-desc')
    cy.getByTest('catalog-page-size').should('have.value', '48')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–11 of 11 products')
    cy.getByTest('product-card').first().should('have.attr', 'data-id', '962')

    cy.getByTest('catalog-clear-filters').click()

    cy.location('search').should('eq', '?sort=price-desc&pageSize=48')
    cy.getByTest('catalog-search').should('have.value', '')
    cy.get('[data-test="catalog-category"]:checked').should('not.exist')
    cy.getByTest('catalog-min-price').should('have.value', '')
    cy.getByTest('catalog-max-price').should('have.value', '')
    cy.getByTest('catalog-sort').should('have.value', 'price-desc')
    cy.getByTest('catalog-page-size').should('have.value', '48')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–48 of 1,000 products')
    cy.getByTest('product-card').first().should('have.attr', 'data-id', '77')
    cy.getByTest('catalog-clear-filters').should('not.exist')

    cy.go('back')
    cy.location('search').should('eq', filtered)
    category('Packs').should('be.checked')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–11 of 11 products')
  })
})

export {}
