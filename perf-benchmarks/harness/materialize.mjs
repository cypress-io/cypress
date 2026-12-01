// Creates one standalone E2E project per tool from the shared template: the
// same app tests, fixtures and config, with exactly one test tool installed in
// its own node_modules, the way a real project would have it.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { CYPRESS_VERSIONS, E2E_TEMPLATE, PLAYWRIGHT_VERSION, PROJECTS, tools } from './config.mjs'
import { sha256Dir } from './lib/sys.mjs'

const EXCLUDES = ['node_modules', 'cypress/downloads', 'cypress/screenshots', 'cypress/videos', 'test-results', 'playwright-report', 'blob-report', '.cache']

// Ablation variants: a copy of a Cypress project whose support file sets the
// keyboard's per-keystroke delay. In 13.17–15.21 the driver resolves the delay
// as `config('keystrokeDelay') || Keyboard.getConfig().keystrokeDelay` (keyboard
// default 10), so `keystrokeDelay: 0` in config falls back to 10 ms; only
// Cypress.Keyboard.defaults() can make it 0. 16.5 resolves it with `??` and a
// null keyboard default (so 0). Cypress.Keyboard.defaults() works in both.
export const VARIANTS = {
  'cy-15.21.2': [{ id: 'keystrokeDelay0', support: 'Cypress.Keyboard.defaults({ keystrokeDelay: 0 })' }],
  'cy-16.5.0': [{ id: 'keystrokeDelay10', support: 'Cypress.Keyboard.defaults({ keystrokeDelay: 10 })' }],
}

export function e2eProjectDir (tool, variant) {
  return `${PROJECTS}/e2e/${tool.id}${variant ? `-${variant}` : ''}`
}

export function materializeE2E (tool, { log = console.log, variant } = {}) {
  const dir = e2eProjectDir(tool, variant?.id)

  // Everything but node_modules is replaced, so no stale file survives a
  // re-materialize; the install itself is redone by `npm install` below.
  fs.mkdirSync(dir, { recursive: true })
  for (const entry of fs.readdirSync(dir)) {
    if (entry !== 'node_modules') fs.rmSync(`${dir}/${entry}`, { recursive: true, force: true })
  }
  fs.cpSync(E2E_TEMPLATE, dir, {
    recursive: true,
    filter: (src) => {
      const rel = path.relative(E2E_TEMPLATE, src)

      return !rel.split(path.sep).includes('node_modules') && !EXCLUDES.some((e) => rel === e || rel.startsWith(`${e}/`))
    },
  })

  const pkg = JSON.parse(fs.readFileSync(`${dir}/package.json`, 'utf8'))

  pkg.name = `fernhill-e2e-${tool.id}`
  pkg.devDependencies = { ...pkg.devDependencies }
  delete pkg.devDependencies.cypress
  delete pkg.devDependencies['@playwright/test']

  if (tool.kind === 'cypress') {
    pkg.devDependencies.cypress = tool.version
    for (const p of ['playwright', 'playwright.config.ts']) fs.rmSync(`${dir}/${p}`, { recursive: true, force: true })
  } else {
    pkg.devDependencies['@playwright/test'] = tool.version
    for (const p of ['cypress/e2e', 'cypress/support', 'cypress/bench', 'cypress.config.ts']) fs.rmSync(`${dir}/${p}`, { recursive: true, force: true })
  }

  if (variant) {
    fs.writeFileSync(`${dir}/cypress/support/bench-ablation.ts`, `// Benchmark ablation variant "${variant.id}": the only difference from the normal project.\n${variant.support}\n\nexport {}\n`)
    fs.appendFileSync(`${dir}/cypress/support/e2e.ts`, `\nimport './bench-ablation'\n`)
  }

  fs.writeFileSync(`${dir}/package.json`, `${JSON.stringify(pkg, null, 2)}\n`)
  fs.rmSync(`${dir}/package-lock.json`, { force: true })
  log(`installing ${tool.id} into ${dir}`)
  execFileSync('npm', ['install', '--no-audit', '--no-fund'], {
    cwd: dir,
    stdio: 'inherit',
    env: { ...process.env, PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1', CI: 'true' },
  })

  const installed = JSON.parse(execFileSync('npm', ['ls', '--depth=0', '--json'], { cwd: dir, encoding: 'utf8' })).dependencies
  const manifest = {
    tool,
    variant: variant ?? null,
    templateHash: sha256Dir(`${E2E_TEMPLATE}/cypress`),
    installed: Object.fromEntries(Object.entries(installed).map(([k, v]) => [k, v.version])),
  }

  fs.writeFileSync(`${dir}/.bench-materialized.json`, `${JSON.stringify(manifest, null, 2)}\n`)

  return { dir, manifest }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const only = process.argv.slice(2)
  const all = [...CYPRESS_VERSIONS.map(tools.cypress), tools.playwright(PLAYWRIGHT_VERSION)]

  for (const tool of all.filter((t) => !only.length || only.includes(t.id))) {
    materializeE2E(tool)
    for (const variant of VARIANTS[tool.id] || []) materializeE2E(tool, { variant })
  }
}
