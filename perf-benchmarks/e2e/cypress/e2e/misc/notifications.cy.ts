// bench-tags: timers, intercept, request, dom, navigation
import stubbed from '../../fixtures/product-cart-notifications.json'
import incoming from '../../fixtures/product-cart-incoming-notification.json'

const POLL = { method: 'GET', pathname: '/api/notifications' }
const MARK_READ = { method: 'POST', pathname: /^\/api\/notifications\/\d+\/read$/ }
const STORE_NOW = Date.UTC(2026, 10, 1, 12)

const dataIds = ($els: JQuery<HTMLElement>) => Cypress._.map($els, (el) => el.getAttribute('data-id'))

describe('Notifications', () => {
  beforeEach(() => {
    // Read flags and test notifications persist on the server.
    cy.resetDb()
    cy.login()
  })

  it('the unread badge shows 3 for Ava', () => {
    cy.intercept(POLL).as('poll')
    cy.visit('/')

    cy.wait('@poll').its('response.body').then(({ items, unread }) => {
      expect(unread).to.equal(3)
      expect(items).to.have.length(7)
    })
    cy.getByTest('notifications-badge').should('have.text', '3')
    cy.getByTest('notifications-bell')
      .should('have.attr', 'aria-label', 'Notifications (3 unread)')
      .and('have.attr', 'aria-expanded', 'false')
      .click()
    cy.getByTest('notifications-bell').should('have.attr', 'aria-expanded', 'true')

    cy.getByTest('notifications-dropdown').within(() => {
      cy.getByTest('notifications-mark-all').should('be.enabled')
      cy.getByTest('notification-item').should('have.length', 7)
      cy.get('[data-test="notification-item"][data-read="false"]').should(($unread) => {
        expect(dataIds($unread)).to.deep.equal(['1', '2', '3'])
      })
      cy.getByTest('notification-item').first().within(() => {
        cy.getByTest('notification-title').should('have.text', 'Order #1497 has shipped')
        cy.getByTest('notification-body').should('have.text', 'Your Summit Ridge Shell Jacket is on its way. Track it from your order history.')
      })
    })
  })

  it('polls for notifications every 10 s', () => {
    cy.intercept(POLL).as('poll')
    cy.clock(STORE_NOW)
    cy.visit('/')

    cy.wait('@poll')
    cy.getByTest('notifications-badge').should('have.text', '3')

    cy.tick(9999)
    cy.get('@poll.all').should('have.length', 1)

    cy.tick(1)
    cy.wait('@poll').its('response.statusCode').should('eq', 200)
    cy.get('@poll.all').should('have.length', 2)

    cy.tick(10000)
    cy.wait('@poll')
    cy.get('@poll.all').should('have.length', 3)
    cy.getByTest('notifications-badge').should('have.text', '3')
  })

  it('mark all as read clears the badge', () => {
    cy.intercept(POLL).as('poll')
    cy.intercept({ method: 'POST', pathname: '/api/notifications/read-all' }).as('readAll')
    cy.visit('/')
    cy.wait('@poll')
    cy.getByTest('notifications-badge').should('have.text', '3')

    cy.getByTest('notifications-bell').click()
    cy.getByTest('notifications-mark-all').click()

    cy.wait('@readAll').then(({ response }) => {
      expect(response?.statusCode).to.equal(200)
      expect(response?.body).to.deep.equal({ unread: 0 })
    })
    cy.getByTest('notifications-badge').should('not.exist')
    cy.getByTest('notifications-bell').should('have.attr', 'aria-label', 'Notifications')
    cy.getByTest('notifications-mark-all').should('be.disabled')
    cy.getByTest('notification-item').should('have.length', 7).each(($item) => {
      expect($item).to.have.attr('data-read', 'true')
    })

    cy.reload()
    cy.wait('@poll').its('response.body.unread').should('eq', 0)
    cy.getByTest('notifications-bell').click()
    cy.getByTest('notification-item').should('have.length', 7)
    cy.get('[data-test="notification-item"][data-read="false"]').should('not.exist')
    cy.getByTest('notifications-bell').should('have.attr', 'aria-label', 'Notifications')
    cy.getByTest('notifications-badge').should('not.exist')
  })

  it('renders notifications from a stubbed response', () => {
    cy.intercept(POLL, { fixture: 'product-cart-notifications.json' }).as('poll')
    cy.visit('/')
    cy.wait('@poll')

    cy.getByTest('notifications-badge').should('have.text', String(stubbed.unread))
    cy.getByTest('notifications-bell').click()

    cy.getByTest('notifications-empty').should('not.exist')
    cy.getByTest('notification-item').should('have.length', stubbed.items.length).each(($item, index) => {
      const notification = stubbed.items[index]

      cy.wrap($item)
        .should('have.attr', 'data-id', String(notification.id))
        .and('have.attr', 'data-read', String(notification.read))
        .within(() => {
          cy.getByTest('notification-title').should('have.text', notification.title)
          cy.getByTest('notification-body').should('have.text', notification.body)
          cy.getByTest('notification-time').should('have.attr', 'datetime', notification.createdAt)
        })
    })
    cy.get('[data-test="notification-item"][data-id="501"]')
      .getByTest('notification-time')
      .invoke('text')
      .should('match', /^Nov 2, 2026, 8:15\sAM UTC$/)
  })

  it('a new notification shows up on the next poll', () => {
    cy.intercept(POLL).as('poll')
    cy.intercept(MARK_READ).as('markRead')
    cy.clock(STORE_NOW)
    cy.visit('/')
    cy.wait('@poll')
    cy.getByTest('notifications-badge').should('have.text', '3')

    cy.request('POST', '/api/test/notifications', incoming).then(({ status, body }) => {
      expect(status).to.equal(201)
      expect(body).to.include({ title: incoming.title, link: incoming.link, read: false })
      cy.wrap(String(body.id)).as('incomingId')
    })
    cy.getByTest('notifications-badge').should('have.text', '3')

    cy.tick(10000)
    cy.wait('@poll').its('response.body.unread').should('eq', 4)
    cy.getByTest('notifications-badge').should('have.text', '4')

    cy.getByTest('notifications-bell').click()
    cy.getByTest('notification-item').should('have.length', 8)
    cy.get<string>('@incomingId').then((incomingId) => {
      cy.getByTest('notification-item').first()
        .should('have.attr', 'data-id', incomingId)
        .and('have.attr', 'data-read', 'false')
        .within(() => {
          cy.getByTest('notification-title').should('have.text', incoming.title)
          cy.getByTest('notification-body').should('have.text', incoming.body)
        })
        .click()
    })

    cy.wait('@markRead').its('response.body.unread').should('eq', 3)
    cy.location('pathname').should('eq', '/products/3')
    cy.getByTest('product-title').should('have.text', 'Cascade Crest Backpacking Tent')
    cy.getByTest('notifications-dropdown').should('not.exist')
    cy.getByTest('notifications-badge').should('have.text', '3')
  })

  it('polling stops after signing out', () => {
    cy.intercept(POLL).as('poll')
    cy.intercept({ method: 'POST', pathname: '/api/auth/logout' }).as('logout')
    cy.intercept({ method: 'GET', pathname: '/api/posts' }).as('posts')
    cy.clock(STORE_NOW)
    cy.visit('/')
    cy.wait('@poll')
    cy.tick(10000)
    cy.wait('@poll')

    cy.getByTest('user-menu-toggle').click()
    cy.getByTest('user-menu-logout').click()
    cy.wait('@logout').its('response.statusCode').should('eq', 204)
    cy.getByTest('toast-message').should('have.text', 'You have been signed out')
    cy.getByTest('notifications-bell').should('not.exist')
    cy.getByTest('header-login').should('be.visible')

    cy.tick(30000)
    // Load a page after the ticks, so a poll they had fired would already have been seen.
    cy.getByTest('nav-journal').click()
    cy.wait('@posts')
    cy.getByTest('journal-post').should('have.length', 20)
    cy.get('@poll.all').should('have.length', 2)
    cy.getByTest('toast').should('not.exist')
  })
})
