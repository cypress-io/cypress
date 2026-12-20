import fs from 'fs'
import path from 'path'
import { isDeepStrictEqual } from 'util'
import vm from 'vm'
import { structuredPatch } from 'diff'
import jsesc from 'jsesc'
import { currentRetry } from './currentRetry'

type Snapshots = Record<string, unknown>

interface SnapshotOptions {
  // Lets several tests store and check one snapshot, such as the same spec run in each browser
  allowSharedSnapshot?: boolean
}

// Resolved from this file because tests change process.cwd() while they run
const SNAPSHOTS_DIR = path.join(__dirname, '..', '__snapshots__')

let currentTest: Mocha.Test | undefined

let unnamedCount = 0

// Which test first used each key, per snapshot file, so two tests can't
// overwrite each other's snapshot.
const keyOwners = new Map<string, Map<string, string>>()

/* eslint-disable mocha/no-root-hooks -- harness hook: runs around every system test */
beforeEach(function () {
  currentTest = this.currentTest
  unnamedCount = 0

  // A retried test starts again, so it may reuse the keys from its failed attempt.
  if (!currentTest || !currentRetry(currentTest)) {
    return
  }

  const title = currentTest.fullTitle().trim()

  for (const owners of keyOwners.values()) {
    for (const [key, owner] of owners) {
      if (owner === title) {
        owners.delete(key)
      }
    }
  }
})

afterEach(function () {
  currentTest = undefined
})
/* eslint-enable mocha/no-root-hooks */

const isTruthyEnv = (name: string) => Boolean(process.env[name])

export const snapshotFileFor = (specFile: string) => {
  const name = path.basename(specFile)

  return path.join(SNAPSHOTS_DIR, name.endsWith('.js') ? name : `${name}.js`)
}

// `snapshot('a\nb')` is stored as exports['<key>'] = `\na\nb\n`. The added
// newlines keep the first line of a long snapshot from starting mid-line, so
// they are stripped again on load.
const serializeEntry = (key: string, value: unknown) => {
  const name = jsesc(key, { quotes: 'single', minimal: true })

  if (typeof value === 'string') {
    const text = value
    .split('\n')
    .map((line) => jsesc(line, { quotes: 'backtick', minimal: true }))
    .join('\n')

    return `exports['${name}'] = \`\n${text}\n\`\n`
  }

  return `exports['${name}'] = ${serializeValue(value)}\n`
}

const serializeValue = (value: unknown) => {
  return jsesc(value, { json: true, compact: false, indent: '  ', minimal: true })
}

export const serializeSnapshots = (snapshots: Snapshots) => {
  return Object.entries(snapshots).map(([key, value]) => serializeEntry(key, value)).join('\n')
}

export const parseSnapshots = (source: string): Snapshots => {
  const sandbox: { exports: Snapshots } = { exports: {} }

  vm.runInNewContext(source, sandbox)

  // An object built inside the vm sandbox never passes isDeepStrictEqual against
  // the same object built here, because the sandbox has its own Object.prototype.
  // The JSON round trip rebuilds every value outside the sandbox.
  const snapshots: Snapshots = JSON.parse(JSON.stringify(sandbox.exports))

  for (const [key, value] of Object.entries(snapshots)) {
    if (typeof value === 'string' && value.length > 1 && value.startsWith('\n') && value.endsWith('\n')) {
      snapshots[key] = value.slice(1, -1)
    }
  }

  return snapshots
}

const loadSnapshots = (file: string): Snapshots => {
  if (!fs.existsSync(file)) {
    return {}
  }

  return parseSnapshots(fs.readFileSync(file, 'utf8'))
}

const header = (text: string) => {
  const rule = '-'.repeat(text.length)

  return `${rule}\n${text}\n${rule}\n`
}

const withEndNewLine = (text: string) => text.endsWith('\n') ? text : `${text}\n`

// Keep these headers as they are: `lib/videoSnapshotError.ts` reads the diff
// from between "Difference" and "Saved snapshot text".
export const formatMismatch = (key: string, expected: unknown, actual: unknown) => {
  const expectedText = typeof expected === 'string' ? expected : serializeValue(expected)
  const actualText = typeof actual === 'string' ? actual : serializeValue(actual)

  const diff = structuredPatch('', '', expectedText, actualText)
  .hunks
  .flatMap((hunk) => hunk.lines)
  .filter((line) => !line.startsWith('\\'))
  .join('\n')

  return [
    `Different value of snapshot "${key}"\n\n`,
    header('Difference'),
    withEndNewLine(diff),
    header('Saved snapshot text'),
    withEndNewLine(expectedText),
    header('Current text'),
    withEndNewLine(actualText),
    header('Diff end'),
  ].join('')
}

const isNamed = (args: unknown[]): args is [string, unknown, SnapshotOptions?] => {
  return (args.length === 2 || args.length === 3) && typeof args[0] === 'string'
}

const claimKey = (file: string, key: string, title: string, options: SnapshotOptions) => {
  let owners = keyOwners.get(file)

  if (!owners) {
    owners = new Map()
    keyOwners.set(file, owners)
  }

  const owner = owners.get(key)

  if (owner !== undefined && !options.allowSharedSnapshot) {
    throw new Error([
      `Duplicate snapshot key "${key}"`,
      `in snapshot file: ${path.relative(process.cwd(), file)}`,
      `current test: "${title}"`,
      `previous test: "${owner}"`,
      'Please change the snapshot name to ensure uniqueness.',
    ].join('\n'))
  }

  if (owner === undefined) {
    owners.set(key, title)
  }
}

/**
 * Compares `value` with the snapshot stored for the current test, storing it
 * when there is none yet. Call it as `snapshot(value)` to key the snapshot by
 * the test's title, or as `snapshot(name, value, options?)` to name it.
 *
 * With `SNAPSHOT_UPDATE` set, stored snapshots are overwritten instead of
 * compared. With `CI` set, a missing snapshot fails the test rather than being
 * written, so CI never passes on a snapshot nobody committed.
 */
export function snapshot (value: unknown): void

export function snapshot (name: string, value: unknown, options?: SnapshotOptions): void

// Synchronous so a mismatch always throws inside the calling test. An async
// version would need every caller to await it, and one missed await would
// let a mismatch go unreported.
export function snapshot (...args: unknown[]): void {
  if (!currentTest?.file) {
    throw new Error('snapshot() must be called from inside a running Mocha test')
  }

  const title = currentTest.fullTitle().trim()
  const [key, rawValue, options = {}] = isNamed(args) ? args : [`${title} ${++unnamedCount}`, args[0]]
  const json = JSON.stringify(rawValue)

  if (json === undefined) {
    throw new Error(`Cannot store snapshot "${key}": its value has no JSON form`)
  }

  // Store what a JSON round trip keeps, so the value matches what is read back
  const value = JSON.parse(json)
  const file = snapshotFileFor(currentTest.file)

  claimKey(file, key, title, options)

  const snapshots = loadSnapshots(file)
  const isUpdating = isTruthyEnv('SNAPSHOT_UPDATE')

  if (key in snapshots && !isUpdating) {
    if (!isDeepStrictEqual(snapshots[key], value)) {
      throw new Error(formatMismatch(key, snapshots[key], value))
    }

    return
  }

  if (!isUpdating && isTruthyEnv('CI')) {
    throw new Error([
      `Cannot store new snapshot "${key}"`,
      `in ${path.relative(process.cwd(), file)}`,
      'when running on CI. Run the test locally to record it, or set SNAPSHOT_UPDATE=1.',
      'New value:',
      typeof value === 'string' ? value : serializeValue(value),
    ].join('\n'))
  }

  if (key in snapshots && isDeepStrictEqual(snapshots[key], value)) {
    return
  }

  snapshots[key] = value

  fs.mkdirSync(SNAPSHOTS_DIR, { recursive: true })
  fs.writeFileSync(file, serializeSnapshots(snapshots), 'utf8')
}
