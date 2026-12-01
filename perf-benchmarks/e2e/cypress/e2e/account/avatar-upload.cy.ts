// bench-tags: files, intercept, request, navigation
const AVATAR = 'cypress/fixtures/avatar.png'
const NOT_AN_IMAGE = 'cypress/fixtures/trail-notes.txt'
const AVATAR_LIMIT_BYTES = 2 * 1024 * 1024
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const TOO_LARGE = 'Images must be 2 MB or smaller'
const NOT_SUPPORTED = 'Choose a PNG, JPEG, GIF or WebP image'

describe('Account avatar upload', () => {
  beforeEach(() => {
    cy.resetDb()
    cy.login()
    cy.intercept('POST', '/api/me/avatar').as('upload')
    cy.visit('/account')
    cy.getByTest('avatar-placeholder').should('have.text', 'AT')
  })

  it('previews a photo chosen with the file input', () => {
    cy.fixture('avatar.png', null).then((png) => {
      cy.getByTest('avatar-input').selectFile(AVATAR)

      cy.wait('@upload').then(({ request, response }) => {
        expect(request.headers['content-type']).to.equal('image/png')
        expect(response?.statusCode).to.equal(200)
        expect(response?.body).to.include({ size: png.length, type: 'image/png' })
        expect(response?.body.avatarUrl).to.match(/^\/api\/avatars\/1\?v=/)
      })
    })

    cy.getByTest('toast-message').should('have.text', 'Profile photo updated')
    cy.getByTest('avatar-placeholder').should('not.exist')
    cy.getByTest('avatar-uploading').should('not.exist')
    cy.getByTest('avatar-preview')
      .should('be.visible')
      .and('have.prop', 'naturalWidth', 96)
      .and('have.attr', 'src')
      .and('match', /^\/api\/avatars\/1\?v=/)
  })

  it('uploads a photo dropped on the drop zone', () => {
    cy.getByTest('avatar-dropzone')
      .should('have.attr', 'data-dragover', 'false')
      .selectFile(AVATAR, { action: 'drag-drop' })

    cy.wait('@upload').then(({ request, response }) => {
      expect(request.headers['content-type']).to.equal('image/png')
      expect(response?.statusCode).to.equal(200)
    })
    cy.getByTest('toast-message').should('have.text', 'Profile photo updated')
    cy.getByTest('avatar-preview').should('be.visible').and('have.prop', 'naturalWidth', 96)
    cy.getByTest('avatar-dropzone').should('have.attr', 'data-dragover', 'false')
  })

  it('rejects a photo over 2 MB with a 413', () => {
    // A real PNG signature followed by padding, so only the size is wrong.
    const oversized = Cypress.Buffer.alloc(AVATAR_LIMIT_BYTES + 512 * 1024)

    Cypress.Buffer.from(PNG_SIGNATURE).copy(oversized)

    cy.getByTest('avatar-input').selectFile({ contents: oversized, fileName: 'mount-hood-panorama.png', mimeType: 'image/png' })

    cy.wait('@upload').then(({ request, response }) => {
      expect(request.headers['content-type']).to.equal('image/png')
      expect(response?.statusCode).to.equal(413)
      expect(response?.body).to.deep.equal({ error: TOO_LARGE })
    })
    cy.getByTest('avatar-error').should('have.text', TOO_LARGE)
    cy.getByTest('avatar-placeholder').should('have.text', 'AT')
    cy.getByTest('avatar-preview').should('not.exist')
    cy.request('/api/me').its('body.user').should('have.property', 'avatarUrl', null)
  })

  it('rejects files that are not images with a 415', () => {
    cy.getByTest('avatar-input').selectFile(NOT_AN_IMAGE)

    cy.wait('@upload').then(({ request, response }) => {
      expect(request.headers['content-type']).to.equal('text/plain')
      expect(response?.statusCode).to.equal(415)
    })
    cy.getByTest('avatar-error').should('have.text', NOT_SUPPORTED)

    // Renaming a text file to .png doesn't get it past the signature check.
    cy.fixture('trail-notes.txt', null).then((notes) => {
      cy.getByTest('avatar-input').selectFile({ contents: notes, fileName: 'trail-notes.png', mimeType: 'image/png' })
    })

    cy.wait('@upload').then(({ request, response }) => {
      expect(request.headers['content-type']).to.equal('image/png')
      expect(response?.statusCode).to.equal(415)
      expect(response?.body).to.deep.equal({ error: NOT_SUPPORTED })
    })
    cy.getByTest('avatar-error').should('have.text', NOT_SUPPORTED)
    cy.getByTest('avatar-placeholder').should('be.visible')

    cy.getByTest('avatar-input').selectFile(AVATAR)
    cy.wait('@upload').its('response.statusCode').should('equal', 200)
    cy.getByTest('avatar-error').should('not.exist')
    cy.getByTest('avatar-preview').should('be.visible')
  })

  it('shows the uploaded photo in the header on every page', () => {
    cy.getByTest('user-menu-avatar').should('match', 'span').and('have.text', 'AT')

    cy.getByTest('avatar-input').selectFile(AVATAR)

    cy.wait('@upload').its('response.body').then(({ avatarUrl, size }) => {
      cy.getByTest('user-menu-avatar').should('match', 'img').and('have.attr', 'src', avatarUrl)
      cy.getByTest('avatar-preview').should('have.attr', 'src', avatarUrl)

      cy.visit('/')
      cy.getByTest('home-hero').should('be.visible')
      cy.getByTest('user-menu-avatar')
        .should('match', 'img')
        .and('have.attr', 'src', avatarUrl)
      cy.getByTest('user-menu-avatar').should('have.prop', 'naturalWidth', 96)

      cy.request({ url: avatarUrl, encoding: 'binary' }).then((res) => {
        expect(res.headers['content-type']).to.equal('image/png')
        expect(res.body.length).to.equal(size)
      })
    })
  })
})
