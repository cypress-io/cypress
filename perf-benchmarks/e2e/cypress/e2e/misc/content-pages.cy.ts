// bench-tags: dom, typing, intercept, navigation
import content from '../../fixtures/auth-content.json'

const { incompleteContact, newsletter } = content

describe('Content pages', () => {
  beforeEach(() => {
    // Contact tickets and newsletter sign-ups persist, and ticket numbers start at FH-10001 after a reset.
    cy.resetDb()
  })

  it('FAQ accordion opens only the clicked item and toggles items independently', () => {
    cy.visit('/faq')
    cy.title().should('eq', 'FAQ · Fernhill Outfitters')

    cy.getByTest('faq-item').should('have.length', 10).each(($item) => {
      cy.wrap($item).should('have.attr', 'data-open', 'false')
      cy.wrap($item).getByTest('faq-question').should('have.attr', 'aria-expanded', 'false')
      cy.wrap($item).getByTest('faq-answer').should('not.be.visible')
    })

    cy.get('[data-test="faq-item"][data-id="1"]').within(() => {
      cy.getByTest('faq-question').should('contain.text', 'How long does shipping take?').click()
      cy.getByTest('faq-question').should('have.attr', 'aria-expanded', 'true')
      cy.getByTest('faq-answer').should('be.visible').and('contain.text', 'Standard shipping takes 5–7 business days')
    })
    cy.get('[data-test="faq-item"][data-open="true"]').should('have.length', 1).and('have.attr', 'data-id', '1')

    cy.get('[data-test="faq-item"][data-id="3"]').getByTest('faq-question').click()
    cy.get('[data-test="faq-item"][data-id="3"]').getByTest('faq-answer').should('be.visible').and('contain.text', 'Unused gear can be returned within 60 days')
    cy.get('[data-test="faq-item"][data-open="true"]').should('have.length', 2)

    cy.get('[data-test="faq-item"][data-id="1"]').getByTest('faq-question').click()
    cy.get('[data-test="faq-item"][data-id="1"]').getByTest('faq-answer').should('not.be.visible')
    cy.get('[data-test="faq-item"][data-open="true"]').should('have.length', 1).and('have.attr', 'data-id', '3')
  })

  it('validates the contact form before sending it', () => {
    cy.intercept('POST', '/api/contact', cy.spy().as('contactRequest'))
    cy.visit('/contact')
    cy.getByTest('contact-submit').click()

    cy.getByTest('contact-error-name').should('have.text', 'Enter your name')
    cy.getByTest('contact-error-email').should('have.text', 'Enter a valid email address')
    cy.getByTest('contact-error-topic').should('have.text', 'Choose a topic')
    cy.getByTest('contact-error-message').should('have.text', 'Tell us a little more (at least 20 characters)')
    cy.getByTest('contact-form').find('[aria-invalid="true"]').should('have.length', 4)

    cy.getByTest('contact-name').type(incompleteContact.name)
    cy.getByTest('contact-email').type(incompleteContact.email)
    cy.getByTest('contact-topic').select(incompleteContact.topic)
    cy.getByTest('contact-message').type(incompleteContact.message)
    cy.getByTest('contact-submit').click()

    cy.getByTest('contact-error-name').should('not.exist')
    cy.getByTest('contact-error-topic').should('not.exist')
    cy.getByTest('contact-error-email').should('have.text', 'Enter a valid email address')
    cy.getByTest('contact-error-message').should('have.text', 'Tell us a little more (at least 20 characters)')
    cy.getByTest('contact-form').find('[aria-invalid="true"]').should('have.length', 2)
    cy.get('@contactRequest').should('not.have.been.called')
  })

  it('sends the contact form and shows the ticket reference', () => {
    cy.fixture('auth-content').then(({ contact }) => {
      cy.intercept('POST', '/api/contact').as('contact')
      cy.visit('/contact')

      cy.getByTest('contact-name').type(contact.name)
      cy.getByTest('contact-email').type(contact.email)
      cy.getByTest('contact-topic').select(contact.topicLabel).should('have.value', contact.topic)
      cy.getByTest('contact-message').type(contact.message)
      cy.getByTest('contact-submit').click()

      cy.wait('@contact').then(({ request, response }) => {
        expect(request.headers['content-type']).to.include('application/json')
        expect(request.body).to.deep.equal({ name: contact.name, email: contact.email, topic: contact.topic, message: contact.message })
        expect(response?.statusCode).to.equal(201)
        expect(response?.body).to.deep.equal({ ticketId: 'FH-10001' })
      })
      cy.getByTest('contact-success').should('have.text', 'Thanks, Liam! We\'ll reply within 1 business day. Your reference is FH-10001.')
      cy.getByTest('contact-ticket').should('have.text', 'FH-10001')
      cy.task('outbox:latest', { to: contact.email }).its('subject').should('eq', 'We received your message [FH-10001]')

      cy.getByTest('contact-another').click()
      cy.getByTest('contact-form').should('be.visible')
      cy.getByTest('contact-name').should('have.value', '')
      cy.getByTest('contact-message').should('have.value', '')
    })
  })

  it('signs up for the newsletter from the footer', () => {
    cy.intercept('POST', '/api/newsletter').as('newsletter')
    cy.visit('/about')
    cy.getByTest('footer').scrollIntoView()

    cy.getByTest('footer').within(() => {
      cy.getByTest('newsletter-email').type(newsletter.invalidEmail)
      cy.getByTest('newsletter-submit').click()
      cy.getByTest('newsletter-error').should('have.text', 'Enter a valid email address')
      cy.getByTest('newsletter-email').should('have.attr', 'aria-invalid', 'true')

      cy.getByTest('newsletter-email').clear().type(newsletter.newSubscriber)
      cy.getByTest('newsletter-submit').click()
      cy.wait('@newsletter').then(({ request, response }) => {
        expect(request.body).to.deep.equal({ email: newsletter.newSubscriber })
        expect(response?.statusCode).to.equal(201)
      })
      cy.getByTest('newsletter-success').should('have.text', 'Thanks! Check your inbox for a welcome email.')
      cy.getByTest('newsletter-email').should('have.value', '')
      cy.getByTest('newsletter-error').should('not.exist')

      cy.getByTest('newsletter-email').type(newsletter.existingSubscriber)
      cy.getByTest('newsletter-submit').click()
      cy.wait('@newsletter').its('response.statusCode').should('eq', 409)
      cy.getByTest('newsletter-error').should('have.text', 'You\'re already subscribed.')
      cy.getByTest('newsletter-success').should('not.exist')
    })

    cy.get('@newsletter.all').should('have.length', 2)
    cy.task('outbox:latest', { to: newsletter.newSubscriber }).its('subject').should('eq', 'Welcome to the Fernhill Field Notes')
  })

  it('shows the 404 page for an unknown route with a link home', () => {
    cy.visit('/trail-maps/mount-hood-loop')
    cy.getByTest('not-found').should('be.visible').find('h1').should('have.text', 'Page not found')
    cy.title().should('eq', 'Page not found · Fernhill Outfitters')

    cy.getByTest('not-found-home').should('have.attr', 'href', '/').click()
    cy.location('pathname').should('eq', '/')
    cy.getByTest('home-hero').should('be.visible')
    cy.title().should('eq', 'Fernhill Outfitters · Gear for every trail')

    cy.go('back')
    cy.location('pathname').should('eq', '/trail-maps/mount-hood-loop')
    cy.getByTest('not-found').should('be.visible')
  })

  it('shows the about page title and links', () => {
    cy.visit('/')
    cy.getByTest('nav-about').click()

    cy.location('pathname').should('eq', '/about')
    cy.url().should('eq', `${Cypress.config('baseUrl')}/about`)
    cy.title().should('eq', 'About us · Fernhill Outfitters')
    cy.getByTest('nav-about').should('have.class', 'active')
    cy.getByTest('about').find('h1').should('have.text', 'About Fernhill Outfitters')
    cy.getByTest('about-values').find('li').should('have.length', 3).first().should('contain.text', 'Gear should last.')
    cy.getByTest('about').contains('a', 'read the Journal').should('have.attr', 'href', '/journal')
    cy.getByTest('footer-about').should('have.attr', 'href', '/about')

    cy.getByTest('about-contact').click()
    cy.location('pathname').should('eq', '/contact')
    cy.title().should('eq', 'Contact us · Fernhill Outfitters')

    cy.go('back')
    cy.location('pathname').should('eq', '/about')
    cy.title().should('eq', 'About us · Fernhill Outfitters')
  })
})
