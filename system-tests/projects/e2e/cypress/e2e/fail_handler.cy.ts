// https://github.com/cypress-io/cypress/issues/26605
describe('fail handlers', () => {
  it('passes when a cy.on handler returns without throwing', () => {
    cy.on('fail', () => {})

    cy.get('#does-not-exist', { timeout: 100 })
  })

  it('skips the commands after a failure a handler swallowed', () => {
    // The handler would also swallow an error from the command after the
    // failure, so rethrow that one to make the test fail if the command runs.
    cy.on('fail', (err) => {
      if (err.message === 'a command after the failure ran') {
        throw err
      }
    })

    cy.get('#does-not-exist', { timeout: 100 })
    cy.then(() => {
      throw new Error('a command after the failure ran')
    })
  })

  it('fails when a cy.on handler rethrows the error', () => {
    cy.on('fail', (err) => {
      throw err
    })

    cy.get('#does-not-exist', { timeout: 100 })
  })

  // eslint-disable-next-line mocha/handle-done-callback -- done is never called on purpose: the system test asserts on how Cypress reports it
  it('fails when a test with a done callback never calls it', { defaultCommandTimeout: 100 }, (done) => {
    cy.on('fail', () => {})

    cy.get('#does-not-exist')
  })

  describe('with an error raised outside the command queue', () => {
    // The route handler runs, and any error it causes is reported, from a
    // socket message while cy.wait runs, so cy.fail is called from that
    // message, not from a command.
    const fetchUsers = (routeHandler) => {
      cy.intercept('/users', routeHandler)

      cy.visit('/index.html')
      cy.window().then((win) => {
        win.fetch('/users').catch(() => {})
      })

      cy.wait(1000)
    }

    // The server reports the missing fixture after the route handler returns
    const replyWithMissingFixture = (req) => {
      req.reply({ fixture: 'does-not-exist.json' })
    }

    const rethrow = (err) => {
      throw err
    }

    describe('with a Cypress.on handler', () => {
      before(() => {
        Cypress.on('fail', rethrow)
      })

      after(() => {
        Cypress.off('fail', rethrow)
      })

      it('fails with the error the handler rethrows', () => {
        fetchUsers(replyWithMissingFixture)
      })

      // eslint-disable-next-line mocha/handle-done-callback -- done is never called on purpose: the system test asserts on how Cypress reports it
      it('fails with the error the handler rethrows in a test with a done callback', (done) => {
        fetchUsers(replyWithMissingFixture)
      })
    })

    it('fails with the error a cy.on handler throws in its place', () => {
      cy.on('fail', (err) => {
        throw new Error(`Reported by the fail handler: ${err.message}`)
      })

      fetchUsers(replyWithMissingFixture)
    })

    it('fails with the error a cy.on handler rethrows from a route handler assertion', () => {
      cy.on('fail', rethrow)

      fetchUsers((req) => {
        expect(req.method).to.eq('POST')
      })
    })
  })

  describe('with a Cypress.on handler', () => {
    const swallow = () => {}

    before(() => {
      Cypress.on('fail', swallow)
    })

    after(() => {
      Cypress.off('fail', swallow)
    })

    it('passes when the handler returns without throwing', () => {
      cy.get('#does-not-exist', { timeout: 100 })
    })
  })
})
