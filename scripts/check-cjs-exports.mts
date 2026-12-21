// Fails when the value a CommonJS caller gets from `require('<workspace package>')`
// changes in a way that breaks callers: its type changes, or it loses one of
// its own enumerable keys. New keys and new packages pass. Switching a
// TypeScript entry from `export =` to `export default`, for example, turns a
// function into `{ default }` and breaks every `require()` caller.
//
// It requires each entry as the build leaves it, so run it after the dev build,
// `yarn build`, which is what CI's `build` job runs. It doesn't need the
// binary's `build-prod`. An entry whose build output is missing fails the run.
//
//   yarn check-cjs-exports           compare against cjs-export-shapes.json
//   yarn check-cjs-exports --update  rewrite cjs-export-shapes.json on purpose

import { execFile } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

export interface Shape {
  type: string
  keys: string[]
}

const scriptPath = fileURLToPath(import.meta.url)
const root = path.join(path.dirname(scriptPath), '..')
const snapshotPath = path.join(root, 'scripts', 'cjs-export-shapes.json')

// Entries whose require() does more than define exports, so loading one here
// would run that work in CI.
const SIDE_EFFECTS: Record<string, string> = {
  '@packages/server': 'starts Cypress',
  '@cypress/angular': 'registers Cypress hooks, so it only loads in a Cypress spec',
  '@cypress/react': 'registers Cypress hooks, so it only loads in a Cypress spec',
  '@cypress/svelte': 'registers Cypress hooks, so it only loads in a Cypress spec',
  '@cypress/vue': 'registers Cypress hooks, so it only loads in a Cypress spec',
}

// Angular CLI loads the schematic through its `schematics` and `builders`
// fields. Its `main` names a directory with no index, so require() can't load it.
const NO_REQUIRE_ENTRY = ['@cypress/schematic']

// An entry that keeps the event loop alive after require() has started
// something, such as a server or a timer.
const EXIT_TIMEOUT_MS = 60_000

export const describeShape = (value: unknown): Shape => {
  const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
  const keys = value !== null && (typeof value === 'object' || typeof value === 'function') ? Object.keys(value).sort() : []

  return { type, keys }
}

// A new key or a new package breaks no existing caller, so it's reported
// rather than failed.
export const diffShapes = (name: string, expected: Shape | undefined, actual: Shape | undefined) => {
  const breaking: string[] = []
  const additions: string[] = []

  if (!actual) {
    if (expected) {
      breaking.push(`${name}: in the snapshot, but its main entry is no longer CommonJS or the package is gone.`)
    }

    return { breaking, additions }
  }

  if (!expected) {
    additions.push(`${name}: not in the snapshot yet.`)

    return { breaking, additions }
  }

  if (expected.type !== actual.type) {
    breaking.push(`${name}: export type changed from ${expected.type} to ${actual.type}.`)
  }

  const removed = expected.keys.filter((key) => !actual.keys.includes(key))
  const added = actual.keys.filter((key) => !expected.keys.includes(key))

  if (removed.length) {
    breaking.push(`${name}: export lost keys [${removed.join(', ')}].`)
  }

  if (added.length) {
    additions.push(`${name}: new keys [${added.join(', ')}] aren't in the snapshot yet.`)
  }

  return { breaking, additions }
}

// A `.cjs` main, or a `.js` one in a package that isn't `"type": "module"`.
export const isCommonJsEntry = (file: string, packageType: string | undefined) => {
  return file.endsWith('.cjs') || (file.endsWith('.js') && packageType !== 'module')
}

const listWorkspaces = (): string[] => {
  const { workspaces } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
  const patterns: string[] = workspaces.packages

  return patterns.flatMap((pattern) => {
    if (!pattern.endsWith('/*')) {
      return [pattern]
    }

    const parent = pattern.slice(0, -2)

    return readdirSync(path.join(root, parent), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `${parent}/${entry.name}`)
    .sort()
  })
}

const readPackage = (dir: string): { name: string, main?: string, type?: string } | undefined => {
  try {
    return JSON.parse(readFileSync(path.join(root, dir, 'package.json'), 'utf8'))
  } catch {
    return undefined
  }
}

// Each entry loads in a child process of its own, so one entry's require hooks
// and globals can't change what the next one exports.
const probe = async (dir: string): Promise<Shape> => {
  const { stdout } = await promisify(execFile)(process.execPath, [scriptPath, '--probe', path.join(root, dir)], {
    cwd: root,
    timeout: EXIT_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
  })

  // The last line, since an entry can log on load.
  return JSON.parse(stdout.trimEnd().split('\n').pop() ?? '')
}

const collect = async () => {
  const shapes: Record<string, Shape> = {}
  const failures: string[] = []
  const skipped: string[] = []
  const targets: { dir: string, name: string }[] = []

  for (const dir of listWorkspaces()) {
    const pkg = readPackage(dir)

    if (!pkg?.main || NO_REQUIRE_ENTRY.includes(pkg.name)) {
      continue
    }

    if (SIDE_EFFECTS[pkg.name]) {
      skipped.push(`${pkg.name} (${SIDE_EFFECTS[pkg.name]})`)
      continue
    }

    const mainPath = path.join(root, dir, pkg.main)

    // A `main` that names TypeScript source, such as net-stubbing's
    // `./lib/server`, isn't CommonJS until a TS hook compiles it.
    if (['.ts', '/index.ts'].some((suffix) => existsSync(`${mainPath}${suffix}`))) {
      continue
    }

    let entry: string

    try {
      entry = createRequire(import.meta.url).resolve(mainPath)
    } catch {
      failures.push(`${pkg.name}: its main entry ${pkg.main} doesn't exist. Run \`yarn build\` first.`)
      continue
    }

    if (isCommonJsEntry(entry, pkg.type)) {
      targets.push({ dir, name: pkg.name })
    }
  }

  // Bounded, since some entries load most of the server.
  for (let i = 0; i < targets.length; i += 4) {
    await Promise.all(targets.slice(i, i + 4).map(async ({ dir, name }) => {
      try {
        shapes[name] = await probe(dir)
      } catch (err) {
        const killed = err instanceof Error && 'killed' in err && err.killed
        const output = err instanceof Error && 'stderr' in err ? String(err.stderr).trim() : String(err)

        failures.push(killed
          ? `${name}: require() didn't exit within ${EXIT_TIMEOUT_MS / 1000}s, so it starts something on load. Add it to SIDE_EFFECTS with the reason.`
          : `${name}: require() threw. Run \`yarn build\` first if it isn't built.\n${output}`)
      }
    }))
  }

  const sorted = Object.fromEntries(Object.entries(shapes).sort(([a], [b]) => a.localeCompare(b)))

  return { shapes: sorted, failures, skipped }
}

const main = async () => {
  const update = process.argv.includes('--update')
  const { shapes, failures, skipped } = await collect()

  if (skipped.length) {
    process.stdout.write(`Skipped, because require() has side effects:\n  ${skipped.join('\n  ')}\n`)
  }

  if (failures.length) {
    process.stderr.write(`${failures.join('\n')}\n`)
    process.exitCode = 1

    return
  }

  if (update) {
    writeFileSync(snapshotPath, `${JSON.stringify(shapes, null, 2)}\n`)
    process.stdout.write(`Wrote the CommonJS export shapes of ${Object.keys(shapes).length} packages to ${path.relative(root, snapshotPath)}.\n`)

    return
  }

  const expected: Record<string, Shape> = JSON.parse(readFileSync(snapshotPath, 'utf8'))
  const names = [...new Set([...Object.keys(expected), ...Object.keys(shapes)])].sort()
  const diffs = names.map((name) => diffShapes(name, expected[name], shapes[name]))
  const breaking = diffs.flatMap((diff) => diff.breaking)
  const additions = diffs.flatMap((diff) => diff.additions)
  const snapshot = path.relative(root, snapshotPath)

  if (breaking.length) {
    process.stderr.write(`${[...breaking, ...additions].join('\n')}\n\nA CommonJS caller's require() now gets a different value. If that is intended, run \`yarn check-cjs-exports --update\` and commit ${snapshot}.\n`)
    process.exitCode = 1

    return
  }

  if (additions.length) {
    process.stdout.write(`${additions.join('\n')}\nThey aren't protected until \`yarn check-cjs-exports --update\` adds them to ${snapshot}.\n`)
  }

  process.stdout.write(`No CommonJS export in ${snapshot} changed in a way that breaks callers.\n`)
}

if (process.argv[1] === scriptPath) {
  const probeIndex = process.argv.indexOf('--probe')

  if (probeIndex === -1) {
    await main()
  } else {
    const require = createRequire(import.meta.url)

    // Some entries, such as @packages/example's, still require TypeScript source
    // in the dev build. The dev app loads them with this hook registered.
    require('@packages/ts/register')
    process.stdout.write(`\n${JSON.stringify(describeShape(require(process.argv[probeIndex + 1])))}\n`)
  }
}
