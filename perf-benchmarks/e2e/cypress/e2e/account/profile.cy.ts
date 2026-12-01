// bench-tags: typing, intercept, request, navigation
import profile from '../../fixtures/account-profile.json'

const { seed } = profile
const MAX_BIO = 280

describe('Account profile', () => {
  beforeEach(() => {
    cy.resetDb()
    cy.login()
    cy.intercept('PUT', '/api/me').as('saveProfile')
    cy.visit('/account')
    cy.getByTest('profile-name').should('have.value', seed.name)
  })

  it('updates the name and phone and shows the new first name in the header', () => {
    cy.title().should('eq', 'Profile · Fernhill Outfitters')
    cy.getByTest('user-menu-name').should('have.text', 'Ava')

    cy.getByTest('profile-name').clear().type(profile.update.name)
    cy.getByTest('profile-phone').clear().type(profile.update.phone)
    cy.getByTest('profile-save').click()

    cy.wait('@saveProfile').then(({ request, response }) => {
      expect(request.body).to.deep.equal({ name: profile.update.name, phone: profile.update.phone, bio: seed.bio, newsletter: true })
      expect(response?.statusCode).to.equal(200)
      expect(response?.body.user).to.include({ name: profile.update.name, phone: profile.update.phone })
    })
    cy.getByTest('toast-message').should('have.text', 'Profile saved')
    cy.getByTest('user-menu-name').should('have.text', 'Avery')
    cy.getByTest('profile-name').should('have.value', profile.update.name)
  })

  it('counts characters as a long bio is typed and saves it', () => {
    cy.getByTest('profile-bio-count').should('have.text', `${seed.bio.length}/${MAX_BIO}`)

    cy.getByTest('profile-bio').clear()
    cy.getByTest('profile-bio-count').should('have.text', `0/${MAX_BIO}`)
    cy.getByTest('profile-bio').type(profile.longBio)
    cy.getByTest('profile-bio').should('have.value', profile.longBio)
    cy.getByTest('profile-bio-count')
      .should('have.text', `${profile.longBio.length}/${MAX_BIO}`)
      .and('not.have.class', 'over')

    cy.getByTest('profile-save').click()
    cy.wait('@saveProfile').its('request.body.bio').should('equal', profile.longBio)
    cy.getByTest('toast-message').should('have.text', 'Profile saved')

    cy.reload()
    cy.getByTest('profile-bio').should('have.value', profile.longBio)
    cy.getByTest('profile-bio-count').should('have.text', `${profile.longBio.length}/${MAX_BIO}`)
  })

  it('keeps the newsletter choice after a reload', () => {
    cy.getByTest('profile-newsletter').should('be.checked').uncheck()
    cy.getByTest('profile-save').click()
    cy.wait('@saveProfile').its('request.body.newsletter').should('equal', false)
    cy.getByTest('toast-message').should('have.text', 'Profile saved')

    cy.reload()
    cy.getByTest('profile-newsletter').should('not.be.checked').check()
    cy.getByTest('profile-save').click()
    cy.wait('@saveProfile').its('request.body.newsletter').should('equal', true)

    cy.reload()
    cy.getByTest('profile-newsletter').should('be.checked')
  })

  it('shows validation errors and sends nothing until they are fixed', () => {
    // Ava's saved bio is already close to the limit.
    cy.request('PUT', '/api/me', { ...seed, bio: profile.nearLimitBio }).its('status').should('equal', 200)
    cy.reload()
    cy.getByTest('profile-bio-count').should('have.text', `${profile.nearLimitBio.length}/${MAX_BIO}`)

    cy.getByTest('profile-name').clear()
    cy.getByTest('profile-phone').clear().type(profile.shortPhone)
    cy.getByTest('profile-bio').type(profile.bioAddition)
    cy.getByTest('profile-bio-count')
      .should('have.text', `${profile.nearLimitBio.length + profile.bioAddition.length}/${MAX_BIO}`)
      .and('have.class', 'over')
    cy.getByTest('profile-save').click()

    cy.getByTest('profile-error-name').should('have.text', 'Enter your full name')
    cy.getByTest('profile-error-phone').should('have.text', 'Enter a phone number with at least 10 digits')
    cy.getByTest('profile-error-bio').should('have.text', 'Keep your bio to 280 characters or fewer')
    cy.getByTest('profile-name').should('have.attr', 'aria-invalid', 'true')
    cy.get('@saveProfile.all').should('have.length', 0)

    cy.getByTest('profile-name').type(seed.name)
    cy.getByTest('profile-phone').clear().type(seed.phone)
    cy.getByTest('profile-bio').clear().type(profile.shortBio)
    cy.getByTest('profile-save').click()

    cy.wait('@saveProfile').then(({ request, response }) => {
      expect(request.body).to.deep.equal({ name: seed.name, phone: seed.phone, bio: profile.shortBio, newsletter: true })
      expect(response?.statusCode).to.equal(200)
    })
    cy.getByTest('toast-message').should('have.text', 'Profile saved')
    cy.getByTest('profile-error-name').should('not.exist')
    cy.getByTest('profile-error-phone').should('not.exist')
    cy.getByTest('profile-error-bio').should('not.exist')
  })

  it('discards unsaved edits and clears errors on cancel', () => {
    cy.getByTest('profile-cancel').should('be.disabled')

    cy.getByTest('profile-name').clear()
    cy.getByTest('profile-save').click()
    cy.getByTest('profile-error-name').should('be.visible')

    cy.getByTest('profile-name').type(profile.update.name)
    cy.getByTest('profile-phone').clear().type(profile.update.phone)
    cy.getByTest('profile-bio').clear().type(profile.shortBio)
    cy.getByTest('profile-newsletter').uncheck()
    cy.getByTest('profile-cancel').should('be.enabled').click()

    cy.getByTest('profile-name').should('have.value', seed.name)
    cy.getByTest('profile-phone').should('have.value', seed.phone)
    cy.getByTest('profile-bio').should('have.value', seed.bio)
    cy.getByTest('profile-bio-count').should('have.text', `${seed.bio.length}/${MAX_BIO}`)
    cy.getByTest('profile-newsletter').should('be.checked')
    cy.getByTest('profile-error-name').should('not.exist')
    cy.getByTest('profile-cancel').should('be.disabled')
    cy.get('@saveProfile.all').should('have.length', 0)
    cy.getByTest('user-menu-name').should('have.text', 'Ava')
  })

  it('stores the saved profile on the server, as the API confirms', () => {
    cy.request('/api/test/state').its('body.newsletter').should('equal', 12)

    cy.getByTest('profile-phone').clear().type(profile.update.phone)
    cy.getByTest('profile-bio').clear().type(profile.shortBio)
    cy.getByTest('profile-newsletter').uncheck()
    cy.getByTest('profile-save').click()
    cy.wait('@saveProfile').its('response.statusCode').should('equal', 200)

    cy.request('/api/me').its('body.user').should('deep.include', {
      name: seed.name,
      phone: profile.update.phone,
      bio: profile.shortBio,
      newsletter: false,
    })
    cy.request('/api/auth/me').its('body.user.bio').should('equal', profile.shortBio)
    // Unsubscribing removes Ava from the newsletter list.
    cy.request('/api/test/state').its('body.newsletter').should('equal', 11)
  })
})
