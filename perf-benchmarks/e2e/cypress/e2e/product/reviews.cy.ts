// bench-tags: intercept, request, typing, dom, navigation
import users from '../../fixtures/users.json'
import reviewFixtures from '../../fixtures/product-cart-reviews.json'

const { review, tooShort } = reviewFixtures
const REVIEWS = { method: 'GET', pathname: '/api/products/1/reviews' }
const CREATE_REVIEW = { method: 'POST', pathname: '/api/products/1/reviews' }
const SEED_HISTOGRAM = { 1: 0, 2: 0, 3: 9, 4: 12, 5: 16 }

const ratings = ($els: JQuery<HTMLElement>) => Cypress._.map($els, (el) => Number(el.getAttribute('data-rating')))

describe('Product reviews', () => {
  beforeEach(() => {
    // Publishing a review changes product 1's count, average and histogram.
    cy.resetDb()
  })

  it('pages through all 37 reviews of product 1', () => {
    const seen = new Set<string>()
    const collectIds = () => cy.getByTest('review-item').each(($item) => {
      seen.add(String($item.attr('data-id')))
    })

    cy.intercept(REVIEWS).as('reviews')
    cy.visit('/products/1')

    cy.wait('@reviews').its('request.url').should('include', 'sort=newest&page=1')
    cy.getByTest('reviews-total').should('have.text', '37 reviews')
    cy.getByTest('reviews-page-status').should('have.text', 'Page 1 of 4')
    cy.getByTest('reviews-prev').should('be.disabled')
    cy.getByTest('review-item').should('have.length', 10).first().within(() => {
      cy.getByTest('review-title').should('have.text', 'Solid choice')
      cy.getByTest('review-author').should('have.text', 'Sofia M.')
      cy.getByTest('review-rating').should('have.attr', 'data-rating', '4')
    })
    collectIds()

    for (const page of [2, 3, 4]) {
      cy.getByTest('reviews-next').click()
      cy.wait('@reviews').its('request.url').should('include', `page=${page}`)
      cy.getByTest('reviews-page-status').should('have.text', `Page ${page} of 4`)
      cy.getByTest('reviews-list').should('have.attr', 'aria-busy', 'false')
      cy.getByTest('review-item').should('have.length', page === 4 ? 7 : 10)
      collectIds()
    }

    cy.getByTest('reviews-next').should('be.disabled')
    cy.getByTest('reviews-prev').should('be.enabled')
    cy.wrap(seen).its('size').should('eq', 37)
  })

  it('sorts reviews by rating', () => {
    cy.intercept(REVIEWS).as('reviews')
    cy.visit('/products/1')
    cy.wait('@reviews')
    cy.getByTest('reviews-next').click()
    cy.wait('@reviews')
    cy.getByTest('reviews-page-status').should('have.text', 'Page 2 of 4')

    cy.getByTest('reviews-sort').select('Lowest rated').should('have.value', 'lowest')
    cy.wait('@reviews').its('request.url').should('include', 'sort=lowest&page=1')
    cy.getByTest('reviews-page-status').should('have.text', 'Page 1 of 4')
    cy.getByTest('review-rating').should(($ratings) => {
      const values = ratings($ratings)

      expect(values).to.have.length(10)
      expect(values[0]).to.equal(3)
      expect(values).to.deep.equal([...values].sort((a, b) => a - b))
    })

    cy.getByTest('reviews-sort').select('Highest rated').should('have.value', 'highest')
    cy.wait('@reviews').its('request.url').should('include', 'sort=highest&page=1')
    cy.getByTest('review-rating').should(($ratings) => {
      expect(ratings($ratings)).to.deep.equal(Array(10).fill(5))
    })
  })

  it('the rating histogram matches the API', () => {
    cy.request('/api/products/1/reviews').its('body').then(({ histogram, total, average }) => {
      expect(histogram).to.deep.equal(SEED_HISTOGRAM)
      expect(Cypress._.sum(Object.values(histogram))).to.equal(total)

      cy.visit('/products/1')
      cy.getByTest('reviews-average').should('have.text', average.toFixed(1))
      cy.getByTest('reviews-total').should('have.text', `${total} reviews`)
      cy.getByTest('reviews-histogram-row').should('have.length', 5).each(($row, index) => {
        const stars = 5 - index

        cy.wrap($row).should('have.attr', 'data-id', String(stars))
        cy.wrap($row).getByTest('reviews-histogram-count').should('have.text', String(histogram[stars]))
      })
    })
  })

  it('the rating link jumps down to the reviews without reloading', () => {
    cy.intercept({ method: 'GET', pathname: '/api/products/1' }).as('product')
    cy.intercept(REVIEWS).as('reviews')
    cy.visit('/products/1')
    cy.wait('@reviews')

    cy.hash().should('eq', '')
    cy.window().should((win) => {
      expect(win.scrollY).to.equal(0)
      expect(win.document.getElementById('reviews-title')!.getBoundingClientRect().top).to.be.greaterThan(win.innerHeight)
    })

    cy.getByTest('product-rating-link').should('have.attr', 'href', '#reviews-title').click()

    cy.hash().should('eq', '#reviews-title')
    cy.location('pathname').should('eq', '/products/1')
    cy.window().should((win) => {
      expect(win.scrollY).to.be.greaterThan(0)
      expect(win.document.getElementById('reviews-title')!.getBoundingClientRect().top).to.be.closeTo(0, 1)
    })
    cy.getByTest('reviews-total').should('have.text', '37 reviews')
    cy.get('@product.all').should('have.length', 1)
    cy.get('@reviews.all').should('have.length', 1)
  })

  it('validates the review form before posting', () => {
    cy.login()
    cy.intercept(CREATE_REVIEW, cy.spy().as('createReview'))
    cy.visit('/products/1')

    cy.getByTest('review-form').within(() => {
      cy.getByTest('review-form-submit').click()
      cy.getByTest('review-form-error-rating').should('have.text', 'Choose a rating from 1 to 5 stars')
      cy.getByTest('review-form-error-title').should('have.text', 'Give your review a title')
      cy.getByTest('review-form-error-body').should('have.text', 'Tell us a bit more (at least 20 characters)')

      cy.get(`[data-test="review-form-rating"][data-id="${tooShort.rating}"]`).check()
      cy.getByTest('review-form-title').type(tooShort.title)
      cy.getByTest('review-form-body').type(tooShort.body)
      cy.getByTest('review-form-submit').click()

      cy.getByTest('review-form-error-rating').should('not.exist')
      cy.getByTest('review-form-error-title').should('have.text', 'Give your review a title')
      cy.getByTest('review-form-title').should('have.attr', 'aria-invalid', 'true')
      cy.getByTest('review-form-error-body').should('have.text', 'Tell us a bit more (at least 20 characters)')
      cy.getByTest('review-form-body').should('have.attr', 'aria-invalid', 'true')

      cy.getByTest('review-form-title').clear().type(tooShort.fixedTitle)
      cy.getByTest('review-form-submit').click()
      cy.getByTest('review-form-error-title').should('not.exist')
      cy.getByTest('review-form-error-body').should('be.visible')
    })

    cy.get('@createReview').should('not.have.been.called')
    cy.getByTest('reviews-total').should('have.text', '37 reviews')
  })

  it('submitting posts the right body and the review appears', () => {
    cy.login()
    cy.intercept(CREATE_REVIEW).as('createReview')
    cy.intercept(REVIEWS).as('reviews')
    cy.visit('/products/1')
    cy.wait('@reviews')

    cy.get(`[data-test="review-form-rating"][data-id="${review.rating}"]`).check()
    cy.getByTest('review-form-title').type(review.title)
    cy.getByTest('review-form-body').type(review.body)
    cy.getByTest('review-form-submit').click()

    cy.wait('@createReview').then(({ request, response }) => {
      expect(request.headers['content-type']).to.include('application/json')
      expect(request.body).to.deep.equal({ rating: review.rating, title: review.title, body: review.body })
      expect(response?.statusCode).to.equal(201)
      expect(response?.body.reviewCount).to.equal(38)
      expect(response?.body.review).to.include({ author: 'Ava T.', rating: review.rating, title: review.title, verified: false })
    })
    cy.wait('@reviews').its('request.url').should('include', 'sort=newest&page=1')

    cy.getByTest('toast-message').should('have.text', 'Thanks! Your review has been published.')
    cy.getByTest('reviews-total').should('have.text', '38 reviews')
    cy.get('[data-test="reviews-histogram-row"][data-id="5"]').getByTest('reviews-histogram-count').should('have.text', '17')
    cy.getByTest('review-item').first().within(() => {
      cy.getByTest('review-title').should('have.text', review.title)
      cy.getByTest('review-body').should('have.text', review.body)
      cy.getByTest('review-author').should('have.text', 'Ava T.')
      cy.getByTest('review-date').should('have.text', 'Nov 1, 2026')
      cy.getByTest('review-rating').should('have.attr', 'data-rating', String(review.rating))
      cy.getByTest('review-verified').should('not.exist')
    })
    cy.getByTest('review-form-title').should('have.value', '')
    cy.getByTest('review-form-body').should('have.value', '')
  })

  it('logged-out users are asked to log in', () => {
    const { customer } = users

    cy.visit('/products/1')
    cy.getByTest('reviews-total').should('have.text', '37 reviews')
    cy.getByTest('review-form').should('not.exist')
    cy.getByTest('review-login-prompt').should('contain.text', 'Sign in to write a review.')
    cy.getByTest('review-login-link').should('have.attr', 'href', '/login?next=%2Fproducts%2F1').click()

    cy.location('pathname').should('eq', '/login')
    cy.location('search').should('eq', '?next=%2Fproducts%2F1')
    cy.getByTest('login-email').type(customer.email)
    cy.getByTest('login-password').type(customer.password)
    cy.getByTest('login-submit').click()

    cy.location('pathname').should('eq', '/products/1')
    cy.getByTest('toast-message').should('have.text', 'Welcome back, Ava!')
    cy.getByTest('review-login-prompt').should('not.exist')
    cy.getByTest('review-form').should('be.visible')
  })
})
