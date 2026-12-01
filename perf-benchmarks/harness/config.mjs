// Fixed paths and versions for every benchmark run. Nothing here changes per run.
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const BENCH_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const WORK = '/home/user/bench-work'

export const CHROME_VERSION = '157.0.8103.78'
export const CHROME = `${WORK}/chrome/cft-${CHROME_VERSION}/chrome`

export const CYPRESS_VERSIONS = ['13.17.0', '14.5.4', '15.21.2', '16.5.0']
export const PLAYWRIGHT_VERSION = '1.65.1'
export const PLAYWRIGHT_CT_VERSION = '1.62.1'
export const TYPESCRIPT_VERSION = '5.6.3'
export const TYPES_NODE_VERSION = '22.19.1'

export const APP_DIR = `${BENCH_ROOT}/app`
export const APP_SERVER = `${APP_DIR}/server/index.mjs`
// BENCH_APP_DIST may point dev-only harness checks at another build; the
// runner refuses it for publishable batches.
export const APP_DIST = process.env.BENCH_APP_DIST || `${APP_DIR}/dist`
export const APP_PORT = 4400

export const E2E_TEMPLATE = `${BENCH_ROOT}/e2e`
export const PROJECTS = `${WORK}/projects`
export const RUNS = `${WORK}/runs`
export const RESULTS = `${BENCH_ROOT}/results`

// Persistent display for `cypress open` and Playwright UI mode. `cypress run`
// gets no DISPLAY and starts its own Xvfb, as it does in CI.
export const OPEN_MODE_DISPLAY = ':99'

export const tools = {
  cypress: (v) => ({ id: `cy-${v}`, kind: 'cypress', version: v }),
  playwright: () => ({ id: `pw-${PLAYWRIGHT_VERSION}`, kind: 'playwright', version: PLAYWRIGHT_VERSION }),
}
