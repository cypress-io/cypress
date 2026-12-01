// bench-tags: intercept, dom, navigation
const POSTS = { method: 'GET', pathname: '/api/posts' }
const PAGE_ENDS = [40, 60, 80, 95]

const range = (from: number, to: number) => Cypress._.range(from, to - 1, -1).map(String)
const postIds = ($posts: JQuery<HTMLElement>) => Cypress._.map($posts, (el) => el.getAttribute('data-id'))

describe('Journal infinite scroll', () => {
  it('loads the first 20 posts', () => {
    cy.intercept(POSTS).as('posts')
    cy.visit('/journal')

    cy.wait('@posts').then(({ request, response }) => {
      const params = new URL(request.url).searchParams

      expect(params.get('limit')).to.equal('20')
      expect(params.has('cursor')).to.equal(false)
      expect(response?.body.total).to.equal(95)
      expect(response?.body.items).to.have.length(20)
      expect(response?.body.nextCursor).to.be.a('string').and.not.be.empty
    })

    cy.title().should('eq', 'Journal · Fernhill Outfitters')
    cy.getByTest('journal-post').should(($posts) => {
      expect(postIds($posts)).to.deep.equal(range(95, 76))
    })
    cy.getByTest('journal-post').first().within(() => {
      cy.getByTest('journal-post-title').should('have.text', 'Myths and Truths of Avalanche Safety').and('have.attr', 'href', '/journal/95')
      cy.getByTest('journal-post-author').should('have.text', 'Freya Lindqvist')
      cy.getByTest('journal-post-date').should('have.text', 'Nov 1, 2026')
      cy.getByTest('journal-post-excerpt').should('not.be.empty')
    })
    cy.getByTest('journal-sentinel').should('exist')
    cy.getByTest('journal-end').should('not.exist')
    cy.getByTest('journal-back-to-top').should('not.exist')
    cy.get('@posts.all').should('have.length', 1)
  })

  it('scrolling to the bottom loads the next page', () => {
    cy.intercept(POSTS).as('posts')
    cy.visit('/journal')

    cy.wait('@posts').its('response.body.nextCursor').then((cursor) => {
      cy.getByTest('journal-post').should('have.length', 20)
      cy.scrollTo('bottom')

      cy.wait('@posts').then(({ request, response }) => {
        expect(new URL(request.url).searchParams.get('cursor')).to.equal(cursor)
        expect(response?.body.items[0].id).to.equal(75)
      })
    })

    cy.getByTest('journal-post').should(($posts) => {
      expect(postIds($posts)).to.deep.equal(range(95, 56))
    })
    cy.getByTest('journal-loading').should('not.exist')
    cy.getByTest('journal-sentinel').should('exist')
    cy.getByTest('journal-end').should('not.exist')
    cy.get('@posts.all').should('have.length', 2)
  })

  it('scrolling to the end shows "You\'re all caught up" after 95 posts', () => {
    cy.intercept(POSTS).as('posts')
    cy.visit('/journal')
    cy.wait('@posts')
    cy.getByTest('journal-post').should('have.length', 20)

    for (const count of PAGE_ENDS) {
      cy.scrollTo('bottom')
      cy.wait('@posts')
      cy.getByTest('journal-post').should('have.length', count)
    }

    cy.get('@posts').its('response.body.nextCursor').should('be.null')
    cy.getByTest('journal-end').should('be.visible').and('have.text', 'You\'re all caught up')
    cy.getByTest('journal-sentinel').should('not.exist')
    cy.getByTest('journal-post').last().should('have.attr', 'data-id', '1').getByTest('journal-post-title').should('have.text', 'A Beginner\'s Guide to Layering')
    cy.getByTest('journal-post').should(($posts) => {
      expect(Cypress._.uniq(postIds($posts))).to.have.length(95)
    })
    cy.get('@posts.all').should('have.length', 5)
  })

  it('a slow next page shows a spinner', () => {
    cy.visit('/journal')
    cy.getByTest('journal-post').should('have.length', 20)

    cy.intercept(POSTS, (req) => {
      req.continue((res) => {
        res.setDelay(1500)
      })
    }).as('slowPage')
    cy.scrollTo('bottom')

    cy.getByTest('journal-loading').should('be.visible').find('[role="status"]').should('have.attr', 'aria-label', 'Loading more posts')
    cy.getByTest('journal-post').should('have.length', 20)

    cy.wait('@slowPage').its('response.body.items').should('have.length', 20)
    cy.getByTest('journal-loading').should('not.exist')
    cy.getByTest('journal-post').should('have.length', 40)
  })

  it('back to top appears after scrolling and returns to the top', () => {
    cy.intercept(POSTS).as('posts')
    cy.visit('/journal')
    cy.getByTest('journal-post').should('have.length', 20)
    cy.getByTest('journal-back-to-top').should('not.exist')

    cy.scrollTo(0, 1200)
    cy.window().its('scrollY').should('eq', 1200)
    cy.getByTest('journal-back-to-top').should('be.visible').and('have.text', 'Back to top').click()

    cy.window().its('scrollY').should('eq', 0)
    cy.getByTest('journal-back-to-top').should('not.exist')
    cy.get('@posts.all').should('have.length', 1)
  })
})

// A module, so these top-level helpers stay local to this spec.
export {}
