import type { FoundBrowser } from '@packages/types'

describe('Choose a browser page', () => {
  beforeEach(() => {
    cy.scaffoldProject('launchpad')
  })

  describe('System Browsers Detected', () => {
    beforeEach(() => {
      cy.findBrowsers({
        filter: (browser) => {
          return Cypress._.includes(['chrome', 'firefox', 'electron', 'edge'], browser.name) && browser.channel === 'stable'
        },
      })
    })

    it('launches when --browser is passed alone through the command line', () => {
      cy.withCtx((ctx, o) => {
        o.sinon.stub(ctx._apis.projectApi, 'launchProject').resolves()
      })

      cy.openProject('launchpad', ['--browser', 'edge'])
      cy.visitLaunchpad()

      cy.get('[data-cy=card]').then(($buttons) => {
        $buttons[0].click()
      })

      cy.withRetryableCtx((ctx, o) => {
        expect(ctx._apis.projectApi.launchProject).to.be.calledOnce
      })
    })

    it('preselects browser that is provided through the command line', () => {
      cy.withCtx((ctx, o) => {
        // stub launching project since we have `--browser --testingType --project` here
        o.sinon.stub(ctx._apis.projectApi, 'launchProject').resolves()
      })

      cy.openProject('launchpad', ['--e2e', '--browser', 'edge'])

      cy.visitLaunchpad()

      cy.get('h1').should('contain', 'Choose a browser')

      cy.getByRole('radio', { name: 'Edge v9', native: false }).filter('[aria-checked="true"]')

      cy.percySnapshot()

      cy.withRetryableCtx((ctx, o) => {
        expect(ctx._apis.projectApi.launchProject).to.be.calledOnce
      })
    })

    it('shows warning when launched with --browser name that cannot be matched to found browsers', () => {
      cy.withCtx((ctx, o) => {
        o.sinon.stub(ctx._apis.projectApi, 'launchProject').resolves()
      })

      cy.openProject('launchpad', ['--e2e', '--browser', 'doesNotExist'])
      cy.visitLaunchpad()

      cy.get('h1').should('contain', 'Choose a browser')
      cy.get('[data-cy="alert-header"]').should('contain', 'Warning: Browser Not Found')
      cy.get('[data-cy="alert-body"]')
      .should('contain', 'Browser: doesNotExist was not found on your system or is not supported by Cypress.')

      cy.get('[data-cy="alert-body"]').within(() => {
        cy.validateExternalLink({
          href: 'https://on.cypress.io/customize-browsers',
        })
      })

      // Ensure warning can be dismissed
      cy.get('[data-cy="alert-suffix-icon"]').click()
      cy.get('[data-cy="alert-header"]').should('not.exist')
      cy.withRetryableCtx((ctx, o) => {
        expect(ctx._apis.projectApi.launchProject).not.to.be.called
      })
    })

    it('shows warning when launched with --browser path option that cannot be matched to found browsers', () => {
      const path = '/path/does/not/exist'

      cy.openProject('launchpad', ['--e2e', '--browser', path])

      // Launchpad re-fetches its config on an increasing backoff while the project
      // loads (see Main.vue), so the loading spinner can outlast visitLaunchpad's
      // default settle timeout under CI load. Allow more time so it can clear.
      cy.visitLaunchpad({ spinnerTimeout: 30000 })

      cy.get('h1').should('contain', 'Choose a browser')

      cy.get('[data-cy="alert-header"]').should('contain', 'Warning: Browser Not Found')
      cy.get('[data-cy="alert-body"]').as('AlertBody')
      .should('contain', `We could not identify a known browser at the path you provided: ${path}`)

      cy.validateExternalLink({
        href: 'https://on.cypress.io/troubleshooting-launching-browsers',
      })

      // The exception thrown is presented in the alert's second code element and
      // varies depending on platform
      if (Cypress.platform === 'win32') {
        cy.get('@AlertBody').find('code').eq(1).should('have.text', `win-version-info is unable to access file: \\${path.replaceAll('/', '\\')}`)
      } else if (Cypress.platform === 'linux') {
        cy.get('@AlertBody').find('code').eq(1).should('have.text', `spawn ${path} ENOENT`)
      } else {
        cy.get('@AlertBody').find('code').eq(1).should('contain.text', `Unable to find browser with path ${path}`)
      }

      cy.percySnapshot()

      // Ensure warning can be dismissed
      cy.get('[data-cy="alert-suffix-icon"]').click()
      cy.get('[data-cy="alert-header"]').should('not.exist')

      cy.visitLaunchpad({ spinnerTimeout: 30000 })
      cy.get('h1').should('contain', 'Choose a browser')
      cy.get('[data-cy="alert-header"]').should('not.exist')
    })

    it('shows installed browsers with their relevant properties', () => {
      cy.openProject('launchpad', ['--e2e'])

      cy.visitLaunchpad()

      cy.get('h1').should('contain', 'Choose a browser')

      cy.getByRole('radio', { name: 'Chrome v1', native: false })

      cy.getByRole('radio', { name: 'Firefox v6', native: false })

      // Electron's accessible name includes its deprecated ribbon text.
      cy.getByRole('radio', { name: /Electron v13/, native: false })

      cy.getByRole('radio', { name: 'Edge v9', native: false })

      // Electron is deprecated: it sorts after the other supported browsers and
      // renders a deprecated ribbon with an informational tooltip.
      cy.get('[data-cy="open-browser-list"] [data-cy-browser]').last()
      .should('have.attr', 'data-cy-browser', 'electron')

      cy.get('[data-cy-browser="electron"]').within(() => {
        cy.findByTestId('deprecated-ribbon').should('contain', 'Deprecated').trigger('mouseenter')
      })

      cy.contains('Deprecated browser').should('be.visible')
      cy.contains('a', 'See supported browsers').should('have.attr', 'href', 'https://on.cypress.io/launching-browsers')
    })

    it('performs mutation to launch selected browser when launch button is pressed', () => {
      cy.openProject('launchpad', ['--e2e'])

      cy.visitLaunchpad()

      cy.get('h1').should('contain', 'Choose a browser')

      cy.contains('button', 'Start E2E Testing in Chrome').as('launchButton')

      // Stub out response to prevent browser launch but not break internals
      cy.intercept('mutation-OpenBrowser_LaunchProject', {
        body: {
          data: {
            launchOpenProject: true,
            setProjectPreferencesInGlobalCache: {
              currentProject: {
                id: 'test-id',
                title: 'launchpad',
                __typename: 'CurrentProject',
              },
              __typename: 'Query',
            },
          },
        },
        delay: 500,
      }).as('launchProject')

      cy.get('@launchButton').click()

      cy.wait('@launchProject').then(({ request }) => {
        expect(request?.body.variables.testingType).to.eq('e2e')
      })

      cy.withCtx((ctx) => {
        ctx.actions.app.setBrowserStatus('opening')
      })

      cy.contains('button', 'Opening E2E Testing in Chrome')

      cy.withCtx((ctx) => {
        ctx.actions.app.setBrowserStatus('open')
      })

      cy.contains('button', 'Running Chrome')

      cy.withCtx((ctx) => {
        ctx.actions.app.setBrowserStatus('closed')
      })

      cy.contains('button', 'Start E2E Testing in Chrome')
    })

    it('performs mutation to change selected browser when browser item is clicked', () => {
      cy.openProject('launchpad', ['--e2e'])

      cy.visitLaunchpad()

      cy.get('h1').should('contain', 'Choose a browser')

      cy.getByRole('radio', { name: 'Chrome v1', native: false }).filter('[aria-checked="true"]').as('chromeItem')
      cy.getByRole('radio', { name: 'Firefox v6', native: false }).filter('[aria-checked="false"]').as('firefoxItem')

      cy.contains('button', 'Start E2E Testing in Chrome').should('be.visible')

      cy.intercept('mutation-OpenBrowserList_SetBrowser').as('setBrowser')

      cy.get('@firefoxItem').click()
      cy.getByRole('radio', { name: 'Firefox v6', native: false }).find('label').then(($label) => {
        cy.wait('@setBrowser').its('request.body.variables.id').should('eq', $label.attr('for'))
      })

      cy.getByRole('radio', { name: 'Chrome v1', native: false }).filter('[aria-checked="false"]')
      cy.getByRole('radio', { name: 'Firefox v6', native: false }).filter('[aria-checked="true"]')

      cy.contains('button', 'Start E2E Testing in Firefox').should('be.visible')
    })

    it('prevents calling launchProject multiple times', () => {
      cy.openProject('launchpad', ['--e2e'])

      cy.visitLaunchpad()

      cy.get('h1').should('contain', 'Choose a browser')

      cy.withCtx((ctx, o) => {
        o.sinon.stub(ctx.actions.project, 'launchProject')
      })

      cy.intercept('mutation-OpenBrowser_LaunchProject', cy.stub().as('launchProject'))
      cy.contains('button', 'Start E2E Testing in Chrome').dblclick()

      cy.get('@launchProject').its('callCount').should('equal', 1)
    })

    it('performs mutation to close browser', () => {
      cy.openProject('launchpad', ['--e2e'])

      cy.visitLaunchpad()

      // `visitLaunchpad` resolves before the browser list mounts, and the list only learns
      // about status changes through the subscription it opens on mount.
      cy.contains('button', 'Start E2E Testing in Chrome').should('be.visible')

      cy.withCtx((ctx) => {
        ctx.actions.app.setBrowserStatus('open')
      })

      cy.contains('button', 'Running Chrome')

      cy.intercept('mutation-OpenBrowser_CloseBrowser').as('closeBrowser')
      cy.contains('button', 'Close').click()
      cy.wait('@closeBrowser')
    })

    it('performs mutation to focus open browser when focus button is pressed', () => {
      cy.openProject('launchpad', ['--e2e'])

      cy.visitLaunchpad()

      cy.get('h1').should('contain', 'Choose a browser')

      cy.contains('button', 'Start E2E Testing in Chrome').should('be.visible')

      cy.withCtx((ctx) => {
        ctx.actions.app.setBrowserStatus('open')
      })

      cy.contains('button', 'Running Chrome').as('launchButton')

      cy.contains('button', 'Focus').as('focusButton')

      cy.intercept('mutation-OpenBrowser_FocusActiveBrowserWindow').as('focusBrowser')

      cy.withCtx((ctx, o) => {
        o.sinon.stub(ctx.actions.browser, 'focusActiveBrowserWindow')
      })

      cy.get('@focusButton').click()

      cy.wait('@focusBrowser').then(() => {
        cy.withCtx((ctx) => {
          expect(ctx.actions.browser.focusActiveBrowserWindow).to.be.called
        })
      })
    })

    it('should launch project if relaunchBrowser is set', () => {
      cy.intercept('query-OpenBrowser', (req) => {
        req.on('before:response', (res) => {
          res.body.data.currentProject.browserStatus = 'open'
        })
      })

      cy.openProject('launchpad', ['--e2e'])
      cy.withCtx((ctx, o) => {
        ctx.project.setRelaunchBrowser(true)
        o.sinon.stub(ctx.actions.project, 'launchProject')
      })

      cy.visitLaunchpad()

      cy.get('h1').should('contain', 'Choose a browser')

      cy.withCtx((ctx) => {
        expect(ctx.actions.project.launchProject).to.have.been.called
      })
    })

    it('subscribes to changes to browserStatus/activeBrowser through the browserStatusUpdated subscription', { retries: 15 }, () => {
      cy.openProject('launchpad', ['--e2e'])

      cy.visitLaunchpad()

      cy.get('h1').should('contain', 'Choose a browser')

      cy.getByRole('radio', { name: 'Chrome v1', native: false }).filter('[aria-checked="true"]').as('chromeItem')

      cy.withCtx((ctx, o) => {
        o.sinon.stub(ctx.actions.project, 'launchProject')
      })

      cy.contains('button', 'Start E2E Testing in Chrome').should('be.visible').click()

      cy.withCtx((ctx) => {
        ctx.actions.app.setBrowserStatus('open')
      })

      cy.contains('button', 'Running Chrome')

      // Updating active browser in conjunction with the browser status to ensure that changes to
      // both are reflected in the UI.
      cy.withCtx(async (ctx) => {
        await ctx.actions.browser.setActiveBrowser(ctx.lifecycleManager.browsers!.find((browser) => browser.name === 'firefox') as FoundBrowser)
        ctx.actions.app.setBrowserStatus('closed')
      })

      cy.contains('button', 'Start E2E Testing in Firefox').should('be.visible')
      cy.getByRole('radio', { name: 'Firefox v6', native: false }).filter('[aria-checked="true"]').should('be.visible')
    })

    it('should return to welcome screen if user modifies the config file to not include the current testing type and recover', () => {
      cy.openProject('launchpad', ['--e2e'])
      cy.visitLaunchpad()

      cy.get('h1').should('contain', 'Choose a browser')

      cy.withCtx(async (ctx) => {
        await ctx.actions.file.writeFileInProject('cypress.config.js', 'module.exports = {}')
      })

      cy.get('h1').should('contain', 'Welcome to Cypress!')
      cy.contains('[data-cy-testingtype="e2e"]', 'Not Configured')

      cy.withCtx(async (ctx) => {
        await ctx.actions.file.writeFileInProject('cypress.config.js',
          `module.exports = {
  e2e: {
    setupNodeEvents: (on, config) => config,
    supportFile: false,
  },
}`)
      })

      cy.get('h1').should('contain', 'Welcome to Cypress!')
      cy.get('[data-cy-testingtype="e2e"]').should('not.contain', 'Not Configured')
    })
  })

  describe('No System Browsers Detected', () => {
    it('shows single electron browser option when no system browsers are detected and process is running in electron', () => {
      cy.log('This test simulates the Electron browser injection performed by server.getBrowsers')
      cy.findBrowsers({
        filter: (browser) => {
          return browser.name === 'electron'
        },
      })

      cy.openProject('launchpad', ['--e2e'])

      cy.visitLaunchpad()

      cy.get('h1').should('contain', 'Choose a browser')

      cy.get('[data-cy="open-browser-list"]').children().should('have.length', 1)

      cy.getByRole('radio', { name: /Electron v13/, native: false }).filter('[aria-checked="true"]')

      // Even as the lone, preselected browser, Electron is marked deprecated.
      cy.get('[data-cy-browser="electron"]').within(() => {
        cy.findByTestId('deprecated-ribbon').should('contain', 'Deprecated')
      })

      cy.percySnapshot()
    })
  })
})
