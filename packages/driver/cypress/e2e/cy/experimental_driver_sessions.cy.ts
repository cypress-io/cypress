// The runner is on an origin of its own under the experimental driver, so session code has to
// clear, save and restore the AUT's origin rather than the runner's.
import { getStorage } from '../../../src/cy/commands/sessions/storage'
import { mapOrigins } from '../../../src/cy/commands/sessions/origins'

const page = '/fixtures/experimental-driver-sessions.html'
const otherSitePage = 'http://www.foobar.com:3500/fixtures/experimental-driver-sessions.html'
const user = 'Ada Lovelace'
const lastViewed = '/account/settings'
const baseUrlOrigin = () => new URL(Cypress.config('baseUrl')!).origin

const signIn = () => {
  cy.get('#sign-in').click()
  cy.get('#local').should('have.text', user)
  cy.get('#session').should('have.text', lastViewed)
}

const shouldBeSignedOut = () => {
  cy.get('#local').should('have.text', '')
  cy.get('#session').should('have.text', '')
}

// as when the server's list of origins that rendered HTML is reset after the AUT stores its data,
// which happens between tests at times that vary from run to run
const withoutRenderedOrigins = () => {
  // made outside cy.stub's sandbox, which restores its stubs after each test
  let backend: sinon.SinonStub

  /* eslint-disable mocha/no-root-hooks -- registers its hooks in the describe that calls it */
  before(() => {
    backend = Cypress.sinon.stub(Cypress, 'backend').callThrough()
    backend.withArgs('get:rendered:html:origins').resolves({})
  })

  after(() => {
    backend.restore()
  })
  /* eslint-enable mocha/no-root-hooks */
}

describe('test isolation', () => {
  withoutRenderedOrigins()

  it('the AUT stores data', () => {
    cy.visit(page)
    signIn()
  })

  it('the next test starts without it', () => {
    cy.visit(page)
    shouldBeSignedOut()
  })

  it('the AUT stores data on another site', () => {
    cy.visit(otherSitePage)
    signIn()
  })

  it('the next test starts without it on that site', () => {
    cy.visit(otherSitePage)
    shouldBeSignedOut()
  })
})

describe('cy.session', () => {
  withoutRenderedOrigins()

  const signInSession = () => {
    cy.session(user, () => {
      cy.visit(page)
      signIn()
    })
  }

  it('saves the AUT origin and not the runner\'s', () => {
    signInSession()
    cy.then(() => Cypress.session.getSession(user)).then((session) => {
      expect(session.localStorage).to.deep.equal([{ origin: baseUrlOrigin(), value: { user } }])
      expect(session.sessionStorage).to.deep.equal([{ origin: baseUrlOrigin(), value: { lastViewed } }])
    })
  })

  it('restores the AUT origin\'s storage', () => {
    signInSession()
    cy.visit(page)
    cy.get('#local').should('have.text', user)
    cy.get('#session').should('have.text', lastViewed)
  })
})

describe('origins', () => {
  it('\'currentOrigin\' is the AUT\'s origin', () => {
    cy.visit(page)
    signIn()
    cy.then(() => getStorage(Cypress, { origin: 'currentOrigin' })).then((storage) => {
      expect(storage.localStorage).to.deep.equal([{ origin: baseUrlOrigin(), value: { user } }])
    })
  })

  // nothing asks for the origin while the AUT is on it
  it('the AUT is on another site', () => {
    cy.visit(otherSitePage)
  })

  it('\'currentOrigin\' stays the AUT\'s last origin while the AUT is blank between tests', () => {
    cy.then(() => mapOrigins(Cypress, 'currentOrigin')).should('deep.equal', ['http://www.foobar.com:3500'])
  })

  // as with chromeWebSecurity off, the runner reads the page's location without asking for the AUT's URL,
  // then runs the page's load hooks
  it('the AUT loads a page the runner can read', () => {
    cy.then(() => {
      cy.state('autLocation', Cypress.Location.create('http://localhost:3501/fixtures/generic.html'))

      return Cypress.cy.driver.runPageLoadHooks?.()
    })
  })

  it('\'currentOrigin\' is the origin of that page', () => {
    cy.then(() => mapOrigins(Cypress, 'currentOrigin')).should('deep.equal', ['http://localhost:3501'])
  })

  it('\'*\' leaves out the runner\'s origin and includes baseUrl\'s', () => {
    cy.then(() => mapOrigins(Cypress, '*')).then((origins) => {
      expect(origins).to.include(baseUrlOrigin())
      expect(origins).not.to.include(window.location.origin)
    })
  })
})
