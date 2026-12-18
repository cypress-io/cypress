import CryptoJS from 'crypto-js'
import type { TemplateExecutor } from 'lodash'
import { describeLegacyDriverOnly } from '../../../support/driver'

// NOTE: in order to run these tests, the following config flags need to be set
//    experimentalModifyObstructiveThirdPartyCode=true
// cy.origin is legacy-only; e2e/remote_cross_origin/integrity.cy.ts covers this under the experimental driver
describeLegacyDriverOnly('Integrity Preservation', { browser: '!webkit' }, () => {
  // Add common SRI hashes used when setting script/link integrity.
  // These are the ones supported by SRI (see https://developer.mozilla.org/en-US/docs/Web/Security/Subresource_Integrity#using_subresource_integrity)
  // For our tests, we will use CryptoJS to calculate these hashes as they can regenerate the integrity without us having to do it manually every
  // single time the file changes. But if needed, this can be generated manually in the console by running simply run:
  //     cat integrity.js|css | openssl dgst -sha384 -binary | openssl base64 -A
  // the outputted hash is appended to the algorithm name, all lowercase with a trailing dash. For example:
  //     sha256-MGkilwijzWAi/LutxKC+CWhsXXc6t1tXTMqY1zakP8c=
  // See https://developer.mozilla.org/en-US/docs/Web/Security/Subresource_Integrity on SRI integrity.

  const availableDigests = ['SHA256', 'SHA384', 'SHA512']
  const integrityJSDigests: { [key: string]: string } = {}
  const integrityCSSDigests: { [key: string]: string } = {}
  let templateExecutor: TemplateExecutor

  before(() => {
    // Before running our tests, we need to build out digests to inject into our HTML ejs template
    // so we can set the integrity tag appropriately for the digest.

    // This requires building digests for the integrity JS file that the regex-rewriter will rewrite.
    cy.readFile('cypress/fixtures/integrity.js').then((integrityJS) => {
      availableDigests.forEach((algo) => {
        const hash = CryptoJS[algo](integrityJS)
        const stringifiedBase64 = hash.toString(CryptoJS.enc.Base64)

        integrityJSDigests[algo] = stringifiedBase64
      })
    })

    // And building digests for the integrity CSS file that SHOULDN'T be impacted, but important to test against.
    cy.readFile('cypress/fixtures/integrity.css').then((integrityCSS) => {
      availableDigests.forEach((algo) => {
        const hash = CryptoJS[algo](integrityCSS)
        const stringifiedBase64 = hash.toString(CryptoJS.enc.Base64)

        integrityCSSDigests[algo] = stringifiedBase64
      })
    })

    cy.fixture('scripts-with-integrity').then((integrityTemplate) => {
      templateExecutor = Cypress._.template(integrityTemplate, { variable: 'data' })
    })
  })

  describe('<script> tags', () => {
    availableDigests.forEach((algo) => {
      it(`preserves integrity with static <script> in HTML with ${algo} integrity.`, () => {
        cy.then(() => {
          const compiledTemplate = templateExecutor({
            staticScriptInjection: true,
            integrityValue: `${algo.toLowerCase()}-${integrityJSDigests[algo]}`,
          })

          cy.intercept('http://www.foobar.com:3500/fixtures/scripts-with-integrity.html', compiledTemplate)
        })

        cy.visit('fixtures/primary-origin.html')
        cy.get('[data-cy="integrity-link"]').click()
        cy.origin('http://www.foobar.com:3500', () => {
          // The added script, if integrity matches, should execute and
          // add a <p> element with 'integrity script loaded' as the text
          cy.get('#integrity', {
            timeout: 1000,
          }).should('contain', 'integrity script loaded')

          cy.get('#static-set-integrity-script').should('have.attr', 'cypress-stripped-integrity')
        })
      })

      it(`preserves integrity with dynamically added <script> in HTML with ${algo} integrity.`, () => {
        cy.then(() => {
          const compiledTemplate = templateExecutor({
            dynamicScriptInjection: true,
            integrityValue: `${algo.toLowerCase()}-${integrityJSDigests[algo]}`,
          })

          cy.intercept('http://www.foobar.com:3500/fixtures/scripts-with-integrity.html', compiledTemplate)
        })

        cy.visit('fixtures/primary-origin.html')
        cy.get('[data-cy="integrity-link"]').click()
        cy.origin('http://www.foobar.com:3500', () => {
          // The added script, if integrity matches, should execute and
          // add a <p> element with 'integrity script loaded' as the text
          cy.get('#integrity', {
            timeout: 1000,
          }).should('contain', 'integrity script loaded')

          cy.get('#dynamic-set-integrity-script').should('have.attr', 'cypress-stripped-integrity')
        })
      })

      it(`preserves integrity with a <script> whose integrity property is set at runtime with ${algo} integrity.`, () => {
        cy.then(() => {
          const compiledTemplate = templateExecutor({
            dynamicScriptPropertyInjection: true,
            integrityValue: `${algo.toLowerCase()}-${integrityJSDigests[algo]}`,
          })

          cy.intercept('http://www.foobar.com:3500/fixtures/scripts-with-integrity.html', compiledTemplate)
        })

        cy.visit('fixtures/primary-origin.html')
        cy.get('[data-cy="integrity-link"]').click()
        cy.origin('http://www.foobar.com:3500', () => {
          // The added script, if integrity matches, should execute and
          // add a <p> element with 'integrity script loaded' as the text
          cy.get('#integrity', {
            timeout: 1000,
          }).should('contain', 'integrity script loaded')

          cy.get('#dynamic-set-integrity-script').should('have.attr', 'cypress-stripped-integrity')
        })
      })
    })
  })

  describe('<link> tags', () => {
    availableDigests.forEach((algo) => {
      it(`preserves integrity with static <link> in HTML with ${algo} integrity.`, () => {
        cy.then(() => {
          const compiledTemplate = templateExecutor({
            staticLinkInjection: true,
            integrityValue: `${algo.toLowerCase()}-${integrityCSSDigests[algo]}`,
          })

          cy.intercept('http://www.foobar.com:3500/fixtures/scripts-with-integrity.html', compiledTemplate)
        })

        cy.visit('fixtures/primary-origin.html')
        cy.get('[data-cy="integrity-link"]').click()
        cy.origin('http://www.foobar.com:3500', () => {
          cy.get('[data-cy="integrity-header"]', {
            timeout: 1000,
          }).then((integrityHeader) => {
            // The added link, if integrity matches, should execute and
            // add a color 'red' to the data-cy="integrity-header" element
            expect(window.getComputedStyle(integrityHeader[0]).getPropertyValue('color')).to.equal('rgb(255, 0, 0)')
          })

          cy.get('#static-set-integrity-link').should('have.attr', 'cypress-stripped-integrity')
        })
      })

      it(`preserves integrity with dynamically added <link> in HTML with ${algo} integrity.`, () => {
        cy.then(() => {
          const compiledTemplate = templateExecutor({
            dynamicLinkInjection: true,
            integrityValue: `${algo.toLowerCase()}-${integrityCSSDigests[algo]}`,
          })

          cy.intercept('http://www.foobar.com:3500/fixtures/scripts-with-integrity.html', compiledTemplate)
        })

        cy.visit('fixtures/primary-origin.html')
        cy.get('[data-cy="integrity-link"]').click()
        cy.origin('http://www.foobar.com:3500', () => {
          cy.get('[data-cy="integrity-header"]', {
            timeout: 1000,
          }).then((integrityHeader) => {
            // The added link, if integrity matches, should execute and
            // add a color 'red' to the data-cy="integrity-header" element
            expect(window.getComputedStyle(integrityHeader[0]).getPropertyValue('color')).to.equal('rgb(255, 0, 0)')
          })

          cy.get('#dynamic-set-integrity-link').should('have.attr', 'cypress-stripped-integrity')
        })
      })

      it(`preserves integrity with a <link> whose integrity property is set at runtime with ${algo} integrity.`, () => {
        cy.then(() => {
          const compiledTemplate = templateExecutor({
            dynamicLinkPropertyInjection: true,
            integrityValue: `${algo.toLowerCase()}-${integrityCSSDigests[algo]}`,
          })

          cy.intercept('http://www.foobar.com:3500/fixtures/scripts-with-integrity.html', compiledTemplate)
        })

        cy.visit('fixtures/primary-origin.html')
        cy.get('[data-cy="integrity-link"]').click()
        cy.origin('http://www.foobar.com:3500', () => {
          cy.get('[data-cy="integrity-header"]', {
            timeout: 1000,
          }).then((integrityHeader) => {
            // The added link, if integrity matches, should execute and
            // add a color 'red' to the data-cy="integrity-header" element
            expect(window.getComputedStyle(integrityHeader[0]).getPropertyValue('color')).to.equal('rgb(255, 0, 0)')
          })

          cy.get('#dynamic-set-integrity-link').should('have.attr', 'cypress-stripped-integrity')
        })
      })
    })
  })

  // The cases above run cross-origin (handled by experimentalModifyObstructiveThirdPartyCode).
  // These exercise removeSRIAttributes: the resource is served first-party (rewritten by
  // modifyObstructiveCode, invalidating any pinned hash) in the primary AUT frame.
  describe('first-party resources (removeSRIAttributes)', () => {
    availableDigests.forEach((algo) => {
      it(`preserves integrity with static <script> in first-party HTML with ${algo} integrity.`, () => {
        cy.then(() => {
          const compiledTemplate = templateExecutor({
            staticScriptInjection: true,
            integrityValue: `${algo.toLowerCase()}-${integrityJSDigests[algo]}`,
          })

          cy.intercept('http://localhost:3500/fixtures/scripts-with-integrity.html', compiledTemplate)
        })

        cy.visit('fixtures/scripts-with-integrity.html')
        // The added script, if integrity matches, should execute and
        // add a <p> element with 'integrity script loaded' as the text
        cy.get('#integrity', {
          timeout: 1000,
        }).should('contain', 'integrity script loaded')

        cy.get('#static-set-integrity-script').should('have.attr', 'cypress-stripped-integrity')
      })

      it(`preserves integrity with a first-party <script> whose integrity property is set at runtime with ${algo} integrity.`, () => {
        cy.then(() => {
          const compiledTemplate = templateExecutor({
            dynamicScriptPropertyInjection: true,
            integrityValue: `${algo.toLowerCase()}-${integrityJSDigests[algo]}`,
          })

          cy.intercept('http://localhost:3500/fixtures/scripts-with-integrity.html', compiledTemplate)
        })

        cy.visit('fixtures/scripts-with-integrity.html')
        cy.get('#integrity', {
          timeout: 1000,
        }).should('contain', 'integrity script loaded')

        cy.get('#dynamic-set-integrity-script').should('have.attr', 'cypress-stripped-integrity')
      })

      it(`preserves integrity with a first-party <link> whose integrity property is set at runtime with ${algo} integrity.`, () => {
        cy.then(() => {
          const compiledTemplate = templateExecutor({
            dynamicLinkPropertyInjection: true,
            integrityValue: `${algo.toLowerCase()}-${integrityCSSDigests[algo]}`,
          })

          cy.intercept('http://localhost:3500/fixtures/scripts-with-integrity.html', compiledTemplate)
        })

        cy.visit('fixtures/scripts-with-integrity.html')
        cy.get('[data-cy="integrity-header"]', {
          timeout: 1000,
        }).then((integrityHeader) => {
          // The added link, if integrity matches, should apply a color 'red' to the header
          expect(window.getComputedStyle(integrityHeader[0]).getPropertyValue('color')).to.equal('rgb(255, 0, 0)')
        })

        cy.get('#dynamic-set-integrity-link').should('have.attr', 'cypress-stripped-integrity')
      })
    })
  })
})
