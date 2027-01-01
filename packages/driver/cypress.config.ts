// tslint:disable-next-line: no-implicit-dependencies - cypress
import { defineConfig } from 'cypress'
import { devServer as cypressWebpackDevServer } from '@cypress/webpack-dev-server'

export const baseConfig: Cypress.ConfigOptions = {
  projectId: 'ypt4pf',
  experimentalWebKitSupport: true,
  env: {
    CI: process.env.CI,
    CY_ENV_FOO: 'foo',
    CY_ENV_BAR: 'bar',
    CY_ENV_BAZ: 'baz',
  },
  hosts: {
    'foobar.com': '127.0.0.1',
    '*.foobar.com': '127.0.0.1',
    'barbaz.com': '127.0.0.1',
    '*.barbaz.com': '127.0.0.1',
    '*.idp.com': '127.0.0.1',
    'localalias': '127.0.0.1',
  },
  reporter: require.resolve('cypress-multi-reporters'),
  reporterOptions: {
    configFile: '../../mocha-reporter-config.json',
  },
  e2e: {
    experimentalOriginDependencies: true,
    experimentalModifyObstructiveThirdPartyCode: true,
    removeSRIAttributes: true,
    setupNodeEvents: (on, config) => {
      on('task', {
        log (message) {
          // eslint-disable-next-line no-console -- the `log` task prints to the terminal
          console.log(message)

          return null
        },
      })

      return require('./cypress/plugins')(on, config)
    },
    baseUrl: 'http://localhost:3500',
  },
  component: {
    experimentalSingleTabRunMode: true,
    specPattern: 'cypress/component/**/*.cy.{js,ts}',
    supportFile: false,
    devServer: (devServerOptions) => {
      return cypressWebpackDevServer({
        ...devServerOptions,
        webpackConfig: {},
      })
    },
  },
}

// these need the experimental driver, which CYPRESS_INTERNAL_EXPERIMENTAL_DRIVER turns on for the whole run, so cypress.config-experimentalDriver.ts runs them
export const EXPERIMENTAL_DRIVER_SPECS = [
  'cypress/e2e/e2e/remote_cross_origin/**/*.cy.ts',
  'cypress/e2e/cy/experimental_driver_{actions,agents,aut_window,clock,commands,frames,isolation,isolation_dialogs,parity,sessions,tabs}.cy.ts',
]

// these check whichever driver is on, so the default config and cypress.config-experimentalDriver.ts both run them
export const BOTH_DRIVER_SPECS = [
  'cypress/e2e/cy/experimental_driver.cy.ts',
  'cypress/e2e/cy/custom_command_subjects.cy.ts',
  'cypress/e2e/cy/custom_queries.cy.ts',
  'cypress/e2e/commands/group.cy.ts',
]

export default defineConfig({
  ...baseConfig,
  e2e: {
    ...baseConfig.e2e,
    excludeSpecPattern: EXPERIMENTAL_DRIVER_SPECS,
  },
})
