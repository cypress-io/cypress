// bench-tags: dom, intercept, typing, navigation
import { FEATURED_IDS, dataIds } from './admin-helpers'

const SAVE = { method: 'PUT', pathname: '/api/admin/featured' }

const item = (id: number) => cy.get(`[data-test="admin-featured-item"][data-id="${id}"]`)

const expectOrder = (ids: number[]) => {
  cy.getByTest('admin-featured-item').should(($items) => {
    expect(dataIds($items)).to.deep.equal(ids)
  })
}

// Drags one item onto another with the HTML5 drag-and-drop events a browser
// fires, sharing one DataTransfer as a real drag does. The drags in this spec
// stay within the first five items, which fit in the 660 px viewport, because
// the Playwright twin's real mouse drag can't scroll to reach its target.
function dragOnto (fromId: number, toId: number) {
  const dataTransfer = new DataTransfer()

  item(fromId).trigger('dragstart', { dataTransfer })
  item(toId).trigger('dragenter', { dataTransfer }).trigger('dragover', { dataTransfer }).trigger('drop', { dataTransfer })
  item(fromId).trigger('dragend', { dataTransfer })
}

describe('Admin featured products', () => {
  beforeEach(() => {
    cy.resetDb()
    cy.login('admin')
    cy.visit('/admin/featured')
    cy.getByTest('admin-featured-item').should('have.length', 8)
  })

  after(() => {
    // The home page specs expect the seeded featured order.
    cy.resetDb()
  })

  it('reorders the list with HTML5 drag and drop', () => {
    cy.title().should('eq', 'Featured products · Back office · Fernhill Outfitters')
    expectOrder(FEATURED_IDS)
    cy.getByTest('admin-featured-item').each(($item) => {
      expect($item).to.have.attr('draggable', 'true')
    })
    cy.getByTest('admin-featured-status').should('not.exist')
    cy.getByTest('admin-featured-save').should('be.disabled')
    cy.getByTest('admin-featured-reset').should('be.disabled')

    // Dropping the first item on the third moves it there; the others shift up.
    dragOnto(1, 27)
    expectOrder([14, 27, 1, 101, 233, 342, 518, 777])
    item(1).should('have.attr', 'data-dragging', 'false').getByTest('admin-featured-position').should('have.text', '3')
    cy.getByTest('admin-featured-position').should(($positions) => {
      expect(Cypress._.map($positions, 'textContent')).to.deep.equal(['1', '2', '3', '4', '5', '6', '7', '8'])
    })
    cy.getByTest('admin-featured-announce').should('have.text', 'Summit Ridge Shell Jacket moved to position 3 of 8')
    cy.getByTest('admin-featured-status').should('have.text', 'Unsaved changes')
    cy.getByTest('admin-featured-save').should('be.enabled')

    // Dragging upwards works the same way.
    dragOnto(233, 14)
    expectOrder([233, 14, 27, 1, 101, 342, 518, 777])
    cy.getByTest('admin-featured-name').first().should('have.text', 'Alpine Crest Down Sleeping Bag')

    cy.getByTest('admin-featured-reset').click()
    expectOrder(FEATURED_IDS)
    cy.getByTest('admin-featured-status').should('not.exist')
  })

  it('saves the new order with a PUT', () => {
    const reordered = [233, 1, 14, 27, 101, 342, 518, 777]

    cy.intercept(SAVE).as('saveFeatured')
    dragOnto(233, 1)
    expectOrder(reordered)

    cy.getByTest('admin-featured-save').should('be.enabled').and('have.text', 'Save order').click()
    cy.wait('@saveFeatured').then(({ request, response }) => {
      expect(request.body).to.deep.equal({ ids: reordered })
      expect(response?.statusCode).to.equal(200)
      expect(response?.body.ids).to.deep.equal(reordered)
      expect(response?.body.items[0]).to.include({ id: 233, name: 'Alpine Crest Down Sleeping Bag' })
    })
    cy.get('[data-test="toast"][data-variant="success"]').getByTest('toast-message').should('have.text', 'Featured order saved')
    cy.getByTest('admin-featured-status').should('not.exist')
    cy.getByTest('admin-featured-save').should('be.disabled')

    cy.request('/api/featured').its('body.items').then((items: Array<{ id: number }>) => Cypress._.map(items, 'id'))
      .should('deep.equal', reordered)
  })

  it('shows the saved order after a reload', () => {
    const reordered = [101, 1, 14, 27, 233, 342, 518, 777]

    cy.intercept(SAVE).as('saveFeatured')
    dragOnto(101, 1)
    cy.getByTest('admin-featured-save').click()
    cy.wait('@saveFeatured').its('response.statusCode').should('eq', 200)

    cy.reload()
    cy.getByTest('admin-featured-item').should('have.length', 8)
    expectOrder(reordered)
    cy.getByTest('admin-featured-name').first().should('have.text', 'Cedar Notch Helmet')
    cy.getByTest('admin-featured-status').should('not.exist')

    // The storefront uses the saved order too.
    cy.visit('/')
    cy.getByTest('home-featured-grid').getByTest('product-card').should(($cards) => {
      expect(dataIds($cards)).to.deep.equal(reordered)
    })
  })

  it('reorders with Alt+ArrowUp and Alt+ArrowDown', () => {
    item(27).focus().type('{alt}{uparrow}')
    expectOrder([1, 27, 14, 101, 233, 342, 518, 777])
    cy.focused().should('have.attr', 'data-id', '27')
    cy.getByTest('admin-featured-announce').should('have.text', 'Driftwood Divide Daypack moved to position 2 of 8')

    cy.focused().type('{alt}{uparrow}')
    expectOrder([27, 1, 14, 101, 233, 342, 518, 777])
    cy.focused().should('have.attr', 'data-id', '27')

    // The first item can't move further up.
    cy.focused().type('{alt}{uparrow}')
    expectOrder([27, 1, 14, 101, 233, 342, 518, 777])

    cy.focused().type('{alt}{downarrow}')
    expectOrder([1, 27, 14, 101, 233, 342, 518, 777])
    cy.focused().should('have.attr', 'data-id', '27')
    cy.getByTest('admin-featured-announce').should('have.text', 'Driftwood Divide Daypack moved to position 2 of 8')

    // Without Alt, the arrow keys leave the order alone.
    cy.focused().type('{downarrow}')
    expectOrder([1, 27, 14, 101, 233, 342, 518, 777])
    cy.getByTest('admin-featured-status').should('have.text', 'Unsaved changes')
  })
})
