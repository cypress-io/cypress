import { getStorage, setStorage } from '../../../../src/cy/commands/sessions/storage'
import { byDriver } from '../../../support/driver'

describe('src/cy/commands/sessions/storage', () => {
  describe('setStorage()', () => {
    it('returns unique origins when requesting all origins', () => {
      byDriver({
        legacy: () => {
          cy.visit('http://localhost:3500/fixtures/generic.html')
          .then(() => {
            localStorage.key1 = 'val1'

            return setStorage(Cypress, { localStorage: [{ value: { key2: 'val2' } }] })
          })
          .then(() => {
            expect(window.localStorage.key2).equal('val2')
          })
          .then(() => {
            return setStorage(Cypress, {
              localStorage: [
                // set localStorage on different origin
                { origin: 'http://www.foobar.com:3500', value: { key2: 'val' }, clear: true },
                // set localStorage on current origin
                { value: { key3: 'val' }, clear: true },
              ],
            })
          })
          .then(() => getStorage(Cypress, { origin: ['current_url', 'http://www.foobar.com:3500'] }))
          .then((result) => {
            expect(result).deep.equal({
              localStorage: [
                { origin: 'http://localhost:3500', value: { key3: 'val' } },
                { origin: 'http://www.foobar.com:3500', value: { key2: 'val' } },
              ],
              sessionStorage: [],
            })
          })
        },
        // the current origin's storage is the AUT's, apart from the spec's
        experimental: () => {
          cy.visit('http://localhost:3500/fixtures/generic.html')
          cy.evaluate(() => {
            window.localStorage.key1 = 'val1'
          })
          .then(() => setStorage(Cypress, { localStorage: [{ value: { key2: 'val2' } }] }))

          cy.evaluate(() => window.localStorage.key2).should('equal', 'val2')
          .then(() => {
            return setStorage(Cypress, {
              localStorage: [
                // set localStorage on different origin
                { origin: 'http://www.foobar.com:3500', value: { key2: 'val' }, clear: true },
                // set localStorage on current origin
                { value: { key3: 'val' }, clear: true },
              ],
            })
          })
          // 'current_url' isn't a keyword, so the legacy body's resolves against the spec's origin, the AUT's there
          .then(() => getStorage(Cypress, { origin: ['currentOrigin', 'http://www.foobar.com:3500'] }))
          .then((result) => {
            expect(result).deep.equal({
              localStorage: [
                { origin: 'http://localhost:3500', value: { key3: 'val' } },
                { origin: 'http://www.foobar.com:3500', value: { key2: 'val' } },
              ],
              sessionStorage: [],
            })
          })
        },
      })
    })
  })
})
