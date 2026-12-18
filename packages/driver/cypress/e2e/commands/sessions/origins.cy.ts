import { getAllHtmlOrigins, mapOrigins } from '../../../../src/cy/commands/sessions/origins'
import { isExperimentalDriver } from '../../../support/driver'
const $Cypress = require('../../../../src/cypress').default

// A Cypress instance without a cy stands for the AUT's current origin with the spec's own. The
// legacy driver serves the spec on baseUrl's origin; the experimental driver serves it apart.
const withSpecOrigin = (origins: string[]) => isExperimentalDriver() ? [...origins, window.location.origin] : origins

describe('src/cy/commands/sessions/origins', () => {
  let CypressInstance
  let baseUrl

  beforeEach(function () {
    CypressInstance = new $Cypress()
    baseUrl = Cypress.config('baseUrl')
  })

  describe('mapOrigins()', () => {
    it('returns unique origins when requesting all origins', () => {
      const storedOrigins = {
        [baseUrl]: {},
        'https://example.com': {},
        'http://foobar.com': {},
      }

      cy.stub(CypressInstance, 'backend')
      .callThrough()
      .withArgs('get:rendered:html:origins')
      .resolves(storedOrigins)

      cy.wrap(mapOrigins(CypressInstance, '*')).then((origins) => {
        expect(origins).to.deep.equal(withSpecOrigin([baseUrl, 'https://example.com', 'http://foobar.com']))
      })
    })

    it('returns current origin when requesting the current origin', () => {
      cy.stub(CypressInstance, 'backend').callThrough().withArgs('get:rendered:html:origins')

      cy.wrap(mapOrigins(CypressInstance, 'currentOrigin')).then((origins) => {
        expect(origins).to.deep.equal(isExperimentalDriver() ? [window.location.origin] : [baseUrl])
        expect(CypressInstance.backend).not.to.be.calledWith('get:rendered:html:origins')
      })
    })

    it('returns specific origin when requesting a specific origin', () => {
      cy.stub(CypressInstance, 'backend').callThrough().withArgs('get:rendered:html:origins')

      cy.wrap(mapOrigins(CypressInstance, 'https://example.com/random_page?1')).then((origins) => {
        expect(origins).to.deep.equal(['https://example.com'])
        expect(CypressInstance.backend).not.to.be.calledWith('get:rendered:html:origins')
      })
    })

    it('return origins when requesting a list of origins', () => {
      const storedOrigins = {
        [baseUrl]: {},
        'https://example.com': {},
        'http://foobar.com': {},
        'https://other.com': {},
      }

      cy.stub(CypressInstance, 'backend')
      .callThrough()
      .withArgs('get:rendered:html:origins')
      .resolves(storedOrigins)

      cy.wrap(mapOrigins(CypressInstance, ['*', 'https://other.com'])).then((origins) => {
        expect(origins).to.deep.equal(withSpecOrigin([baseUrl, 'https://example.com', 'http://foobar.com', 'https://other.com']))
      })
    })
  })

  describe('getAllHtmlOrigins()', () => {
    it('returns rendered html origins from backend', () => {
      const storedOrigins = {
        [baseUrl]: {},
        'https://example.com': {},
        'http://foobar.com': {},
      }

      cy.stub(CypressInstance, 'backend')
      .callThrough()
      .withArgs('get:rendered:html:origins')
      .resolves(storedOrigins)

      cy.wrap(getAllHtmlOrigins(CypressInstance)).then((origins) => {
        expect(origins).to.deep.equal(withSpecOrigin([baseUrl, 'https://example.com', 'http://foobar.com']))
      })
    })
  })
})
