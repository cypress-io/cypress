// Creates one standalone E2E project per tool from the shared template: the
// same app tests, fixtures and config, with exactly one test tool installed in
// its own node_modules, the way a real project would have it.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { CYPRESS_VERSIONS, E2E_TEMPLATE, PLAYWRIGHT_VERSION, PROJECTS, tools } from './config.mjs'
import { sha256Dir } from './lib/sys.mjs'

const EXCLUDES = ['node_modules', 'cypress/downloads', 'cypress/screenshots', 'cypress/videos', 'test-results', 'playwright-report', 'blob-report', '.cache']

export function e2eProjectDir (tool) {
  return `${PROJECTS}/e2e/${tool.id}`
}

export function materializeE2E (tool, { log = console.log } = {}) {
  const dir = e2eProjectDir(tool)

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
    templateHash: sha256Dir(`${E2E_TEMPLATE}/cypress`),
    installed: Object.fromEntries(Object.entries(installed).map(([k, v]) => [k, v.version])),
  }

  fs.writeFileSync(`${dir}/.bench-materialized.json`, `${JSON.stringify(manifest, null, 2)}\n`)

  return { dir, manifest }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const only = process.argv.slice(2)
  const all = [...CYPRESS_VERSIONS.map(tools.cypress), tools.playwright(PLAYWRIGHT_VERSION)]

  for (const tool of all.filter((t) => !only.length || only.includes(t.id))) materializeE2E(tool)
}
