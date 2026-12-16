import type { ReceivedCypressOptions } from '@packages/types'
import type { DraggablePanel } from '../../src/runner/useRunnerStyle'

const testingTypes = ['component', 'e2e'] as const

const dragHandleToClientX = (panel: DraggablePanel, x: number) => {
  cy.get(`[data-cy="${panel}ResizeHandle"]`).trigger('mousedown', { eventConstructor: 'MouseEvent' })
  cy.get(`[data-cy="${panel}ResizeHandle"]`).trigger('mousemove', { clientX: x })
  cy.get(`[data-cy="${panel}ResizeHandle"]`).trigger('mouseup', { eventConstructor: 'MouseEvent' })
}

function startAtSpecsPage (testingType: typeof testingTypes[number]) {
  cy.scaffoldProject('cypress-in-cypress')
  cy.findBrowsers()

  openProject(testingType)

  cy.startAppServer(testingType)
  cy.visitApp()
  cy.specsPageIsVisible()
}

function openProject (testingType: typeof testingTypes[number]) {
  if (testingType === 'e2e') {
    cy.openProject('cypress-in-cypress')
  } else {
    cy.openProject('cypress-in-cypress', ['--component'])
  }
}

// For Cypress-in-Cypress tests that do not vary based on testing type
describe('Cypress in Cypress', { viewportWidth: 1500, defaultCommandTimeout: 10000 }, () => {
  testingTypes.forEach((testingType) => {
    it(`handles automation disconnects in ${testingType}`, () => {
      startAtSpecsPage(testingType)

      cy.get('[data-cy="spec-item"]').first().click()
      cy.waitForSpecToFinish()

      cy.withCtx((ctx) => {
        ctx.coreData.servers.cdpSocketServer?.emit('automation:disconnected')
      })

      cy.contains('h2', 'The Cypress extension has disconnected')

      cy.withCtx((ctx, { sinon }) => {
        sinon.stub(ctx.actions.project, 'launchProject').resolves()
      })

      cy.contains('button', 'Reload the browser').click()

      cy.withCtx((ctx) => {
        expect(ctx.actions.project.launchProject).to.have.been.called
      })

      // cy.percySnapshot() // TODO: restore when Percy CSS is fixed. See https://github.com/cypress-io/cypress/issues/23435
    })

    it(`handles automation missing in ${testingType}`, () => {
      let connectedCallback: any

      startAtSpecsPage(testingType)

      cy.window().then((win) => {
        if (!win.ws) {
          throw new Error('"window.ws" is expected to be available')
        }

        const originalEmit: (...args: any[]) => unknown = win.ws.emit
        const stub = cy.stub(win.ws as any, 'emit')

        stub.callsFake((...args) => {
          if (args[0] === 'is:automation:client:connected') {
            connectedCallback = args[2]
          }

          originalEmit.call(win.ws, ...args)
        })
      })

      cy.get('[data-cy="spec-item"]').first().click()
      cy.waitForSpecToFinish()
      cy.get('#unified-reporter').should('be.visible').then(() => {
        connectedCallback(false)
      })

      cy.contains('h2', 'The Cypress extension is missing')

      // cy.percySnapshot() // TODO: restore when Percy CSS is fixed. See https://github.com/cypress-io/cypress/issues/23435

      cy.get('[data-cy="select-browser"]').click()

      // cy.percySnapshot() // TODO: restore when Percy CSS is fixed. See https://github.com/cypress-io/cypress/issues/23435

      cy.withCtx((ctx, { sinon }) => {
        sinon.stub(ctx.actions.project, 'launchProject').resolves()
      })

      cy.contains('li', 'Electron').click()

      cy.withCtx((ctx) => {
        expect(ctx.coreData.activeBrowser?.displayName).eq('Electron')
        expect(ctx.actions.project.launchProject).to.have.been.called
      })
    })

    describe('dragging panels', () => {
      beforeEach(() => {
        cy.scaffoldProject('cypress-in-cypress')
        cy.findBrowsers()
        openProject(testingType)
        cy.withCtx((ctx) => {
          ctx.coreData.localSettings.preferences.reporterWidth = 800
          ctx.coreData.localSettings.preferences.specListWidth = 250
          ctx.coreData.localSettings.preferences.isSpecsListOpen = false
        })

        cy.startAppServer(testingType)
        cy.visitApp()
        cy.specsPageIsVisible()

        cy.get('[data-cy="spec-item"]').first().click()
        // Let runner stabilize
        cy.get('#unified-reporter').should('be.visible')

        // validate that the width we set in `withCtx` above is the starting point
        cy.get(`[data-cy="reporter-panel"]`).invoke('outerWidth').should('eq', 800)
      })

      it(`scales the AUT correctly at various widths in ${testingType}`, () => {
      // validate that the width we set in `withCtx` above is the starting point
        cy.get(`[data-cy="reporter-panel"]`).invoke('outerWidth').should('eq', 800)

        cy.reporter().find('[data-cy="toggle-specs-button"]').click({ force: true })

        // this tooltip text confirms specs list is open
        cy.reporter().contains('Collapse Specs List')

        // we will move the right-hand handle of the Reporter
        // to these positions from the left of the screen
        const dragPositions = [1000, 1090, 900, 600]

        // based on viewport sizes for CT and e2e tests in the `cypress-in-cypress`
        // projects, we expect certain scale % values to be shown
        const testingTypeExpectedScales = {
          component: ['93%', '75%'],
          e2e: ['46%', '37%', '56%', '85%'],
        }

        // resize the reporter using each of the dragPositions and take Percy snapshots
        dragPositions.forEach((position, index) => {
          dragHandleToClientX('panel2', position)

          const expectedScale = testingTypeExpectedScales[testingType][index]

          // CT hits 100% scale "earlier" than E2E, so sometimes there is no expected scale
          if (expectedScale) {
            cy.contains(expectedScale).should('be.visible')
          } else {
            cy.contains('%)').should('not.exist')
          }
        })
      })

      it(`displays the UI correctly at 400 reporter width in ${testingType}`, () => {
      // this viewport should be tall enough to not scale even the e2e test
        cy.viewport(1500, 1300)

        // make sure the reporter is narrow enough (should be, but don't want to depend on leftover state from above)
        dragHandleToClientX('panel2', 400)

        cy.contains('%)').should('not.exist')

        cy.viewport(1500, 400)

        const expectedScale = testingType === 'component' ? '61%' : '46%'

        cy.contains(expectedScale).should('be.visible')

        cy.get('[data-cy="select-browser"]').should('be.visible')
      })
    })

    it(`hides the command log when hideCommandLog is set in open mode for ${testingType}`, () => {
      cy.scaffoldProject('cypress-in-cypress')
      cy.findBrowsers()
      cy.openProject('cypress-in-cypress')
      cy.startAppServer()
      cy.withCtx(async (ctx, o) => {
        const config = ctx._apis.projectApi.getConfig()

        o.sinon.stub(ctx._apis.projectApi, 'getConfig').returns({
          ...config,
          hideCommandLog: true,
        } as ReceivedCypressOptions)
      })

      cy.visitApp()
      cy.specsPageIsVisible()
      cy.contains('dom-content.spec').click()

      cy.findByTestId('aut-url-input').invoke('val').should('contain', 'http://localhost:4455/cypress/e2e/dom-content.html')
      cy.get('#reporter-frame').should('not.exist')
      cy.findByTestId('specs-list-panel').should('not.be.visible')
      cy.findByTestId('reporter-panel').should('not.be.visible')
      cy.findByTestId('sidebar').should('be.visible')
    })

    it(`checks that specs load when devServer configuration is not set in open mode for ${testingType}`, () => {
      cy.scaffoldProject('cypress-in-cypress')
      cy.findBrowsers()
      cy.openProject('cypress-in-cypress')
      cy.startAppServer()
      cy.visitApp()
      cy.specsPageIsVisible()
      cy.contains('dom-content.spec').should('exist')
      cy.withCtx(async (ctx, o) => {
        ctx.coreData.app.browserStatus = 'open'

        let config = await ctx.actions.file.readFileInProject('cypress.config.js')

        const oldFramework = `framework: 'react',`
        const oldBundler = `bundler: 'webpack',`
        const oldWebPackConfig = `webpackConfig: require('./webpack.config.js'),`

        config = config.replace(oldFramework, ``).replace(oldBundler, ``).replace(oldWebPackConfig, ``).replace(`devServer: {`, ``).replace(/\},/, ``)

        await ctx.actions.file.writeFileInProject('cypress.config.js', config)

        o.sinon.stub(ctx.actions.browser, 'closeBrowser')
        o.sinon.stub(ctx.actions.browser, 'relaunchBrowser')
      })

      cy.get('[data-cy="loading-spinner"]').should('be.visible')
      cy.get('[data-cy="loading-spinner"]').should('not.exist')

      // We navigate to another page to ensure the specs page re-renders with the updated changes in cypress config
      // so we can assert on an up to date specs page when we navigate back to it.

      cy.get('[href="#/runs"]').click()
      cy.location('hash').should('eq', '#/runs')
      cy.get('[href="#/specs"').click()
      cy.contains('accounts_list.spec').should('be.visible')
    })
  })

  it('restarts browser if there is a change on the config file affecting the browser', () => {
    startAtSpecsPage('e2e')
    cy.get('[data-cy="spec-item"]')

    cy.withCtx(async (ctx, o) => {
      ctx.coreData.app.browserStatus = 'open'

      let config = await ctx.actions.file.readFileInProject('cypress.config.js')

      config = config.replace(`e2e: {`, `e2e: {\n  chromeWebSecurity: false,\n`)

      await ctx.actions.file.writeFileInProject('cypress.config.js', config)

      o.sinon.stub(ctx.actions.browser, 'closeBrowser')
      o.sinon.stub(ctx.actions.browser, 'relaunchBrowser')
    })

    cy.get('[data-cy="loading-spinner"]').should('be.visible')
    cy.contains('[role="alert"]', 'Loading')

    cy.withRetryableCtx((ctx) => {
      expect(ctx.actions.browser.closeBrowser).to.be.called
      expect(ctx.actions.browser.relaunchBrowser).to.be.called
    })
  })

  it('restarts browser if there is a before:browser:launch task and there is a change on the config', () => {
    startAtSpecsPage('e2e')

    cy.withCtx(async (ctx, o) => {
      ctx.coreData.app.browserStatus = 'open'

      let config = await ctx.actions.file.readFileInProject('cypress.config.js')

      config = config.replace(`e2e: {`, `e2e: {\n  setupNodeEvents(on) {\n on('before:browser:launch', () => {})\n},\n`)
      await ctx.actions.file.writeFileInProject('cypress.config.js', config)
    })

    cy.get('[data-cy="spec-item"]')

    cy.withCtx(async (ctx, o) => {
      ctx.coreData.app.browserStatus = 'open'

      let config = await ctx.actions.file.readFileInProject('cypress.config.js')

      config = config.replace(`e2e: {`, `e2e: {\n  viewportHeight: 600,\n`)
      await ctx.actions.file.writeFileInProject('cypress.config.js', config)

      o.sinon.stub(ctx.actions.browser, 'closeBrowser')
      o.sinon.stub(ctx.actions.browser, 'relaunchBrowser')
    })

    cy.get('[data-cy="loading-spinner"]').should('be.visible')
    cy.contains('[role="alert"]', 'Loading')

    cy.withRetryableCtx((ctx) => {
      expect(ctx.actions.browser.closeBrowser).to.be.called
      expect(ctx.actions.browser.relaunchBrowser).to.be.called
    })
  })

  it('restarts server if there is a change on the config file affecting the server', () => {
    startAtSpecsPage('e2e')
    cy.get('[data-cy="spec-item"]')

    cy.withCtx(async (ctx, o) => {
      ctx.coreData.app.browserStatus = 'open'
      o.sinon.stub(ctx.actions.project, 'initializeActiveProject')

      let config = await ctx.actions.file.readFileInProject('cypress.config.js')

      config = config.replace(`{`, `{\n  watchForFileChanges: false,\n`)
      await ctx.actions.file.writeFileInProject('cypress.config.js', config)
    })

    cy.get('[data-cy="loading-spinner"]').should('be.visible')
    cy.contains('[role="alert"]', 'Loading')

    cy.withRetryableCtx((ctx) => {
      expect(ctx.actions.project.initializeActiveProject).to.be.called
    })
  })

  it('restarts server if baseUrl is updated in the config file', () => {
    startAtSpecsPage('e2e')
    cy.get('[data-cy="spec-item"]')

    cy.withCtx(async (ctx, o) => {
      ctx.coreData.app.browserStatus = 'open'
      o.sinon.stub(ctx.actions.project, 'initializeActiveProject')

      let config = await ctx.actions.file.readFileInProject('cypress.config.js')

      config = config.replace(`  e2e: {`, `  e2e: {\n  baseUrl: 'https://example.cypress.io',\n`)
      await ctx.actions.file.writeFileInProject('cypress.config.js', config)
    })

    cy.get('[data-cy="loading-spinner"]').should('be.visible')
    cy.contains('[role="alert"]', 'Loading')

    cy.withRetryableCtx((ctx) => {
      expect(ctx.actions.project.initializeActiveProject).to.be.called
    })
  })

  describe('runSpec mutation', () => {
    const postRunSpecMutation = () => {
      return cy.withCtx(async (ctx) => {
        const currentProject = ctx.currentProject?.replaceAll('\\', '/')
        const specPath = `${currentProject}/cypress/e2e/dom-content.spec.js`
        const url = `http://127.0.0.1:${ctx.coreData.servers.gqlServerPort}/__launchpad/graphql?`
        const payload = `{"query":"mutation{\\nrunSpec(specPath:\\"${specPath}\\"){\\n__typename\\n... on RunSpecResponse{\\ntestingType\\nbrowser{\\nid\\nname\\n}\\nspec{\\nid\\nname\\n}\\n}\\n}\\n}","variables":null}`

        ctx.coreData.app.browserStatus = 'open'

        /*
        Note: If this test starts failing, this fetch is the likely culprit.
        Validate the GQL payload above is still valid by logging the fetch response JSON
        */

        await ctx.util.fetch(
          url,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
            },
            body: payload,
          },
        )
      })
    }

    it('should trigger expected spec from POST', () => {
      startAtSpecsPage('e2e')

      cy.contains('E2E specs').should('be.visible')

      postRunSpecMutation()

      cy.reporter().contains('Dom Content').should('be.visible')
    })

    it('should restart the spec from POST when it is already active', () => {
      startAtSpecsPage('e2e')

      cy.contains('E2E specs').should('be.visible')

      postRunSpecMutation()

      cy.reporter().contains('Dom Content').should('be.visible')
      cy.waitForSpecToFinish({ passCount: 1 })

      let firstRunStartedAt: number | undefined

      cy.window().then((win) => {
        const [test] = Object.values((win as any).Cypress.runner.getAllTestsState()) as any[]

        firstRunStartedAt = new Date(test.wallClockStartedAt).getTime()
        expect(firstRunStartedAt).to.be.greaterThan(0)
      })

      postRunSpecMutation()

      // The same-spec target leaves the URL hash unchanged, so the app restarts the
      // runner in place — a fresh start time is the proof the spec actually reran.
      cy.window({ timeout: 15000 }).should((win) => {
        const [test] = Object.values((win as any).Cypress.runner.getAllTestsState()) as any[]

        expect(test.state).to.eq('passed')
        expect(new Date(test.wallClockStartedAt).getTime()).to.be.greaterThan(firstRunStartedAt!)
      })
    })
  })
})
