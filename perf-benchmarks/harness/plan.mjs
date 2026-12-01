// Builds the ordered list of runs for a batch.
//
// Within every repetition the tool order rotates by one (13, 14, 15, 16, PW;
// then 14, 15, 16, PW, 13; …) so no tool always runs first or last and slow
// drift in the machine's speed spreads evenly across tools. Each batch starts
// with one discarded warm-up run per tool configuration.
import fs from 'node:fs'
import path from 'node:path'
import { CYPRESS_VERSIONS, E2E_TEMPLATE, tools } from './config.mjs'
import { e2eProjectDir } from './materialize.mjs'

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

// `configs` are tool configurations ({ key, make(rep) }); returns warm-ups then
// `reps` rotated rounds.
function rounds (batch, configs, reps, { warmup = true } = {}) {
  const runs = []
  let seq = 0
  const push = (cfg, rep, isWarmup) => {
    const r = cfg.make(rep)

    runs.push({ ...r, batch, key: cfg.key, rep, warmup: isWarmup, id: `${batch}-${String(seq++).padStart(3, '0')}-${cfg.key}-${isWarmup ? 'warmup' : `r${rep}`}` })
  }

  if (warmup) for (const cfg of configs) push(cfg, 0, true)
  for (let rep = 1; rep <= reps; rep++) for (const cfg of rotate(configs, rep - 1)) push(cfg, rep, false)

  return runs
}

const CY = CYPRESS_VERSIONS.map(tools.cypress)
const PW = tools.playwright()

// Playwright 1.65.1 UI mode, inspected over CDP during the pilot: the test
// tree renders `[role="treeitem"]` rows only once the test list has loaded;
// "Run all — F5" starts a run; `.status-line` reads "Running n/N (x%)" while
// running and "N/N (100%) — N passed" when done, with Run all re-enabled.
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

  const cyRun = (tool, extra = {}) => ({
    key: `${tool.id}${extra.keySuffix || ''}`,
    make: () => ({ scenario: 'cy-run', tool, project: e2eProjectDir(tool), browser: 'chrome', backends: 1, expected: e2eExpected, cleanPaths: ['cypress/downloads', 'cypress/screenshots', 'cypress/videos'], ...extra.run }),
  })
  const pwRun = (workers, extra = {}) => ({
    key: `${PW.id}-w${workers}${extra.keySuffix || ''}`,
    make: () => ({ scenario: 'pw-run', tool: PW, project: e2eProjectDir(PW), workers, backends: workers, pwArgs: [`--workers=${workers}`], expected: e2eExpected, cleanPaths: ['test-results', 'playwright-report'], ...extra.run }),
  })

  switch (batch) {
    case 'pilot':
      return rounds(batch, [...CY.map((t) => cyRun(t)), pwRun(1), pwRun(2)], 1, { warmup: false })

    case 'run-chrome':
      return rounds(batch, [...CY.map((t) => cyRun(t)), pwRun(1), pwRun(2)], reps ?? 5)

    case 'run-electron':
      return rounds(batch, CY.map((t) => cyRun(t, { keySuffix: '-electron', run: { browser: 'electron' } })), reps ?? 3)

    case 'startup-run': {
      const one = { tests: exp.smokeTests ?? null, specFiles: 1 }

      return rounds(batch, [
        ...CY.map((t) => cyRun(t, { keySuffix: '-one-spec', run: { spec: smokeSpec, expected: one } })),
        pwRun(1, { keySuffix: '-one-spec', run: { pwArgs: ['--workers=1', smokeSpec.replace('cypress/e2e/', 'playwright/tests/').replace('.cy.ts', '.spec.ts')], expected: one } }),
      ], reps ?? 10)
    }

    case 'open-startup':
    case 'open-run': {
      const mode = batch === 'open-run' ? 'run' : 'startup'
      const configs = CY.map((tool) => ({
        key: `${tool.id}-open-${mode}`,
        make: () => ({ scenario: 'cy-open', mode, tool, project: e2eProjectDir(tool), backends: 1, specs, readyText, expected: mode === 'run' ? e2eExpected : {}, cleanPaths: ['cypress/downloads', 'cypress/screenshots', 'cypress/videos'] }),
      }))

      configs.push({
        key: `${PW.id}-ui-${mode}`,
        make: () => ({ scenario: 'pw-ui', mode, tool: PW, project: e2eProjectDir(PW), backends: 1, pwArgs: ['--workers=1'], ...PW_UI, expected: mode === 'run' ? e2eExpected : {} }),
      })

      return rounds(batch, configs, reps ?? (mode === 'run' ? 3 : 10))
    }

    case 'verify':
      return rounds(batch, CY.map((tool) => ({
        key: `${tool.id}-verify`,
        make: () => ({ scenario: 'cy-verify', tool, project: e2eProjectDir(tool) }),
      })), reps ?? 5)

    case 'ablation': {
      const v15 = CY.find((t) => t.version === '15.21.2')
      const v16 = CY.find((t) => t.version === '16.5.0')

      return rounds(batch, [
        cyRun(v15),
        cyRun(v15, { keySuffix: '-keystrokeDelay0', run: { config: 'keystrokeDelay=0' } }),
        cyRun(v16),
        cyRun(v16, { keySuffix: '-keystrokeDelay10', run: { config: 'keystrokeDelay=10' } }),
      ], reps ?? 3)
    }

    // Each Cypress version records alongside a plain run of itself in the same
    // rotation, so recording overhead is measured against a same-time baseline.
    // The record key is never part of a run descriptor; scenarios.mjs reads it
    // from the environment when the run starts.
    case 'record-replay':
    case 'record-video': {
      if (!record?.projectId) throw new Error('recording batches need --project-id')
      const video = batch === 'record-video'

      return rounds(batch, [
        ...CY.map((t) => cyRun(t, { keySuffix: video ? '-record-video' : '-record-replay', run: { record: true, projectId: record.projectId, config: video ? 'video=true' : undefined } })),
        ...CY.map((t) => cyRun(t, { keySuffix: '-baseline' })),
        pwRun(1, { keySuffix: video ? '-video' : '-trace', run: { env: video ? { PW_VIDEO: 'on' } : { PW_TRACE: 'on' } } }),
        pwRun(1, { keySuffix: '-baseline' }),
      ], reps ?? 3)
    }

    default:
      throw new Error(`unknown batch ${batch}`)
  }
}
