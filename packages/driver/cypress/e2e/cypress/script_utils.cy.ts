import Promise from 'bluebird'
import $scriptUtils from '@packages/driver/src/cypress/script_utils'
import $networkUtils from '@packages/driver/src/cypress/network_utils'
import $sourceMapUtils from '@packages/driver/src/cypress/source_map_utils'
import { isExperimentalDriver } from '../../support/driver'

type RunScriptsOptions = Parameters<typeof $scriptUtils.runScripts>[0]

// the tests below exercise runScripts with deliberately partial browser,
// window and script fakes rather than the real spec-loading inputs
const runScripts = (options: Record<string, any>) => $scriptUtils.runScripts(options as RunScriptsOptions)

describe('src/cypress/script_utils', () => {
  context('#runScripts', () => {
    let scriptWindow
    const scripts = [
      { relativeUrl: 'cypress/integration/script1.js' },
      { relativeUrl: 'cypress/integration/script2.js' },
    ]

    beforeEach(() => {
      scriptWindow = {
        eval: cy.stub(),
        __onscriptIframeReady: cy.stub(),
      }

      cy.stub($networkUtils, 'fetch').resolves('the script contents')
      cy.stub($sourceMapUtils, 'extractSourceMap').returns(undefined)
      cy.stub($sourceMapUtils, 'initializeSourceMapConsumer').resolves()
    })

    it('fetches each script in non-webkit browsers', () => {
      return runScripts({
        browser: { family: 'chromium' },
        scripts,
        specWindow: scriptWindow,
        testingType: 'e2e',
      })
      .then(() => {
        expect($networkUtils.fetch).to.be.calledTwice
        expect($networkUtils.fetch).to.be.calledWith(scripts[0].relativeUrl)
        expect($networkUtils.fetch).to.be.calledWith(scripts[1].relativeUrl)
      })
    })

    it('appends each script in e2e webkit', () => {
      const foundScript = {
        after: cy.stub(),
      }
      const createdScript1 = {
        addEventListener: cy.stub(),
        src: '',
      }
      const createdScript2 = {
        addEventListener: cy.stub(),
        src: '',
      }
      const doc = {
        querySelector: cy.stub().returns(foundScript),
        createElement: cy.stub(),
      }

      doc.createElement.onCall(0).returns(createdScript1)
      doc.createElement.onCall(1).returns(createdScript2)

      scriptWindow.document = doc

      const runScriptsPromise = runScripts({
        scripts,
        specWindow: scriptWindow,
        browser: { family: 'webkit' },
        testingType: 'e2e',
      })

      // appendScripts goes through Bluebird.each, which appends each script a tick
      // after the previous one loads, so wait a tick before checking each one
      return Promise.delay(1)
      .then(() => {
        expect(createdScript1.addEventListener).to.be.calledWith('load')
        createdScript1.addEventListener.lastCall.args[1]()

        return Promise.delay(1)
      })
      .then(() => {
        expect(createdScript2.addEventListener).to.be.calledWith('load')
        createdScript2.addEventListener.lastCall.args[1]()

        return runScriptsPromise
      })
      .then(() => {
        // sets script src
        expect(createdScript1.src).to.equal(scripts[0].relativeUrl)
        expect(createdScript2.src).to.equal(scripts[1].relativeUrl)

        // appends scripts
        expect(foundScript.after).to.be.calledTwice
        expect(foundScript.after).to.be.calledWith(createdScript1)
        expect(foundScript.after).to.be.calledWith(createdScript2)
      })
    })

    it('extracts the source map from each script', () => {
      return runScripts({
        browser: { family: 'chromium' },
        scripts,
        specWindow: scriptWindow,
        testingType: 'e2e',
      })
      .then(() => {
        expect($sourceMapUtils.extractSourceMap).to.be.calledTwice
        expect($sourceMapUtils.extractSourceMap).to.be.calledWith('the script contents')
        expect($sourceMapUtils.extractSourceMap).to.be.calledWith('the script contents')
      })
    })

    it('evals each script', () => {
      // a script's URL is on the runner's origin, which the experimental driver serves apart from baseUrl's
      const runnerOrigin = isExperimentalDriver() ? window.top!.location.origin : 'http://localhost:3500'

      return runScripts({
        browser: { family: 'chromium' },
        scripts,
        specWindow: scriptWindow,
        testingType: 'e2e',
      })
      .then(() => {
        expect(scriptWindow.eval).to.be.calledTwice
        expect(scriptWindow.eval).to.be.calledWith(`the script contents\n//# sourceURL=${runnerOrigin}cypress/integration/script1.js`)
        expect(scriptWindow.eval).to.be.calledWith(`the script contents\n//# sourceURL=${runnerOrigin}cypress/integration/script2.js`)
      })
    })
  })

  context('#runPromises', () => {
    it('handles promises and doesnt try to fetch + eval manually', () => {
      const scriptsAsPromises = [() => Promise.resolve(), () => Promise.resolve()]

      return runScripts({
        browser: { family: 'chromium' },
        scripts: scriptsAsPromises,
        specWindow: {},
        testingType: 'e2e',
      })
      .then((result) => {
        expect(result).to.have.length(scriptsAsPromises.length)
      })
    })
  })
})
