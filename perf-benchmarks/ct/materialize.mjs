#!/usr/bin/env node
// Builds ready-to-run component-testing projects under
// /home/user/bench-work/projects/ct/<combo>/<size>.
//
// A combo is one tool + version + bundler (+ JIT variant). Each combo's
// dependencies are installed once into _installs/<install>/ from an exact,
// pinned package.json (and the lockfile saved in ct/locks/, when there is one),
// then hard-linked (cp -al) into every size directory, so each size is an
// ordinary standalone project with its own node_modules.
//
//   node ct/materialize.mjs --list
//   node ct/materialize.mjs --combo cy-13.17.0-webpack --size S
//   node ct/materialize.mjs --combo cy-13.17.0-webpack-jit --size L
//   node ct/materialize.mjs --all --sizes S,M,L
//   node ct/materialize.mjs --install-only --all
//
// Prints one JSON line per project: { combo, size, dir, ... }.
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { generate } from './generator/generate.mjs'

const CT_DIR = path.dirname(fileURLToPath(import.meta.url))
const BENCH_ROOT = path.resolve(CT_DIR, '..')
const TEMPLATES = path.join(CT_DIR, 'templates')
const LOCKS = path.join(CT_DIR, 'locks')
export const PROJECTS_ROOT = '/home/user/bench-work/projects/ct'
const INSTALLS = path.join(PROJECTS_ROOT, '_installs')

// Files copied verbatim from the E2E template. materialize refuses to run if
// the copies in ct/templates have drifted from the originals.
const FIXED_COPIES = [
  ['e2e/cypress/bench/events.ts', 'cypress/cypress/bench/events.ts'],
  ['e2e/cypress/support/bench-open-mode.ts', 'cypress/cypress/support/bench-open-mode.ts'],
  ['e2e/playwright/bench-reporter.ts', 'playwright/playwright/bench-reporter.ts'],
]

export const SIZES = ['S', 'M', 'L']

const APP_DEPS = {
  clsx: '2.1.1',
  'date-fns': '4.4.0',
  react: '18.3.1',
  'react-dom': '18.3.1',
}

const TS_DEPS = {
  '@types/node': '22.19.1',
  '@types/react': '18.3.32',
  '@types/react-dom': '18.3.7',
  typescript: '5.6.3',
}

const BUNDLER_DEPS = {
  webpack: {
    '@babel/core': '7.29.16',
    '@babel/preset-env': '7.29.14',
    '@babel/preset-react': '7.29.7',
    '@babel/preset-typescript': '7.29.16',
    'babel-loader': '10.1.1',
    'css-loader': '7.1.5',
    'style-loader': '4.0.0',
    webpack: '5.113.0',
    'webpack-dev-server': '5.2.7',
  },
  vite5: {
    '@vitejs/plugin-react': '4.7.0',
    vite: '5.4.21',
  },
  vite8: {
    '@vitejs/plugin-react': '6.3.0',
    vite: '8.4.0',
  },
}

const PLAYWRIGHT_CT_VERSION = '1.62.1'

const PLAYWRIGHT_CT_DEPS = {
  '@playwright/experimental-ct-react': PLAYWRIGHT_CT_VERSION,
  '@playwright/test': PLAYWRIGHT_CT_VERSION,
  '@vitejs/plugin-react': '6.3.0',
  vite: '8.4.0',
}

function cypressCombo (version, bundler, { jit = false } = {}) {
  const install = `cy-${version}-${bundler}`

  return {
    id: jit ? `${install}-jit` : install,
    tool: 'cypress',
    version,
    bundler,
    jit,
    install,
    devDependencies: { cypress: version, ...BUNDLER_DEPS[bundler], ...TS_DEPS },
  }
}

export const COMBOS = [
  cypressCombo('13.17.0', 'webpack'),
  cypressCombo('13.17.0', 'webpack', { jit: true }),
  cypressCombo('14.5.4', 'webpack'),
  cypressCombo('15.21.2', 'webpack'),
  cypressCombo('16.5.0', 'webpack'),
  cypressCombo('13.17.0', 'vite5'),
  cypressCombo('14.5.4', 'vite5'),
  cypressCombo('15.21.2', 'vite5'),
  cypressCombo('15.21.2', 'vite8'),
  cypressCombo('16.5.0', 'vite8'),
  {
    id: `pw-ct-${PLAYWRIGHT_CT_VERSION}`,
    tool: 'playwright-ct',
    version: PLAYWRIGHT_CT_VERSION,
    bundler: 'vite8',
    jit: false,
    install: `pw-ct-${PLAYWRIGHT_CT_VERSION}`,
    devDependencies: { ...PLAYWRIGHT_CT_DEPS, ...TS_DEPS },
  },
]

export function findCombo (id) {
  const combo = COMBOS.find((c) => c.id === id)

  if (!combo) throw new Error(`unknown combo "${id}"; known: ${COMBOS.map((c) => c.id).join(', ')}`)

  return combo
}

export function projectDir (comboId, size) {
  return path.join(PROJECTS_ROOT, comboId, size)
}

function sortObject (obj) {
  return Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)))
}

function packageJson (combo) {
  return {
    name: `ct-bench-${combo.install}`,
    version: '1.0.0',
    private: true,
    description: `Component-testing benchmark project (${combo.tool} ${combo.version}, ${combo.bundler})`,
    dependencies: sortObject(APP_DEPS),
    devDependencies: sortObject(combo.devDependencies),
  }
}

function hash (text) {
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 16)
}

function log (msg) {
  process.stderr.write(`[materialize] ${msg}\n`)
}

const installEnv = () => ({
  ...process.env,
  CYPRESS_INSTALL_BINARY: '0',
  PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
  npm_config_audit: 'false',
  npm_config_fund: 'false',
  npm_config_update_notifier: 'false',
})

// Installs a combo's dependencies once. With a saved lockfile the install is
// `npm ci`, so every machine gets the same transitive tree; without one it is
// `npm install`, and the resulting lockfile is saved to ct/locks/.
export function ensureInstall (combo) {
  const dir = path.join(INSTALLS, combo.install)
  const pkgText = `${JSON.stringify(packageJson(combo), null, 2)}\n`
  const lockFile = path.join(LOCKS, `${combo.install}.package-lock.json`)
  const lockText = fs.existsSync(lockFile) ? fs.readFileSync(lockFile, 'utf8') : ''
  const marker = path.join(dir, 'node_modules', '.bench-install.json')
  const want = hash(pkgText + lockText)

  if (fs.existsSync(marker) && JSON.parse(fs.readFileSync(marker, 'utf8')).hash === want) {
    return dir
  }

  log(`installing ${combo.install} in ${dir}`)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), pkgText)

  if (lockText) {
    fs.writeFileSync(path.join(dir, 'package-lock.json'), lockText)
    execFileSync('npm', ['ci'], { cwd: dir, env: installEnv(), stdio: ['ignore', 'inherit', 'inherit'] })
  } else {
    execFileSync('npm', ['install'], { cwd: dir, env: installEnv(), stdio: ['ignore', 'inherit', 'inherit'] })
    fs.mkdirSync(LOCKS, { recursive: true })
    fs.copyFileSync(path.join(dir, 'package-lock.json'), lockFile)
  }

  const lockNow = fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8')

  fs.writeFileSync(marker, JSON.stringify({ hash: hash(pkgText + lockNow), at: new Date().toISOString() }))

  return dir
}

function copyFile (from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.copyFileSync(from, to)
}

function copyTree (fromDir, toDir) {
  for (const entry of fs.readdirSync(fromDir, { withFileTypes: true })) {
    const from = path.join(fromDir, entry.name)
    const to = path.join(toDir, entry.name)

    if (entry.isDirectory()) copyTree(from, to)
    else copyFile(from, to)
  }
}

function checkFixedCopies () {
  for (const [orig, copy] of FIXED_COPIES) {
    const a = fs.readFileSync(path.join(BENCH_ROOT, orig))
    const b = fs.readFileSync(path.join(TEMPLATES, copy))

    if (!a.equals(b)) {
      throw new Error(`ct/templates/${copy} differs from ${orig}; copy it again verbatim`)
    }
  }
}

function cypressConfig (combo) {
  const jit = combo.jit ? '    experimentalJustInTimeCompile: true,\n' : ''
  const bundler = combo.bundler === 'webpack' ? 'webpack' : 'vite'

  return `import { registerBenchEvents } from './cypress/bench/events'

export default {
  component: {
    devServer: {
      framework: 'react',
      bundler: '${bundler}',
    },
${jit}    setupNodeEvents (on: Parameters<typeof registerBenchEvents>[0]) {
      registerBenchEvents(on)
    },
  },
}
`
}

function writeProjectFiles (combo, dir) {
  if (combo.tool === 'cypress') {
    copyTree(path.join(TEMPLATES, 'cypress'), dir)
    fs.writeFileSync(path.join(dir, 'cypress.config.ts'), cypressConfig(combo))

    const major = Number(combo.version.split('.')[0])
    const support = major >= 14 ? 'component.react.tsx' : 'component.react18.tsx'

    copyFile(path.join(TEMPLATES, 'cypress-support', support), path.join(dir, 'cypress/support/component.tsx'))
    copyTree(path.join(TEMPLATES, combo.bundler === 'webpack' ? 'webpack' : 'vite'), dir)
  } else {
    copyTree(path.join(TEMPLATES, 'playwright'), dir)
  }
}

// Removes everything in `dir` except node_modules, which is kept only when it
// came from the same install.
function resetProjectDir (dir, installHash) {
  const marker = path.join(dir, '.bench-project.json')
  let keepModules = false

  if (fs.existsSync(marker)) {
    try {
      keepModules = JSON.parse(fs.readFileSync(marker, 'utf8')).installHash === installHash
    } catch {}
  }

  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })

    return false
  }

  for (const entry of fs.readdirSync(dir)) {
    if (entry === 'node_modules' && keepModules) continue
    fs.rmSync(path.join(dir, entry), { recursive: true, force: true })
  }

  return keepModules && fs.existsSync(path.join(dir, 'node_modules'))
}

export function materialize (comboId, size, { force = false } = {}) {
  if (!SIZES.includes(size)) throw new Error(`size must be one of ${SIZES.join(', ')}`)

  const combo = findCombo(comboId)

  checkFixedCopies()

  const installDir = ensureInstall(combo)
  const installHash = JSON.parse(fs.readFileSync(path.join(installDir, 'node_modules/.bench-install.json'), 'utf8')).hash
  const dir = projectDir(combo.id, size)

  if (force) fs.rmSync(dir, { recursive: true, force: true })

  const keptModules = resetProjectDir(dir, installHash)

  if (!keptModules) {
    fs.rmSync(path.join(dir, 'node_modules'), { recursive: true, force: true })
    execFileSync('cp', ['-al', path.join(installDir, 'node_modules'), path.join(dir, 'node_modules')])
  }

  // Caches written by earlier runs in this project are not part of a fresh
  // project; the harness also deletes them before cold runs.
  for (const cache of ['node_modules/.vite', 'node_modules/.cache', 'playwright/.cache']) {
    fs.rmSync(path.join(dir, cache), { recursive: true, force: true })
  }

  copyFile(path.join(installDir, 'package.json'), path.join(dir, 'package.json'))
  copyFile(path.join(installDir, 'package-lock.json'), path.join(dir, 'package-lock.json'))
  writeProjectFiles(combo, dir)

  const manifest = generate({ size, out: dir })
  const info = {
    combo: combo.id,
    tool: combo.tool,
    version: combo.version,
    bundler: combo.bundler,
    jit: combo.jit,
    size,
    dir,
    installHash,
    components: manifest.components,
    loc: manifest.loc,
  }

  fs.writeFileSync(path.join(dir, '.bench-project.json'), `${JSON.stringify(info, null, 2)}\n`)

  return info
}

function parseArgs (argv) {
  const args = { sizes: ['S'] }

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]

    if (a === '--list') args.list = true
    else if (a === '--all') args.all = true
    else if (a === '--force') args.force = true
    else if (a === '--install-only') args.installOnly = true
    else if (a === '--combo') args.combos = (args.combos || []).concat(argv[++i].split(','))
    else if (a === '--size') args.sizes = argv[++i].split(',')
    else if (a === '--sizes') args.sizes = argv[++i].split(',')
    else throw new Error(`unknown argument ${a}`)
  }

  return args
}

function main () {
  const args = parseArgs(process.argv.slice(2))

  if (args.list) {
    for (const c of COMBOS) {
      process.stdout.write(`${JSON.stringify({ combo: c.id, tool: c.tool, version: c.version, bundler: c.bundler, jit: c.jit, install: c.install })}\n`)
    }

    return
  }

  const combos = args.all ? COMBOS : (args.combos || []).map(findCombo)

  if (!combos.length) throw new Error('pass --combo <id>[,<id>] or --all (see --list)')

  for (const combo of combos) {
    if (args.installOnly) {
      const dir = ensureInstall(combo)

      process.stdout.write(`${JSON.stringify({ install: combo.install, dir })}\n`)
      continue
    }

    for (const size of args.sizes) {
      process.stdout.write(`${JSON.stringify(materialize(combo.id, size, { force: args.force }))}\n`)
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
