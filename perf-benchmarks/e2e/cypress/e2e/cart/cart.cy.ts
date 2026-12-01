// bench-tags: dom, intercept, navigation, typing
import carts from '../../fixtures/product-cart-carts.json'

const QUOTE = { method: 'POST', pathname: '/api/cart/quote' }
const PROMO = { method: 'POST', pathname: '/api/cart/promo' }

const line = (variantId: string) => cy.get(`[data-test="cart-line"][data-id="${variantId}"]`)
const storedCart = () => cy.window().its('localStorage').invoke('getItem', 'fh_cart').then((raw) => JSON.parse(String(raw)))

describe('Cart', () => {
  beforeEach(() => {
    // Quotes use live prices and stock, which admin and checkout specs change.
    cy.resetDb()
  })

  it('adding several items updates the header badge', () => {
    cy.visit('/')
    cy.getByTest('header-cart-count').should('not.exist')

    cy.get('[data-test="home-featured-grid"] [data-test="product-card"][data-id="14"]').within(() => {
      cy.getByTest('product-card-add').click()
    })
    cy.getByTest('toast-message').should('have.text', 'Glacier Mesa Backpacking Tent added to your cart')
    cy.getByTest('header-cart-count').should('have.text', '1')

    cy.get('[data-test="home-featured-grid"] [data-test="product-card"][data-id="1"]').getByTest('product-card-name').click()
    cy.location('pathname').should('eq', '/products/1')
    cy.getByTest('product-title').should('have.text', 'Summit Ridge Shell Jacket')
    cy.getByTest('product-qty-increase').click()
    cy.getByTest('product-add-to-cart').click()
    cy.getByTest('header-cart-count').should('have.text', '3')

    cy.visit('/products/4')
    cy.getByTest('product-title').should('have.text', 'Basalt Point Titanium Pot')
    cy.getByTest('product-add-to-cart').click()
    cy.getByTest('header-cart-count').should('have.text', '4')
    cy.getByTest('header-cart').should('have.attr', 'aria-label', 'Cart, 4 items').click()

    cy.location('pathname').should('eq', '/cart')
    cy.getByTest('cart-line').should('have.length', 3)
    cy.getByTest('cart-item-count').should('have.text', '4 items')
    line('1-s-slate').getByTest('cart-line-qty').should('have.text', '2')
    line('14-1p').getByTest('cart-line-qty').should('have.text', '1')
    line('4-default').getByTest('cart-line-qty').should('have.text', '1')
    storedCart().should('deep.equal', [
      { productId: 14, variantId: '14-1p', qty: 1 },
      { productId: 1, variantId: '1-s-slate', qty: 2 },
      { productId: 4, variantId: '4-default', qty: 1 },
    ])
  })

  it('a quantity change re-quotes and updates the subtotal', () => {
    cy.seedCart(carts.jacketAndPots)
    cy.intercept(QUOTE).as('quote')
    cy.visit('/cart')

    cy.wait('@quote').its('response.body.subtotal').should('eq', 279.97)
    cy.getByTest('cart-subtotal').should('have.text', '$279.97')
    line('4-default').within(() => {
      cy.getByTest('cart-line-price').should('have.text', '$44.99')
      cy.getByTest('cart-line-total').should('have.text', '$89.98')
      cy.getByTest('cart-line-increase').click()
      cy.getByTest('cart-line-qty').should('have.text', '3')
    })

    cy.wait('@quote').then(({ request, response }) => {
      expect(request.body).to.deep.equal({
        lines: [
          { productId: 1, variantId: '1-s-slate', qty: 1 },
          { productId: 4, variantId: '4-default', qty: 3 },
        ],
        shippingMethod: 'standard',
      })
      expect(response?.body).to.include({ itemCount: 4, subtotal: 324.96, shipping: 0, total: 324.96 })
    })
    line('4-default').getByTest('cart-line-total').should('have.text', '$134.97')
    cy.getByTest('cart-subtotal').should('have.text', '$324.96')
    cy.getByTest('cart-item-count').should('have.text', '4 items')
    cy.getByTest('cart-total').should('have.text', '$324.96')
    cy.getByTest('header-cart-count').should('have.text', '4')

    line('4-default').getByTest('cart-line-decrease').click()
    cy.wait('@quote').its('request.body.lines.1.qty').should('eq', 2)
    cy.getByTest('cart-subtotal').should('have.text', '$279.97')
    cy.getByTest('cart-summary').should('have.attr', 'data-state', 'ready')
  })

  it('removing an item re-quotes the cart', () => {
    cy.seedCart(carts.jacketAndPots)
    cy.intercept(QUOTE).as('quote')
    cy.visit('/cart')
    cy.wait('@quote')
    cy.getByTest('cart-line').should('have.length', 2)
    cy.getByTest('header-cart-count').should('have.text', '3')

    line('1-s-slate').getByTest('cart-line-remove').click()

    cy.getByTest('toast').should('have.attr', 'data-variant', 'info').getByTest('toast-message').should('have.text', 'Removed Summit Ridge Shell Jacket from your cart')
    cy.getByTest('cart-line').should('have.length', 1).and('have.attr', 'data-id', '4-default')
    cy.getByTest('header-cart-count').should('have.text', '2')
    cy.wait('@quote').its('request.body.lines').should('have.length', 1)
    cy.getByTest('cart-item-count').should('have.text', '2 items')
    cy.getByTest('cart-subtotal').should('have.text', '$89.98')
    storedCart().should('deep.equal', [{ productId: 4, variantId: '4-default', qty: 2 }])
  })

  it('an empty cart shows the empty state', () => {
    cy.intercept(QUOTE, cy.spy().as('quote'))
    cy.visit('/cart')

    cy.title().should('eq', 'Your cart · Fernhill Outfitters')
    cy.getByTest('cart-empty').within(() => {
      cy.get('h1').should('have.text', 'Your cart is empty')
      cy.getByTest('cart-continue-shopping').should('have.attr', 'href', '/products')
    })
    cy.getByTest('cart-page').should('not.exist')
    cy.getByTest('header-cart-count').should('not.exist')
    cy.getByTest('header-cart').should('have.attr', 'aria-label', 'Cart, 0 items')
    cy.get('@quote').should('not.have.been.called')

    cy.getByTest('cart-continue-shopping').click()
    cy.location('pathname').should('eq', '/products')
    cy.getByTest('product-card').should('have.length', 24)
  })

  it('the cart persists across a reload', () => {
    cy.intercept(QUOTE).as('quote')
    cy.visit('/products/4')
    cy.getByTest('product-title').should('have.text', 'Basalt Point Titanium Pot')
    cy.getByTest('product-add-to-cart').click()
    cy.getByTest('header-cart').click()

    cy.wait('@quote')
    line('4-default').getByTest('cart-line-increase').click()
    cy.wait('@quote').its('response.body.subtotal').should('eq', 89.98)
    cy.getByTest('cart-subtotal').should('have.text', '$89.98')

    cy.reload()
    cy.wait('@quote').its('request.body.lines').should('deep.equal', [{ productId: 4, variantId: '4-default', qty: 2 }])
    cy.location('pathname').should('eq', '/cart')
    line('4-default').getByTest('cart-line-qty').should('have.text', '2')
    cy.getByTest('cart-subtotal').should('have.text', '$89.98')
    cy.getByTest('header-cart-count').should('have.text', '2')
    storedCart().should('deep.equal', [{ productId: 4, variantId: '4-default', qty: 2 }])
  })

  it('SAVE10 applies 10%', () => {
    cy.seedCart(carts.twoJackets)
    cy.intercept(QUOTE).as('quote')
    cy.intercept(PROMO).as('promo')
    cy.visit('/cart')
    cy.wait('@quote')
    cy.getByTest('cart-subtotal').should('have.text', '$379.98')
    cy.getByTest('cart-discount').should('not.exist')

    cy.getByTest('cart-promo-input').type('save10')
    cy.getByTest('cart-promo-apply').click()

    cy.wait('@promo').then(({ request, response }) => {
      expect(request.body).to.deep.equal({ code: 'save10' })
      expect(response?.statusCode).to.equal(200)
      expect(response?.body).to.deep.equal({ code: 'SAVE10', kind: 'percent', value: 10, description: '10% off your order' })
    })
    cy.wait('@quote').its('request.body.promoCode').should('eq', 'SAVE10')

    cy.getByTest('cart-promo-applied').should('contain.text', '10% off your order')
    cy.getByTest('cart-promo-code').should('have.text', 'SAVE10')
    cy.getByTest('cart-discount').should('have.text', '$38.00')
    cy.getByTest('cart-shipping').should('have.text', 'Free')
    cy.getByTest('cart-total').should('have.text', '$341.98')
    cy.window().its('localStorage').invoke('getItem', 'fh_promo').should('eq', 'SAVE10')
  })

  it('EXPIRED20 and an unknown code show their errors', () => {
    cy.seedCart(carts.twoJackets)
    cy.intercept(QUOTE).as('quote')
    cy.intercept(PROMO).as('promo')
    cy.visit('/cart')
    cy.wait('@quote')

    cy.getByTest('cart-promo-input').type('EXPIRED20')
    cy.getByTest('cart-promo-apply').click()
    cy.wait('@promo').its('response.statusCode').should('eq', 400)
    cy.getByTest('cart-promo-error').should('have.text', 'This code has expired')
    cy.getByTest('cart-promo-input').should('have.attr', 'aria-invalid', 'true')

    cy.getByTest('cart-promo-input').clear().type(carts.unknownPromoCode)
    cy.getByTest('cart-promo-apply').click()
    cy.wait('@promo').then(({ request, response }) => {
      expect(request.body).to.deep.equal({ code: carts.unknownPromoCode })
      expect(response?.statusCode).to.equal(404)
      expect(response?.body).to.deep.equal({ error: 'Code not found' })
    })
    cy.getByTest('cart-promo-error').should('have.text', 'Code not found')

    cy.getByTest('cart-promo-applied').should('not.exist')
    cy.getByTest('cart-discount').should('not.exist')
    cy.getByTest('cart-total').should('have.text', '$379.98')
    cy.get('@quote.all').should('have.length', 1)
    cy.window().its('localStorage').invoke('getItem', 'fh_promo').should('be.null')
  })

  it('FREESHIP zeroes shipping', () => {
    cy.seedCart(carts.onePot)
    cy.intercept(QUOTE).as('quote')
    cy.visit('/cart')

    cy.wait('@quote')
    cy.getByTest('cart-shipping').should('have.text', '$5.99')
    cy.getByTest('cart-total').should('have.text', '$50.98')
    cy.getByTest('cart-free-shipping-hint').should('have.text', 'Free standard shipping on orders over $100.00.')

    cy.getByTest('cart-shipping-method').select('express')
    cy.wait('@quote').its('request.body.shippingMethod').should('eq', 'express')
    cy.getByTest('cart-shipping').should('have.text', '$14.99')
    cy.getByTest('cart-total').should('have.text', '$59.98')
    cy.getByTest('cart-free-shipping-hint').should('not.exist')

    cy.getByTest('cart-promo-input').type('FREESHIP')
    cy.getByTest('cart-promo-apply').click()
    cy.wait('@quote').then(({ request, response }) => {
      expect(request.body).to.include({ promoCode: 'FREESHIP', shippingMethod: 'express' })
      expect(response?.body).to.include({ subtotal: 44.99, discount: 0, shipping: 0, total: 44.99 })
    })
    cy.getByTest('cart-promo-code').should('have.text', 'FREESHIP')
    cy.getByTest('cart-shipping').should('have.text', 'Free')
    cy.getByTest('cart-discount').should('not.exist')
    cy.getByTest('cart-total').should('have.text', '$44.99')
  })
})
