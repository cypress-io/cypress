// Builds the ordered list of runs for a batch.
//
// Within every repetition the configuration order rotates by one (13, 14, 15,
// 16, PW; then 14, 15, 16, PW, 13; …) so no configuration always runs first or
// last and slow drift in the machine's speed spreads evenly. Each batch starts
// with one discarded warm-up run per configuration.
//
// Every configuration names the configurations it is compared against
// (`compareTo`), so the published comparisons are exactly the ones listed here.
import fs from 'node:fs'
import path from 'node:path'
import { COMBOS as CT_COMBOS, SIZES as CT_SIZES, projectDir as ctProjectDir } from '../ct/materialize.mjs'
import { CYPRESS_VERSIONS, E2E_TEMPLATE, PW_CT_SHELL_151, PW_SHELL_159, SHELL_157, tools } from './config.mjs'
import { e2eProjectDir } from './materialize.mjs'

// Every CT project has the same 12 specs with 5 tests each (ct/README.md).
const CT_EXPECTED = { tests: 60, specFiles: 12 }
const BASE = '16.5.0'

const EXPECTED_FILE = new URL('./expected.json', import.meta.url)

export function loadExpected () {
  return fs.existsSync(EXPECTED_FILE) ? JSON.parse(fs.readFileSync(EXPECTED_FILE, 'utf8')) : {}
}

export function e2eSpecs () {
  const root = `${E2E_TEMPLATE}/cypress/e2e`
  const out = []
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)

      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith('.cy.ts')) out.push(path.relative(E2E_TEMPLATE, p))
    }
  }

  walk(root)

  // Cypress run mode orders specs this way too.
  return out.sort()
}

function rotate (arr, r) {
  const k = r % arr.length

  return [...arr.slice(k), ...arr.slice(0, k)]
}

// `configs` are { key, compareTo?, make(rep) }; returns warm-ups, then `reps`
// rotated rounds.
function rounds (batch, configs, reps, { warmup = true } = {}) {
  const runs = []
  let seq = 0
  const push = (cfg, rep, isWarmup) => {
    const r = cfg.make(rep)

    runs.push({ ...r, batch, key: cfg.key, compareTo: cfg.compareTo || [], rep, warmup: isWarmup, id: `${batch}-${String(seq++).padStart(3, '0')}-${cfg.key}-${isWarmup ? 'warmup' : `r${rep}`}` })
  }

  if (warmup) for (const cfg of configs) push(cfg, 0, true)
  for (let rep = 1; rep <= reps; rep++) for (const cfg of rotate(configs, rep - 1)) push(cfg, rep, false)

  return runs
}

const CY = CYPRESS_VERSIONS.map(tools.cypress)
const PW = tools.playwright()
const isBase = (tool) => tool.version === BASE

// Playwright 1.65.1 UI mode, inspected over CDP: the test tree renders
// `[role="treeitem"]` rows only once the test list has loaded; "Run all — F5"
// starts a run; `.status-line` reads "Running n/N (x%)" while running and
// "N/N (100%) — N passed" when done, with Run all re-enabled.
const PW_UI = {
  uiReadyExpression: `(() => document.querySelectorAll('[role="treeitem"]').length > 0)()`,
  uiRunAllExpression: `(() => { document.querySelector('button[title^="Run all"]').click(); return Date.now() })()`,
  uiDoneExpression: `(() => {
    const s = document.querySelector('.status-line')
    const b = document.querySelector('button[title^="Run all"]')
    if (!s || !b || b.disabled) return null
    const text = s.textContent.trim()
    return /^Running/.test(text) ? null : text
  })()`,
}

export function buildPlan (batch, { reps, record } = {}) {
  const exp = loadExpected()
  const specs = e2eSpecs()
  const e2eExpected = { tests: exp.e2eTests ?? null, specFiles: specs.length }
  const smokeSpec = specs.find((s) => s.includes('/smoke/'))
  const readyText = path.basename(specs[0], '.cy.ts')

  const cyRun = (tool, { suffix = '', compareTo, run = {} } = {}) => ({
    key: `${tool.id}${suffix}`,
    compareTo: compareTo ?? (isBase(tool) ? [] : [`cy-${BASE}${suffix}`]),
    make: () => ({ scenario: 'cy-run', tool, project: e2eProjectDir(tool), browser: 'chrome', backends: 1, expected: e2eExpected, cleanPaths: ['cypress/downloads', 'cypress/screenshots', 'cypress/videos'], ...run }),
  })
  const pwRun = (workers, { suffix = '', compareTo, run = {} } = {}) => ({
    key: `${PW.id}-w${workers}${suffix}`,
    compareTo: compareTo ?? [`cy-${BASE}${suffix}`],
    make: () => ({ scenario: 'pw-run', tool: PW, project: e2eProjectDir(PW), workers, backends: workers, pwArgs: [`--workers=${workers}`], expected: e2eExpected, cleanPaths: ['test-results', 'playwright-report'], ...run }),
  })

  switch (batch) {
    case 'pilot':
      return rounds(batch, [...CY.map((t) => cyRun(t)), pwRun(1), pwRun(2)], 1, { warmup: false })

    case 'run-chrome':
      return rounds(batch, [...CY.map((t) => cyRun(t)), pwRun(1), pwRun(2)], reps ?? 5)

    // Electron is the default browser of `cypress run`, and is relaunched for
    // every spec, so this is where "time between specs" includes a relaunch.
    case 'run-electron':
      return rounds(batch, CY.map((t) => cyRun(t, { suffix: '-electron', run: { browser: 'electron' } })), reps ?? 4)

    case 'startup-run': {
      const one = { tests: exp.smokeTests ?? null, specFiles: 1 }
      const pwSmoke = smokeSpec.replace('cypress/e2e/', 'playwright/tests/').replace('.cy.ts', '.spec.ts')

      return rounds(batch, [
        ...CY.map((t) => cyRun(t, { suffix: '-one-spec', run: { spec: smokeSpec, expected: one } })),
        pwRun(1, { suffix: '-one-spec', run: { pwArgs: ['--workers=1', pwSmoke], expected: one } }),
      ], reps ?? 10)
    }

    case 'open-startup':
    case 'open-run': {
      const mode = batch === 'open-run' ? 'run' : 'startup'
      const configs = CY.map((tool) => ({
        key: `${tool.id}-open-${mode}`,
        compareTo: isBase(tool) ? [] : [`cy-${BASE}-open-${mode}`],
        make: () => ({ scenario: 'cy-open', mode, tool, project: e2eProjectDir(tool), backends: 1, specs, readyText, expected: mode === 'run' ? e2eExpected : {}, cleanPaths: ['cypress/downloads', 'cypress/screenshots', 'cypress/videos'] }),
      }))

      // 16.0 turned manageBrowserMemory on by default. In a long open-mode
      // session it forces garbage collection before tests once the renderer
      // passes 50% of its memory budget, which the hardening pass showed
      // dominating 16.5's open-mode time; this measures 16.5 without it.
      if (mode === 'run') {
        const v16 = CY.find(isBase)

        configs.push({
          key: `${v16.id}-open-run-manageBrowserMemory-false`,
          compareTo: [`cy-${BASE}-open-run`],
          make: () => ({ scenario: 'cy-open', mode, tool: v16, project: e2eProjectDir(v16), backends: 1, specs, readyText, config: 'manageBrowserMemory=false', expected: e2eExpected, cleanPaths: ['cypress/downloads', 'cypress/screenshots', 'cypress/videos'] }),
        })
      }

      configs.push({
        key: `${PW.id}-ui-${mode}`,
        compareTo: [`cy-${BASE}-open-${mode}`],
        make: () => ({ scenario: 'pw-ui', mode, tool: PW, project: e2eProjectDir(PW), backends: 1, pwArgs: ['--workers=1'], ...PW_UI, expected: mode === 'run' ? e2eExpected : {} }),
      })

      return rounds(batch, configs, reps ?? (mode === 'run' ? 5 : 10))
    }

    case 'verify':
      return rounds(batch, CY.map((tool) => ({
        key: `${tool.id}-verify`,
        compareTo: isBase(tool) ? [] : [`cy-${BASE}-verify`],
        make: () => ({ scenario: 'cy-verify', tool, project: e2eProjectDir(tool) }),
      })), reps ?? 5)

    // How much of 15 → 16's change comes from 16's typing default (10 ms per
    // keystroke → 0): each version also runs with the other's effective delay,
    // set through Cypress.Keyboard.defaults() in a variant project (see
    // VARIANTS in materialize.mjs for why config can't do it on 15).
    case 'ablation': {
      const v15 = CY.find((t) => t.version === '15.21.2')
      const v16 = CY.find((t) => t.version === BASE)

      return rounds(batch, [
        cyRun(v15, { compareTo: [`cy-${BASE}`, `cy-${BASE}-keystrokeDelay10`, 'cy-15.21.2-keystrokeDelay0'] }),
        cyRun(v15, { suffix: '-keystrokeDelay0', compareTo: [`cy-${BASE}`], run: { project: e2eProjectDir(v15, 'keystrokeDelay0') } }),
        cyRun(v16, { compareTo: [] }),
        cyRun(v16, { suffix: '-keystrokeDelay10', compareTo: [`cy-${BASE}`], run: { project: e2eProjectDir(v16, 'keystrokeDelay10') } }),
      ], reps ?? 4)
    }

    // Component testing, webpack track. webpack keeps no cache on disk by
    // default, so every run compiles from scratch; nothing to make cold.
    case 'ct-webpack': {
      const configs = []

      for (const size of CT_SIZES) {
        for (const combo of CT_COMBOS.filter((c) => c.tool === 'cypress' && c.bundler === 'webpack')) {
          configs.push({
            key: `${combo.id}-${size}`,
            compareTo: combo.version === BASE ? [] : [`cy-${BASE}-webpack-${size}`],
            make: () => ({ scenario: 'ct-run', testingType: 'component', browser: 'chrome', tool: tools.cypress(combo.version), combo: combo.id, size, project: ctProjectDir(combo.id, size), expected: CT_EXPECTED, cleanPaths: ['node_modules/.cache', 'cypress/screenshots', 'cypress/videos'] }),
          })
        }
      }

      return rounds(batch, configs, reps ?? 5)
    }

    // Component testing on Vite (Cypress) and Playwright CT. Both keep a cache
    // on disk by default: Vite's pre-bundled dependencies in node_modules/.vite,
    // Playwright CT's whole component build in playwright/.cache. "cold" runs
    // delete it first (a fresh CI checkout); "warm" runs keep the one the
    // previous run of that project left (a developer's second run). 15.21.2
    // runs on both Vite 5 and Vite 8, which separates Vite's effect from
    // Cypress's.
    case 'ct-vite': {
      const configs = []

      for (const size of CT_SIZES) {
        for (const temp of ['cold', 'warm']) {
          const base = `cy-${BASE}-vite8-${size}-${temp}`

          for (const combo of CT_COMBOS.filter((c) => c.bundler !== 'webpack')) {
            const project = ctProjectDir(combo.id, size)

            if (combo.tool === 'cypress') {
              const compareTo = combo.version === BASE ? [] : [base]

              if (combo.id === 'cy-15.21.2-vite5') compareTo.push(`cy-15.21.2-vite8-${size}-${temp}`)
              configs.push({
                key: `${combo.id}-${size}-${temp}`,
                compareTo,
                make: () => ({ scenario: 'ct-run', testingType: 'component', browser: 'chrome', tool: tools.cypress(combo.version), combo: combo.id, size, temp, project, expected: CT_EXPECTED, cleanPaths: [...(temp === 'cold' ? ['node_modules/.vite'] : []), 'cypress/screenshots', 'cypress/videos'] }),
              })
            } else {
              for (const workers of [1, 2]) {
                configs.push({
                  key: `${combo.id}-${size}-${temp}-w${workers}`,
                  compareTo: [base],
                  make: () => ({ scenario: 'pw-ct', tool: { id: combo.id, kind: 'playwright-ct', version: combo.version }, combo: combo.id, size, temp, workers, project, pwArgs: [`--workers=${workers}`], expected: CT_EXPECTED, cleanPaths: [...(temp === 'cold' ? ['playwright/.cache'] : []), 'test-results'] }),
                })
              }
            }
          }
        }
      }

      return rounds(batch, configs, reps ?? 5)
    }

    // One recorded run of the 3-test smoke spec, to prove the record key,
    // project id, upload path and Test Replay setting before the real batches.
    case 'record-check': {
      if (!record?.projectId) throw new Error('recording batches need --project-id')
      const v16 = CY.find((t) => t.version === BASE)

      return rounds(batch, [
        cyRun(v16, { suffix: '-record-check', compareTo: [], run: { spec: smokeSpec, expected: { tests: exp.smokeTests ?? null, specFiles: 1 }, record: true, projectId: record.projectId } }),
      ], 1, { warmup: false })
    }

    // Each Cypress version records alongside a plain run of itself in the same
    // rotation, so recording overhead is measured against a same-time baseline.
    // The record key is never part of a run descriptor; scenarios.mjs reads it
    // from the environment when the run starts. Playwright's local trace and
    // video are measured against Playwright's own baseline only: they upload
    // nothing, so they are not compared with Cypress Cloud recording.
    case 'record-replay':
    case 'record-video': {
      if (!record?.projectId) throw new Error('recording batches need --project-id')
      const mode = batch === 'record-video' ? 'video' : 'replay'

      return rounds(batch, [
        ...CY.map((t) => cyRun(t, {
          suffix: `-record-${mode}`,
          compareTo: [`${t.id}-baseline`, ...(isBase(t) ? [] : [`cy-${BASE}-record-${mode}`])],
          run: { record: true, projectId: record.projectId, config: mode === 'video' ? 'video=true' : undefined },
        })),
        ...CY.map((t) => cyRun(t, { suffix: '-baseline' })),
        pwRun(1, { suffix: mode === 'video' ? '-video' : '-trace', compareTo: [`${PW.id}-w1-baseline`], run: { env: mode === 'video' ? { PW_VIDEO: 'on' } : { PW_TRACE: 'on' } } }),
        pwRun(1, { suffix: '-baseline', compareTo: [] }),
      ], reps ?? 3)
    }

    // Cypress 16.5.0 against Playwright as installed by default. Out of the
    // box, Playwright's headless runs launch its bundled Chrome Headless Shell
    // (159 for 1.65.1, 151 for Playwright CT 1.62.1), not Chrome for Testing.
    // Each batch interleaves fresh 16.5.0 runs with three Playwright variants:
    // Chrome for Testing 157 as in the main batches, the bundled shell, and
    // Chrome Headless Shell 157 to separate the binary from the version.
    case 'shell-run-chrome':
    case 'shell-startup-run': {
      const startup = batch === 'shell-startup-run'
      const one = { tests: exp.smokeTests ?? null, specFiles: 1 }
      const pwSmoke = smokeSpec.replace('cypress/e2e/', 'playwright/tests/').replace('.cy.ts', '.spec.ts')
      const s = startup ? '-one-spec' : ''
      const extra = startup ? { pwArgs: ['--workers=1', pwSmoke], expected: one } : {}
      const v16 = CY.find(isBase)
      const cyKey = `cy-${BASE}${s}`
      const configs = [cyRun(v16, { suffix: s, run: startup ? { spec: smokeSpec, expected: one } : {} })]

      for (const workers of startup ? [1] : [1, 2]) {
        const cft = `${PW.id}-w${workers}${s}`

        configs.push(
          pwRun(workers, { suffix: s, compareTo: [cyKey], run: extra }),
          pwRun(workers, { suffix: `${s}-shell159-bundled`, compareTo: [cyKey, cft], run: { ...extra, pwBrowser: 'bundled', browserPath: PW_SHELL_159 } }),
          pwRun(workers, { suffix: `${s}-shell157`, compareTo: [cft, `${PW.id}-w${workers}${s}-shell159-bundled`], run: { ...extra, browserPath: SHELL_157 } }),
        )
      }

      return rounds(batch, configs, reps ?? (startup ? 10 : 5))
    }

    case 'shell-open-run': {
      const v16 = CY.find(isBase)
      const cyKey = `cy-${BASE}-open-run`
      const ui = (suffix, run) => ({
        key: `${PW.id}-ui-run${suffix}`,
        compareTo: suffix ? [cyKey, `${PW.id}-ui-run`] : [cyKey],
        make: () => ({ scenario: 'pw-ui', mode: 'run', tool: PW, project: e2eProjectDir(PW), backends: 1, pwArgs: ['--workers=1'], ...PW_UI, expected: e2eExpected, ...run }),
      })

      return rounds(batch, [
        { key: cyKey, compareTo: [], make: () => ({ scenario: 'cy-open', mode: 'run', tool: v16, project: e2eProjectDir(v16), backends: 1, specs, readyText, expected: e2eExpected, cleanPaths: ['cypress/downloads', 'cypress/screenshots', 'cypress/videos'] }) },
        ui('', {}),
        ui('-shell159-bundled', { pwBrowser: 'bundled', browserPath: PW_SHELL_159 }),
      ], reps ?? 5)
    }

    case 'shell-ct': {
      const configs = []
      const v16 = CT_COMBOS.find((c) => c.tool === 'cypress' && c.version === BASE && c.bundler !== 'webpack')
      const pw = CT_COMBOS.find((c) => c.tool !== 'cypress')

      for (const size of CT_SIZES) {
        for (const temp of ['cold', 'warm']) {
          const base = `${v16.id}-${size}-${temp}`

          configs.push({
            key: base,
            compareTo: [],
            make: () => ({ scenario: 'ct-run', testingType: 'component', browser: 'chrome', tool: tools.cypress(v16.version), combo: v16.id, size, temp, project: ctProjectDir(v16.id, size), expected: CT_EXPECTED, cleanPaths: [...(temp === 'cold' ? ['node_modules/.vite'] : []), 'cypress/screenshots', 'cypress/videos'] }),
          })
          for (const workers of [1, 2]) {
            configs.push({
              key: `${pw.id}-${size}-${temp}-w${workers}-shell151-bundled`,
              compareTo: [base],
              make: () => ({ scenario: 'pw-ct', tool: { id: pw.id, kind: 'playwright-ct', version: pw.version }, combo: pw.id, size, temp, workers, project: ctProjectDir(pw.id, size), pwArgs: [`--workers=${workers}`], pwBrowser: 'bundled', browserPath: PW_CT_SHELL_151, expected: CT_EXPECTED, cleanPaths: [...(temp === 'cold' ? ['playwright/.cache'] : []), 'test-results'] }),
            })
          }
        }
      }

      return rounds(batch, configs, reps ?? 5)
    }

    // Can Cypress itself run on Chrome Headless Shell? One full-suite run each
    // on the shell and on Chrome for Testing, both recording video, with
    // artifacts kept in per-variant folders so harness/gate-dev-cy-shell-smoke.mjs
    // can compare them. Never published (dev- prefix).
    case 'dev-cy-shell-smoke': {
      const v16 = CY.find(isBase)
      const smoke = (variant, run) => {
        const dir = `cypress/smoke-${variant}`

        return cyRun(v16, {
          suffix: `-${variant}-video`,
          compareTo: [],
          run: { config: `video=true,videosFolder=${dir}/videos,screenshotsFolder=${dir}/screenshots`, cleanPaths: ['cypress/downloads', dir], ...run },
        })
      }

      return rounds(batch, [smoke('cft157', {}), smoke('shell157', { browserPath: SHELL_157 })], 1, { warmup: false })
    }

    // Cypress 16.5.0 on Chrome Headless Shell 157 against itself on Chrome for
    // Testing 157 and against Playwright out of the box, interleaved in one
    // batch. Only runs once the smoke gate has passed.
    case 'cy-shell-run-chrome':
    case 'cy-shell-startup-run': {
      if (!fs.existsSync(new URL('../results/dev-cy-shell-smoke/GATE-PASS', import.meta.url))) {
        throw new Error('dev-cy-shell-smoke has not passed its gate (results/dev-cy-shell-smoke/GATE-PASS)')
      }

      const startup = batch === 'cy-shell-startup-run'
      const one = { tests: exp.smokeTests ?? null, specFiles: 1 }
      const pwSmoke = smokeSpec.replace('cypress/e2e/', 'playwright/tests/').replace('.cy.ts', '.spec.ts')
      const s = startup ? '-one-spec' : ''
      const cyExtra = startup ? { spec: smokeSpec, expected: one } : {}
      const pwExtra = startup ? { pwArgs: ['--workers=1', pwSmoke], expected: one } : {}
      const v16 = CY.find(isBase)
      const cyKey = `cy-${BASE}${s}`
      const workerCounts = startup ? [1] : [1, 2]
      const pwShellKeys = workerCounts.map((w) => `${PW.id}-w${w}${s}-shell159-bundled`)

      return rounds(batch, [
        cyRun(v16, { suffix: s, compareTo: [], run: cyExtra }),
        cyRun(v16, { suffix: `${s}-shell157`, compareTo: [cyKey, ...pwShellKeys], run: { ...cyExtra, browserPath: SHELL_157 } }),
        ...workerCounts.map((w) => pwRun(w, { suffix: `${s}-shell159-bundled`, compareTo: [cyKey], run: { ...pwExtra, pwBrowser: 'bundled', browserPath: PW_SHELL_159 } })),
      ], reps ?? (startup ? 10 : 5))
    }

    default:
      throw new Error(`unknown batch ${batch}`)
  }
}
