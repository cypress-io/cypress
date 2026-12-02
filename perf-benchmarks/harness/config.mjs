// Fixed paths and versions for every benchmark run. Nothing here changes per run.
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const BENCH_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const WORK = '/home/user/bench-work'

export const CHROME_VERSION = '157.0.8103.78'
export const CHROME = `${WORK}/chrome/cft-${CHROME_VERSION}/chrome`

// Chrome Headless Shell builds, for comparing against Playwright as installed
// by default: 1.65.1 and Playwright CT 1.62.1 each launch their own bundled
// shell for headless runs. SHELL_157 matches CHROME_VERSION, to separate the
// binary from the version.
export const PW_SHELL_159 = `${WORK}/pw-browsers/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell`
export const PW_CT_SHELL_151 = `${WORK}/pw-browsers/chromium_headless_shell-1234/chrome-headless-shell-linux64/chrome-headless-shell`
export const SHELL_157 = `${WORK}/chrome/shell-${CHROME_VERSION}/chrome-headless-shell-linux64/chrome-headless-shell`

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
