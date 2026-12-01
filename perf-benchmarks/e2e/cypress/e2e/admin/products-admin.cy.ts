// bench-tags: typing, intercept, request, dom
import newProduct from '../../fixtures/admin-new-product.json'
import seed from '../../fixtures/admin-seed-products.json'
import { dataIds } from './admin-helpers'

const ERRORS = {
  name: 'Enter a product name (at least 3 characters)',
  category: 'Choose a category',
  price: 'Enter a price between 0.01 and 9999.99',
  stock: 'Enter a whole number of units',
}
const CREATE = { method: 'POST', pathname: '/api/admin/products' }

// What the create form sends for the fixture product.
const payload = {
  name: newProduct.name,
  category: newProduct.category,
  price: Number(newProduct.price),
  stock: Number(newProduct.stock),
  description: newProduct.description,
}

const row = (id: number) => cy.get(`[data-test="admin-products-row"][data-id="${id}"]`)
const toast = (variant: string) => cy.get(`[data-test="toast"][data-variant="${variant}"]`).getByTest('toast-message')

describe('Admin products', () => {
  beforeEach(() => {
    cy.resetDb()
    cy.login('admin')
    cy.visit('/admin/products')
    cy.getByTest('admin-products-row').should('have.length', 50)
  })

  after(() => {
    // Leave the seeded catalog for the specs that follow.
    cy.resetDb()
  })

  it('creates a product from the form', () => {
    cy.intercept(CREATE).as('createProduct')
    cy.title().should('eq', 'Products · Back office · Fernhill Outfitters')
    cy.getByTest('admin-products-count').should('have.text', '1,000 products')

    cy.getByTest('admin-product-name').type(newProduct.name)
    cy.getByTest('admin-product-category').select(newProduct.category)
    cy.getByTest('admin-product-price').type(newProduct.price)
    cy.getByTest('admin-product-stock').type(newProduct.stock)
    cy.getByTest('admin-product-description').type(newProduct.description)
    cy.getByTest('admin-product-description').should('have.value', newProduct.description)
    cy.getByTest('admin-product-submit').click()

    cy.wait('@createProduct').then(({ request, response }) => {
      expect(request.body).to.deep.equal(payload)
      expect(response?.statusCode).to.equal(201)
      expect(response?.body).to.include({ id: 1001, name: newProduct.name, category: 'Sleeping', price: 219.95, stock: 24, defaultVariantId: '1001-default', variantCount: 1 })
    })
    toast('success').should('have.text', `Created “${newProduct.name}”`)
    cy.getByTest('admin-products-count').should('have.text', '1,001 products')

    cy.getByTest('admin-products-row').first().should('have.attr', 'data-id', '1001').within(() => {
      cy.getByTest('admin-products-id').should('have.text', '1001')
      cy.getByTest('admin-products-name').should('have.text', newProduct.name)
      cy.getByTest('admin-products-category').should('have.text', 'Sleeping')
      cy.getByTest('admin-products-price').should('have.text', '$219.95')
      cy.getByTest('admin-products-stock').should('have.text', '24')
    })

    // The form is ready for the next product.
    ;['admin-product-name', 'admin-product-category', 'admin-product-price', 'admin-product-stock', 'admin-product-description'].forEach((field) => {
      cy.getByTest(field).should('have.value', '')
    })
  })

  it('shows validation errors', () => {
    cy.intercept(CREATE).as('createProduct')

    cy.getByTest('admin-product-submit').click()
    Object.entries(ERRORS).forEach(([field, message]) => {
      cy.getByTest(`admin-product-error-${field}`).should('have.text', message)
    })
    cy.getByTest('admin-product-name').should('have.attr', 'aria-invalid', 'true')

    // Still invalid: a two-letter name, a zero price and a fractional stock.
    cy.getByTest('admin-product-name').type('Ax')
    cy.getByTest('admin-product-category').select('Climbing')
    cy.getByTest('admin-product-price').type('0')
    cy.getByTest('admin-product-stock').type('2.5')
    cy.getByTest('admin-product-submit').click()
    cy.getByTest('admin-product-error-name').should('have.text', ERRORS.name)
    cy.getByTest('admin-product-error-category').should('not.exist')
    cy.getByTest('admin-product-error-price').should('have.text', ERRORS.price)
    cy.getByTest('admin-product-error-stock').should('have.text', ERRORS.stock)
    cy.get('@createProduct.all').should('have.length', 0)

    // Valid in the browser, but the server knows the name is taken.
    cy.getByTest('admin-product-name').clear().type(newProduct.duplicateName)
    cy.getByTest('admin-product-price').clear().type('189.99')
    cy.getByTest('admin-product-stock').clear().type('5')
    cy.getByTest('admin-product-submit').click()
    cy.wait('@createProduct').then(({ request, response }) => {
      expect(request.body).to.include({ name: newProduct.duplicateName, category: 'Climbing', price: 189.99, stock: 5 })
      expect(response?.statusCode).to.equal(422)
      expect(response?.body.fields).to.deep.equal({ name: 'A product with this name already exists' })
    })
    cy.getByTest('admin-product-error-name').should('have.text', 'A product with this name already exists')
    cy.getByTest('admin-product-error-price').should('not.exist')
    cy.getByTest('admin-product-error-stock').should('not.exist')
    cy.getByTest('admin-product-name').should('have.value', newProduct.duplicateName)
    cy.getByTest('admin-products-count').should('have.text', '1,000 products')
  })

  it('lists a new product in the storefront catalog', () => {
    cy.request('POST', '/api/admin/products', payload).its('body').should('include', { id: 1001, name: newProduct.name })

    cy.visit('/products?q=Moraine%20Ultralight')
    cy.getByTest('product-card').should('have.length', 1).first().should('have.attr', 'data-id', '1001').within(() => {
      cy.getByTest('product-card-name').should('have.text', newProduct.name).and('have.attr', 'href', '/products/1001')
      cy.getByTest('product-card-category').should('have.text', 'Sleeping')
      cy.getByTest('product-card-price').should('have.text', '$219.95')
      cy.getByTest('product-card-rating').should('have.text', 'No reviews yet')
      cy.getByTest('product-card-add').should('be.enabled')
    })

    // It is the newest product in its category.
    cy.visit('/products?category=Sleeping&sort=newest')
    cy.getByTest('product-card').first().should('have.attr', 'data-id', '1001').getByTest('product-card-name').click()

    cy.location('pathname').should('eq', '/products/1001')
    cy.getByTest('product-title').should('have.text', newProduct.name)
    cy.getByTest('product-sku').should('have.text', 'FH-1001')
    cy.getByTest('product-price').should('have.text', '$219.95')
    cy.getByTest('product-stock').should('have.attr', 'data-state', 'in-stock')
    cy.getByTest('product-description').should('have.text', newProduct.description)
    cy.getByTest('breadcrumb-category').should('have.text', 'Sleeping')
  })

  it('edits a product price', () => {
    cy.intercept({ method: 'PATCH', pathname: '/api/admin/products/1000' }).as('updatePrice')

    row(1000).within(() => {
      cy.getByTest('admin-products-name').should('have.text', 'Boulder Basin Headlamp')
      cy.getByTest('admin-products-price').should('have.text', '$52.99')

      // Escape cancels without saving.
      cy.getByTest('admin-products-edit-price').click()
      cy.getByTest('admin-products-price-input').should('be.focused').and('have.value', '52.99').type('{esc}')
      cy.getByTest('admin-products-price-input').should('not.exist')
      cy.getByTest('admin-products-price').should('have.text', '$52.99')

      // An out-of-range price is caught before any request.
      cy.getByTest('admin-products-edit-price').click()
      cy.getByTest('admin-products-price-input').clear().type('0')
      cy.getByTest('admin-products-price-save').click()
      cy.getByTest('admin-products-price-error').should('have.text', 'Enter a price between 0.01 and 9999.99')

      cy.getByTest('admin-products-price-input').clear().type('149.5{enter}')
    })

    cy.wait('@updatePrice').then(({ request, response }) => {
      expect(request.body).to.deep.equal({ price: 149.5 })
      expect(response?.statusCode).to.equal(200)
      expect(response?.body).to.include({ id: 1000, price: 149.5 })
    })
    toast('success').should('have.text', 'Updated the price of Boulder Basin Headlamp')
    row(1000).within(() => {
      cy.getByTest('admin-products-price').should('have.text', '$149.50')
      cy.getByTest('admin-products-price-input').should('not.exist')
    })
    cy.get('@updatePrice.all').should('have.length', 1)

    // Every variant now has the new price.
    cy.request('/api/products/1000').its('body.variants').should((variants: Array<{ price: number }>) => {
      expect(variants).to.have.length(3)
      expect(Cypress._.uniq(Cypress._.map(variants, 'price'))).to.deep.equal([149.5])
    })
  })

  it('deletes a product', () => {
    cy.intercept({ method: 'DELETE', pathname: /^\/api\/admin\/products\/\d+$/ }).as('deleteProduct')

    row(1000).within(() => {
      cy.getByTest('admin-products-delete').click()
      cy.getByTest('admin-products-delete-cancel').click()
      cy.getByTest('admin-products-delete-confirm').should('not.exist')

      cy.getByTest('admin-products-delete').click()
      cy.getByTest('admin-products-delete-confirm').should('have.text', 'Delete').click()
    })
    cy.wait('@deleteProduct').then(({ request, response }) => {
      expect(request.url).to.match(/\/api\/admin\/products\/1000$/)
      expect(response?.statusCode).to.equal(204)
    })
    toast('info').should('have.text', 'Deleted “Boulder Basin Headlamp”')
    row(1000).should('not.exist')
    cy.getByTest('admin-products-row').first().should('have.attr', 'data-id', '999')
    cy.getByTest('admin-products-count').should('have.text', '999 products')
    cy.request({ url: '/api/products/1000', failOnStatusCode: false }).its('status').should('eq', 404)

    // A featured product can't be deleted.
    cy.getByTest('admin-products-search').type('777')
    cy.location('search').should('eq', '?q=777')
    cy.getByTest('admin-products-row').should('have.length', 1).and('have.attr', 'data-id', '777')
    row(777).within(() => {
      cy.getByTest('admin-products-delete').click()
      cy.getByTest('admin-products-delete-confirm').click()
    })
    cy.wait('@deleteProduct').its('response.statusCode').should('eq', 409)
    toast('error').should('have.text', 'Featured products can\'t be deleted. Remove it from the featured list first.')
    row(777).getByTest('admin-products-delete').should('be.visible')
    cy.request('/api/products/777').its('status').should('eq', 200)
  })

  it('reflects 50 products seeded through the API in the table count', () => {
    const created: number[] = []

    seed.lines.forEach((line) => {
      seed.items.forEach((item) => {
        cy.request('POST', '/api/admin/products', { name: `${line} ${item.type}`, category: item.category, price: item.price, stock: item.stock })
          .then(({ status, body }) => {
            expect(status).to.equal(201)
            created.push(body.id)
          })
      })
    })
    cy.wrap(created).should('deep.equal', Cypress._.range(1001, 1051))

    cy.reload()
    cy.getByTest('admin-products-count').should('have.text', '1,050 products')
    cy.getByTest('admin-products-page-status').should('have.text', 'Page 1 of 21')
    cy.getByTest('admin-products-row').should('have.length', 50).then(dataIds).should('deep.equal', Cypress._.range(1050, 1000, -1))
    cy.getByTest('admin-products-row').first().getByTest('admin-products-name').should('have.text', 'Tamarack Down Quilt')

    cy.getByTest('admin-products-next').click()
    cy.location('search').should('eq', '?page=2')
    cy.getByTest('admin-products-page-status').should('have.text', 'Page 2 of 21')
    cy.getByTest('admin-products-row').first().should('have.attr', 'data-id', '1000')

    // Each seeded product line is searchable.
    cy.getByTest('admin-products-search').type('Ironbark')
    cy.location('search').should('eq', '?q=Ironbark')
    cy.getByTest('admin-products-count').should('have.text', '5 products')
    cy.getByTest('admin-products-row').should(($rows) => {
      expect(dataIds($rows)).to.deep.equal([1005, 1004, 1003, 1002, 1001])
    })
  })
})
