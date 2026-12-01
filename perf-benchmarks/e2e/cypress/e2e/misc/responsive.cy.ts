// bench-tags: dom, navigation, typing, files
import carts from '../../fixtures/checkout-carts.json'

const MOBILE = { width: 390, height: 844 }
const ONE_TRACK = /^\S+$/
const TWO_TRACKS = /^\S+ \S+$/

const drawerLink = (id: string) => cy.get(`[data-test="nav-drawer-link"][data-id="${id}"]`)

/** Yields the element's bounding box in the app window. */
const box = (id: string) => cy.getByTest(id).then(($el) => $el[0].getBoundingClientRect())

/** True while any part of the element is inside the window's viewport. */
const inViewport = ($el: JQuery<HTMLElement>) => {
  const rect = $el[0].getBoundingClientRect()
  const win = $el[0].ownerDocument.defaultView as Window

  return rect.bottom > 0 && rect.top < win.innerHeight && rect.right > 0 && rect.left < win.innerWidth
}

describe('Responsive layout', () => {
  it('swaps the nav for a hamburger and drawer on a phone', () => {
    cy.viewport(MOBILE.width, MOBILE.height)
    cy.visit('/')

    cy.getByTest('home-hero-title').should('be.visible')
    cy.getByTest('main-nav').should('not.be.visible')
    cy.getByTest('header-search').should('not.be.visible')
    cy.getByTest('palette-open').should('not.be.visible')
    cy.getByTest('nav-toggle').should('be.visible').and('have.attr', 'aria-expanded', 'false').click()

    cy.getByTest('nav-drawer').should('be.visible').and('have.attr', 'aria-modal', 'true')
    cy.getByTest('nav-toggle').should('have.attr', 'aria-expanded', 'true')
    cy.getByTest('nav-drawer-link')
      .then(($links) => Cypress._.map($links, (link) => link.getAttribute('data-id')))
      .should('deep.equal', ['products', 'journal', 'about', 'faq', 'contact', 'cart', 'login'])

    cy.getByTest('nav-drawer-search-input').type('tent{enter}')
    cy.getByTest('nav-drawer').should('not.exist')
    cy.location('search').should('eq', '?q=tent')
    cy.getByTest('product-card').first().should('have.attr', 'data-id', '3')

    cy.getByTest('nav-toggle').click()
    drawerLink('journal').click()
    cy.location('pathname').should('eq', '/journal')
    cy.getByTest('nav-drawer').should('not.exist')
    cy.title().should('eq', 'Journal · Fernhill Outfitters')
  })

  it('shops a product page with the iphone-x preset', () => {
    cy.viewport('iphone-x')
    cy.visit('/products/1')

    cy.window().its('innerWidth').should('eq', 375)
    cy.window().its('innerHeight').should('eq', 812)
    cy.getByTest('product-title').should('have.text', 'Summit Ridge Shell Jacket')

    // One column: the buy box sits under the gallery instead of beside it.
    box('product-gallery').then((gallery) => {
      box('product-buy-box').its('top').should('be.gte', gallery.bottom)
    })

    cy.getByTest('product-option-color').select('Moss')
    cy.getByTest('product-price').should('have.text', '$199.99')
    cy.getByTest('product-sku').should('have.text', 'FH-0001-S-MOS')
    cy.getByTest('product-add-to-cart').click()
    cy.getByTest('toast-message').should('have.text', 'Summit Ridge Shell Jacket added to your cart')
    cy.getByTest('header-cart-count').should('have.text', '1')

    cy.getByTest('nav-toggle').click()
    drawerLink('cart').should('have.text', 'Cart (1)').click()
    cy.location('pathname').should('eq', '/cart')
    cy.get('[data-test="cart-line"][data-id="1-s-moss"]').should('be.visible')
    box('cart-lines').then((lines) => {
      box('cart-summary').its('top').should('be.gte', lines.bottom)
    })
  })

  it('lays out the catalog and checkout in tablet columns', () => {
    cy.viewport('ipad-2')
    cy.login()
    cy.seedCart(carts.jacket)
    cy.visit('/products')

    cy.getByTest('nav-toggle').should('not.be.visible')
    cy.getByTest('main-nav').should('be.visible')
    cy.getByTest('product-card').should('have.length', 24)
    cy.getByTest('catalog-grid').should('have.css', 'grid-template-columns').and('match', TWO_TRACKS)
    box('catalog-filters').then((filters) => {
      box('catalog-grid').its('left').should('be.gte', filters.right)
    })

    cy.visit('/checkout')
    cy.getByTest('checkout-summary').should('have.attr', 'data-state', 'ready')
    // Below 900 px the order summary drops under the form, which keeps two field columns.
    box('checkout-shipping-form').then((form) => {
      box('checkout-summary').its('top').should('be.gte', form.bottom)
    })
    box('checkout-name').then((name) => {
      box('checkout-email').its('top').should('eq', name.top)
    })

    cy.viewport('ipad-2', 'landscape')
    cy.window().its('innerWidth').should('eq', 1024)
    box('checkout-shipping-form').then((form) => {
      box('checkout-summary').its('left').should('be.gte', form.right)
    })
  })

  it('scrolls the header away on a long phone page and brings it back when paging', () => {
    cy.viewport(MOBILE.width, MOBILE.height)
    cy.visit('/products')

    cy.getByTest('catalog-grid').should('have.css', 'grid-template-columns').and('match', ONE_TRACK)
    cy.getByTest('header').should(($header) => expect(inViewport($header)).to.eq(true))

    cy.getByTest('catalog-pagination').scrollIntoView()
    cy.window().its('scrollY').should('be.gt', 5000)
    cy.getByTest('header').should(($header) => expect(inViewport($header)).to.eq(false))

    cy.getByTest('catalog-page-next').click()
    cy.location('search').should('eq', '?page=2')
    cy.window().its('scrollY').should('eq', 0)
    cy.getByTest('header').should(($header) => expect(inViewport($header)).to.eq(true))
    cy.getByTest('nav-toggle').should('be.visible')
    cy.getByTest('product-card').first().should('have.attr', 'data-id', '25')
  })

  it('captures a screenshot of the mobile catalog', () => {
    let shot: { path: string, dimensions: { width: number, height: number } } | undefined

    cy.viewport('iphone-5')
    cy.visit('/products?category=Tents')
    cy.getByTest('product-card').should('have.length', 24)
    cy.getByTest('catalog-grid').should('have.css', 'grid-template-columns').and('match', ONE_TRACK)
    cy.getByTest('product-card-image').first().should('be.visible').and('have.prop', 'naturalWidth').and('be.gt', 0)

    cy.screenshot('responsive-mobile-catalog', {
      capture: 'viewport',
      onAfterScreenshot (_$el, details) {
        shot = details
      },
    })

    cy.then(() => {
      expect(shot?.dimensions).to.deep.equal({ width: 320, height: 568 })

      // A PNG starts with an 8-byte signature; the IHDR chunk then holds width and height.
      cy.readFile(String(shot?.path), null).then((png: Buffer) => {
        expect(png.subarray(1, 4).toString('ascii')).to.eq('PNG')
        expect(png.readUInt32BE(16)).to.eq(320)
        expect(png.readUInt32BE(20)).to.eq(568)
      })
    })
  })

  it('switches to the desktop header in landscape orientation', () => {
    cy.viewport('iphone-x')
    cy.visit('/products')
    cy.getByTest('nav-toggle').should('be.visible')
    cy.getByTest('catalog-grid').should('have.css', 'grid-template-columns').and('match', ONE_TRACK)

    cy.viewport('iphone-x', 'landscape')
    cy.window().its('innerWidth').should('eq', 812)
    cy.window().its('innerHeight').should('eq', 375)
    cy.getByTest('nav-toggle').should('not.be.visible')
    cy.getByTest('main-nav').find('a').should('have.length', 5).and('be.visible')
    cy.getByTest('catalog-grid').should('have.css', 'grid-template-columns').and('match', TWO_TRACKS)

    cy.getByTest('header-search-input').should('be.visible').type('granite{enter}')
    cy.location('search').should('eq', '?q=granite')
    cy.getByTest('catalog-query').should('have.text', 'granite')
    cy.getByTest('product-card').first().should('have.attr', 'data-id', '2')
  })
})
