import { registerBenchEvents } from './cypress/bench/events'
import { DEFAULT_BASE_URL, clearDir, csvRecords, latestEmail, listDir, readCsvFile, resetDb, seedDb } from './shared/node-helpers'
import type { SeedCounts } from './shared/node-helpers'

// A plain object export: the same file is loaded by Cypress 13.17 through 16.5,
// so it must not import from 'cypress'. Everything not set here is a default,
// and defaults are part of what the benchmark measures.
export default {
  e2e: {
    baseUrl: DEFAULT_BASE_URL,
    specPattern: 'cypress/e2e/**/*.cy.ts',
    setupNodeEvents (on: Cypress.PluginEvents, config: Cypress.PluginConfigOptions) {
      registerBenchEvents(on as (event: string, handler: (...args: any[]) => any) => void)

      const baseUrl = config.baseUrl ?? DEFAULT_BASE_URL

      // Every task resolves to a value or null, never undefined.
      on('task', {
        'db:reset': () => resetDb(baseUrl),
        'db:seed': (counts: SeedCounts) => seedDb(baseUrl, counts ?? {}),
        'outbox:latest': ({ to }: { to: string }) => latestEmail(baseUrl, to),
        'csv:parse': (input: { path?: string, text?: string }) => {
          if (typeof input?.text === 'string') return csvRecords(input.text)
          if (typeof input?.path === 'string') return readCsvFile(input.path, config.projectRoot)

          throw new Error('csv:parse needs { path } or { text }')
        },
        'downloads:clear': () => clearDir(config.downloadsFolder),
        'downloads:list': () => listDir(config.downloadsFolder),
      })

      return config
    },
  },
}
