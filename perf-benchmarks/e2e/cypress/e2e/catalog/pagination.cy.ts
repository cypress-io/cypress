// bench-tags: dom, navigation
const dataIds = ($els: JQuery<HTMLElement>) => Cypress._.map($els, (el) => Number(el.getAttribute('data-id')))
const pageButton = (page: number) => cy.get(`[data-test="catalog-page"][data-id="${page}"]`)
const currentPage = () => cy.get('[data-test="catalog-page"][aria-current="page"]')

describe('Catalog pagination', () => {
  beforeEach(() => {
    // Admin specs add and delete products, which would change the page count.
    cy.resetDb()
  })

  it('moves to the next and the previous page', () => {
    cy.visit('/products')
    cy.getByTest('catalog-page-status').should('have.text', 'Page 1 of 42')
    cy.getByTest('catalog-page-prev').should('be.disabled')

    cy.getByTest('catalog-page-next').click()

    cy.location('search').should('eq', '?page=2')
    cy.getByTest('catalog-page-status').should('have.text', 'Page 2 of 42')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 25–48 of 1,000 products')
    cy.getByTest('product-card').should('have.length', 24).first().should('have.attr', 'data-id', '25')
    cy.getByTest('catalog-page-prev').should('be.enabled')

    cy.getByTest('catalog-page-prev').click()

    cy.location('search').should('eq', '')
    cy.getByTest('catalog-page-status').should('have.text', 'Page 1 of 42')
    cy.getByTest('product-card').first().should('have.attr', 'data-id', '1')
    cy.getByTest('catalog-page-prev').should('be.disabled')
  })

  it('jumps to a numbered page', () => {
    cy.visit('/products')
    cy.getByTest('catalog-page').should(($pages) => expect(dataIds($pages)).to.deep.equal([1, 2, 42]))
    currentPage().should('have.attr', 'data-id', '1')

    pageButton(2).click()
    cy.location('search').should('eq', '?page=2')
    cy.getByTest('catalog-page').should(($pages) => expect(dataIds($pages)).to.deep.equal([1, 2, 3, 42]))

    pageButton(3).click()
    cy.location('search').should('eq', '?page=3')
    cy.getByTest('catalog-page').should(($pages) => expect(dataIds($pages)).to.deep.equal([1, 2, 3, 4, 42]))
    currentPage().should('have.length', 1).and('have.attr', 'data-id', '3')
    cy.getByTest('catalog-pagination').find('.ellipsis').should('have.length', 1)
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 49–72 of 1,000 products')
    cy.getByTest('product-card').first().should('have.attr', 'data-id', '49')
  })

  it('changes the page size and starts again from page 1', () => {
    cy.visit('/products?page=3')
    cy.getByTest('catalog-page-status').should('have.text', 'Page 3 of 42')
    cy.getByTest('catalog-page-size').should('have.value', '24')

    cy.getByTest('catalog-page-size').select('48')

    cy.location('search').should('eq', '?pageSize=48')
    cy.getByTest('product-card').should('have.length', 48)
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–48 of 1,000 products')
    cy.getByTest('catalog-page-status').should('have.text', 'Page 1 of 21')

    cy.getByTest('catalog-page-size').select('96')

    cy.location('search').should('eq', '?pageSize=96')
    cy.getByTest('product-card').should('have.length', 96).last().should('have.attr', 'data-id', '96')
    cy.getByTest('catalog-page-status').should('have.text', 'Page 1 of 11')
    cy.getByTest('catalog-page').last().should('have.attr', 'data-id', '11')
  })

  it('shows a partial last page', () => {
    cy.visit('/products')
    cy.getByTest('catalog-page-status').should('have.text', 'Page 1 of 42')

    pageButton(42).click()

    cy.location('search').should('eq', '?page=42')
    cy.getByTest('catalog-page-status').should('have.text', 'Page 42 of 42')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 985–1,000 of 1,000 products')
    cy.getByTest('product-card').should(($cards) => {
      expect(dataIds($cards)).to.deep.equal(Cypress._.range(985, 1001))
    })
    cy.getByTest('catalog-page-next').should('be.disabled')
    cy.getByTest('catalog-page-prev').should('be.enabled')
    cy.getByTest('catalog-page').should(($pages) => expect(dataIds($pages)).to.deep.equal([1, 41, 42]))
    currentPage().should('have.attr', 'data-id', '42')
  })

  it('opens a deep-linked page with its filters', () => {
    cy.visit('/products?category=Tents&page=3')

    cy.get('[data-test="catalog-category"][data-id="Tents"]').should('be.checked')
    cy.getByTest('catalog-page-status').should('have.text', 'Page 3 of 5')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 49–72 of 120 products')
    currentPage().should('have.attr', 'data-id', '3')
    cy.getByTest('product-card').first().should('have.attr', 'data-id', '376')

    cy.getByTest('catalog-page-next').click()

    cy.location('search').should('eq', '?category=Tents&page=4')
    cy.getByTest('catalog-page-status').should('have.text', 'Page 4 of 5')
    cy.getByTest('product-card').first().should('have.attr', 'data-id', '587')
  })

  it('scrolls back to the top when the page changes', () => {
    cy.visit('/products')
    cy.getByTest('product-card').should('have.length', 24)

    cy.scrollTo('bottom')
    cy.window().its('scrollY').should('be.greaterThan', 1000)
    cy.getByTest('catalog-page-next').click()

    cy.location('search').should('eq', '?page=2')
    cy.getByTest('product-card').first().should('have.attr', 'data-id', '25')
    cy.window().its('scrollY').should('eq', 0)

    cy.scrollTo('bottom')
    cy.window().its('scrollY').should('be.greaterThan', 1000)
    pageButton(3).click()

    cy.location('search').should('eq', '?page=3')
    cy.getByTest('product-card').first().should('have.attr', 'data-id', '49')
    cy.window().its('scrollY').should('eq', 0)
  })
})

export {}
