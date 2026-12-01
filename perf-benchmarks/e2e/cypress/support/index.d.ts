/// <reference types="cypress" />

type FernhillRole = 'customer' | 'secondCustomer' | 'admin'

interface FernhillCartLine {
  productId: number
  variantId: string
  qty: number
}

declare namespace Cypress {
  interface Chainable {
    /**
     * Signs in through the API and caches the session with cy.session (across
     * specs too). `customer` is Ava Thompson, `secondCustomer` is Liam Okafor,
     * `admin` is Morgan Reyes. The cached session is checked with
     * GET /api/auth/me before each reuse.
     */
    login(role?: FernhillRole): Chainable<null>

    /** Restores the seed with POST /api/test/reset (through the db:reset task). */
    resetDb(): Chainable<import('../../shared/node-helpers').StateCounts>

    /**
     * Writes cart lines to localStorage.fh_cart for the app origin. Call it
     * before cy.visit; the app reads the cart on load.
     */
    seedCart(lines: FernhillCartLine[]): Chainable<null>

    /** cy.get('[data-test="<id>"]'). Chained off a subject, it searches inside it. */
    getByTest(id: string, options?: Partial<Loggable & Timeoutable & Withinable & Shadow>): Chainable<JQuery<HTMLElement>>
  }
}
