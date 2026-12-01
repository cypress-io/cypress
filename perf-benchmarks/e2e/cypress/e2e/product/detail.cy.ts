// bench-tags: navigation, dom, intercept, request, timers, typing
const dataIds = ($els: JQuery<HTMLElement>) => Cypress._.map($els, (el) => el.getAttribute('data-id'))

describe('Product detail', () => {
  beforeEach(() => {
    // Stock levels and prices are changed by checkout and admin specs; start from the seed.
    cy.resetDb()
  })

  it('renders product 1 details', () => {
    cy.intercept({ method: 'GET', pathname: '/api/products/1' }).as('product')
    cy.visit('/products/1')

    cy.wait('@product').then(({ response }) => {
      expect(response?.statusCode).to.equal(200)
      expect(response?.body).to.include({ id: 1, name: 'Summit Ridge Shell Jacket', category: 'Jackets', reviewCount: 37 })

      cy.getByTest('product-description').should('have.text', response?.body.description)
    })

    cy.title().should('eq', 'Summit Ridge Shell Jacket · Fernhill Outfitters')
    cy.getByTest('product-page').should('have.attr', 'data-id', '1')
    cy.getByTest('product-title').should('have.text', 'Summit Ridge Shell Jacket')
    cy.getByTest('product-category').should('have.text', 'Jackets')
    cy.getByTest('product-description').invoke('text').should('match', /^A fully seam-taped three-layer shell for long alpine days\./)
    cy.getByTest('product-rating').should('have.attr', 'data-rating', '4.2').and('contain.text', '4.2 (37)')

    cy.getByTest('product-buy-box').within(() => {
      cy.getByTest('product-price').should('have.text', '$189.99')
      cy.getByTest('product-stock').should('have.attr', 'data-state', 'in-stock').and('have.text', 'In stock')
      cy.getByTest('product-sku').should('have.text', 'FH-0001-S-SLT')
      cy.getByTest('product-option-size').should('have.value', 'S')
      cy.getByTest('product-option-color').should('have.value', 'Slate')
      cy.getByTest('product-qty').should('have.value', '1')
      cy.getByTest('product-add-to-cart').should('be.enabled').and('have.text', 'Add to cart')
    })

    cy.getByTest('product-main-image')
      .should('have.attr', 'data-index', '1')
      .and('have.attr', 'src', '/images/products/1/1.svg')
    cy.getByTest('product-thumb').should('have.length', 4)
  })

  it('a gallery thumbnail switches the main image', () => {
    cy.visit('/products/1')

    cy.getByTest('product-thumb').should('have.length', 4).first().should('have.attr', 'aria-pressed', 'true')

    cy.get('[data-test="product-thumb"][data-id="3"]').click()
    cy.getByTest('product-main-image')
      .should('have.attr', 'data-index', '3')
      .and('have.attr', 'src', '/images/products/1/3.svg')
      .and('have.attr', 'alt', 'Summit Ridge Shell Jacket, image 3 of 4')
      .and(($img) => {
        expect(($img[0] as HTMLImageElement).naturalWidth, 'loaded image width').to.be.greaterThan(0)
      })
    cy.get('[data-test="product-thumb"][aria-pressed="true"]').should('have.length', 1).and('have.attr', 'data-id', '3')

    cy.get('[data-test="product-thumb"][data-id="4"]').click()
    cy.getByTest('product-main-image').should('have.attr', 'data-index', '4').and('have.attr', 'src', '/images/products/1/4.svg')
    cy.get('[data-test="product-thumb"][data-id="3"]').should('have.attr', 'aria-pressed', 'false')
  })

  it('selecting a variant updates the SKU and price', () => {
    cy.visit('/products/1')
    cy.getByTest('product-sku').should('have.text', 'FH-0001-S-SLT')

    cy.getByTest('product-option-color').select('Moss')
    cy.getByTest('product-sku').should('have.text', 'FH-0001-S-MOS')
    cy.getByTest('product-price').should('have.text', '$199.99')
    cy.getByTest('product-stock').should('have.attr', 'data-state', 'low-stock').and('have.text', 'Only 4 left')

    cy.getByTest('product-option-size').select('M')
    cy.getByTest('product-sku').should('have.text', 'FH-0001-M-MOS')
    cy.getByTest('product-price').should('have.text', '$199.99')
    cy.getByTest('product-stock').should('have.text', 'Only 2 left')

    cy.getByTest('product-option-color').select('Slate')
    cy.getByTest('product-sku').should('have.text', 'FH-0001-M-SLT')
    cy.getByTest('product-price').should('have.text', '$189.99')
    cy.getByTest('product-stock').should('have.attr', 'data-state', 'in-stock').and('have.text', 'In stock')

    cy.getByTest('product-add-to-cart').click()
    cy.getByTest('header-cart-count').should('have.text', '1')
    cy.window()
      .its('localStorage')
      .invoke('getItem', 'fh_cart')
      .then((raw) => JSON.parse(String(raw)))
      .should('deep.equal', [{ productId: 1, variantId: '1-m-slate', qty: 1 }])
  })

  it('out-of-stock size L is disabled', () => {
    cy.request('/api/products/1').its('body.variants').then((variants: Array<{ id: string, options: Record<string, string>, stock: number, inStock: boolean }>) => {
      const large = variants.filter((v) => v.options.Size === 'L')

      expect(large.map((v) => v.id)).to.deep.equal(['1-l-slate', '1-l-moss'])
      expect(large.map((v) => [v.stock, v.inStock])).to.deep.equal([[0, false], [0, false]])
    })

    cy.visit('/products/1')
    cy.getByTest('product-option-size').find('option').should('have.length', 3)
    cy.getByTest('product-option-size').find('option[value="L"]').should('be.disabled').and('have.text', 'L (out of stock)')
    cy.getByTest('product-option-size').find('option:enabled').should(($options) => {
      expect(Cypress._.map($options, 'value')).to.deep.equal(['S', 'M'])
    })

    cy.getByTest('product-option-color').select('Moss')
    cy.getByTest('product-sku').should('have.text', 'FH-0001-S-MOS')
    cy.getByTest('product-option-size').find('option[value="L"]').should('be.disabled').and('have.text', 'L (out of stock)')
    cy.getByTest('product-option-color').find('option:disabled').should('not.exist')
  })

  it('the quantity stepper stays within 1–10', () => {
    cy.visit('/products/1')
    cy.getByTest('product-qty').should('have.value', '1').and('have.attr', 'max', '10')
    cy.getByTest('product-qty-decrease').should('be.disabled')

    Cypress._.times(9, () => {
      cy.getByTest('product-qty-increase').click()
    })
    cy.getByTest('product-qty').should('have.value', '10')
    cy.getByTest('product-qty-increase').should('be.disabled')

    cy.getByTest('product-qty-decrease').should('be.enabled').click()
    cy.getByTest('product-qty').should('have.value', '9')

    cy.getByTest('product-qty').type('{selectall}25')
    cy.getByTest('product-qty').should('have.value', '10')
    cy.getByTest('product-qty').type('{selectall}0')
    cy.getByTest('product-qty').should('have.value', '1')
    cy.getByTest('product-qty-decrease').should('be.disabled')

    // M in Moss has only 2 left, so the upper bound follows the variant's stock.
    cy.getByTest('product-qty-increase').click().click().click()
    cy.getByTest('product-qty').should('have.value', '4')
    cy.getByTest('product-option-color').select('Moss')
    cy.getByTest('product-option-size').select('M')
    cy.getByTest('product-qty').should('have.value', '2').and('have.attr', 'max', '2')
    cy.getByTest('product-qty-increase').should('be.disabled')
  })

  it('add to cart shows a toast that auto-dismisses after 4 s', () => {
    cy.clock(Date.UTC(2026, 10, 1, 12))
    cy.visit('/products/1')
    cy.getByTest('product-title').should('have.text', 'Summit Ridge Shell Jacket')

    cy.getByTest('product-qty-increase').click()
    cy.getByTest('product-add-to-cart').click()

    cy.getByTest('toast')
      .should('have.length', 1)
      .and('have.attr', 'data-variant', 'success')
      .getByTest('toast-message')
      .should('have.text', 'Summit Ridge Shell Jacket added to your cart')
    cy.getByTest('header-cart-count').should('have.text', '2')

    cy.tick(3999)
    // Toasts are pointer-events: none, which Cypress 13's visibility check reads as covered,
    // so check the toast is still there and that its close button (pointer-events: auto) is visible.
    cy.getByTest('toast').should('have.length', 1).getByTest('toast-message').should('have.text', 'Summit Ridge Shell Jacket added to your cart')
    cy.getByTest('toast-close').should('be.visible')

    cy.tick(1)
    cy.getByTest('toast').should('not.exist')
    cy.getByTest('header-cart-count').should('have.text', '2')
  })

  it('recently viewed products are stored in localStorage', () => {
    const origin = new URL(String(Cypress.config('baseUrl'))).origin

    // The page records a view after it renders, so wait for the stored list
    // before the next visit unloads the page.
    cy.visit('/products/4')
    cy.getByTest('product-title').should('have.text', 'Basalt Point Titanium Pot')
    cy.window().its('localStorage').invoke('getItem', 'fh_recent').should('eq', '[4]')
    cy.visit('/products/3')
    cy.getByTest('product-title').should('have.text', 'Cascade Crest Backpacking Tent')
    cy.window().its('localStorage').invoke('getItem', 'fh_recent').should('eq', '[3,4]')
    cy.visit('/products/1')
    cy.getByTest('product-title').should('have.text', 'Summit Ridge Shell Jacket')

    cy.getByTest('recently-viewed-item').should(($items) => {
      expect(dataIds($items)).to.deep.equal(['3', '4'])
    })
    cy.getAllLocalStorage().then((storage) => {
      expect(JSON.parse(String(storage[origin].fh_recent))).to.deep.equal([1, 3, 4])
    })

    cy.get('[data-test="recently-viewed-item"][data-id="4"]').find('a').click()
    cy.location('pathname').should('eq', '/products/4')
    cy.getByTest('product-title').should('have.text', 'Basalt Point Titanium Pot')
    cy.getByTest('recently-viewed-item').should(($items) => {
      expect(dataIds($items)).to.deep.equal(['1', '3'])
    })
    cy.window().its('localStorage').invoke('getItem', 'fh_recent').should('eq', '[4,1,3]')
  })

  it('breadcrumbs navigate back to the category', () => {
    cy.visit('/products/1')

    cy.getByTest('breadcrumbs').within(() => {
      cy.getByTest('breadcrumb-home').should('have.attr', 'href', '/')
      cy.getByTest('breadcrumb-products').should('have.text', 'Shop').and('have.attr', 'href', '/products')
      cy.getByTest('breadcrumb-current').should('have.text', 'Summit Ridge Shell Jacket').and('have.attr', 'aria-current', 'page')
      cy.getByTest('breadcrumb-category').should('have.text', 'Jackets').and('have.attr', 'href', '/products?category=Jackets').click()
    })

    cy.location('pathname').should('eq', '/products')
    cy.location('search').should('eq', '?category=Jackets')
    cy.title().should('eq', 'Shop all gear · Fernhill Outfitters')
    cy.get('[data-test="catalog-category"][data-id="Jackets"]').should('be.checked')
    cy.getByTest('catalog-result-count').should('have.text', 'Showing 1–24 of 114 products')
    cy.getByTest('product-card').should('have.length', 24).first().should('have.attr', 'data-id', '1')
    cy.getByTest('product-card-category').each(($category) => {
      expect($category).to.have.text('Jackets')
    })

    cy.go('back')
    cy.location('pathname').should('eq', '/products/1')
    cy.getByTest('product-title').should('have.text', 'Summit Ridge Shell Jacket')
  })
})

// A module, so these top-level helpers stay local to this spec.
export {}
