import { beforeAll, describe, expect, it } from 'vitest'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import vm from 'vm'
import { executeEffects } from 'patch-package/dist/patch/apply'
import { parsePatchFile } from 'patch-package/dist/patch/parse'
import { reversePatch } from 'patch-package/dist/patch/reverse'

// Both runner bundles, and any Node code that resolves the root copy, load
// bluebird with patches/bluebird+3.5.3.patch applied. These specs run the same
// promise chains through a pristine and the patched bluebird and expect the
// same long stack traces and warnings, byte for byte.

const rootDir = path.resolve(__dirname, '../../../..')
const patchFile = path.join(rootDir, 'patches/bluebird+3.5.3.patch')
const patchedDir = path.join(rootDir, 'node_modules/bluebird')

// Evaluated inside each realm, so its frames are the realm's own `spec.js`
// rather than this file's transpiled output.
const SCENARIOS = `(function (P, report, done) {
  P.config({ longStackTraces: true, warnings: true })

  function fetchUser () {
    return P.delay(1).then(function parseUser () {
      return P.delay(1)
    }).then(function validateUser () {
      throw new Error('user record for Jane Doe is missing an email')
    })
  }

  function rejectWithNonError () {
    return P.reject('jane.doe@example.com is not verified')
  }

  function forgetToReturn () {
    return P.resolve().then(function loadSettings () {
      P.delay(1)
    })
  }

  function nestedChains () {
    return P.resolve().then(function outer () {
      return P.delay(1).then(function inner () {
        return P.map([1, 2], function eachItem (n) {
          if (n === 2) throw new TypeError('item 2 has no token')

          return n
        })
      })
    })
  }

  fetchUser()
  .catch(function (e) { report('long stack trace', e.stack) })
  .then(function () { return rejectWithNonError().catch(function (e) { report('non-error rejection', String(e)) }) })
  .then(forgetToReturn)
  .then(function () { return nestedChains().catch(function (e) { report('nested long stack trace', e.stack) }) })
  .then(function () { return P.delay(5) })
  .then(done, function (e) { report('scenario failure', e.stack) })
})`

type BluebirdEvent = [label: string, ...texts: string[]]

interface Realm {
  context: vm.Context
  events: BluebirdEvent[]
  clock: VirtualClock
}

// `at x (http://localhost:3500/event-loop.js:1:1)` and the frames under it
// are dropped from each stack, keeping only the frames the realm itself ran.
// Those under it are this spec's and vitest's, and V8 lists more of vitest's
// async frames for whichever realm runs first.
function realmFramesOnly (text: string) {
  let belowEventLoop = false

  return text.split('\n').filter((line) => {
    if (!/^\s+at /.test(line)) {
      belowEventLoop = false

      return true
    }

    const keep = !belowEventLoop

    belowEventLoop ||= line.includes('/event-loop.js:')

    return keep
  }).join('\n')
}

function recorder (events: BluebirdEvent[]) {
  return (label: string, ...texts: unknown[]) => events.push([label, ...texts.map((text) => realmFramesOnly(String(text)))])
}

// Runs the realm's timers in order of due time from one loop, where real
// timers would leave Node's scheduler frames under each callback, and which
// ones depends on the event loop's state. Each callback is evaluated in the
// realm, whose own microtask queue V8 drains right after it: that is where
// bluebird schedules its work in a browser.
class VirtualClock {
  private now = 0
  private nextId = 1
  private timers = new Map<number, { at: number, fn: () => void }>()

  setTimeout = (fn: () => void, ms = 0) => {
    const id = this.nextId++

    this.timers.set(id, { at: this.now + ms, fn })

    return id
  }

  clearTimeout = (id: number) => {
    this.timers.delete(id)
  }

  setImmediate = (fn: () => void) => this.setTimeout(fn)

  // Map iteration follows insertion order, so timers due at once run in the order they were set
  runAll (context: vm.Context) {
    while (this.timers.size) {
      const [id, timer] = [...this.timers].reduce((next, candidate) => candidate[1].at < next[1].at ? candidate : next)

      this.timers.delete(id)
      this.now = timer.at
      context.__runTimer = timer.fn
      vm.runInContext('__runTimer()', context, { filename: 'http://localhost:3500/event-loop.js' })
    }
  }
}

function createContext (sandbox: Record<string, unknown>) {
  return vm.createContext(sandbox, { microtaskMode: 'afterEvaluate' })
}

function createBrowserRealm (): Realm {
  const events: BluebirdEvent[] = []
  const record = recorder(events)
  const clock = new VirtualClock()
  const sandbox: Record<string, unknown> = {
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    console: { warn: (...args: unknown[]) => record('console.warn', ...args), log () {}, error () {} },
  }

  sandbox.window = sandbox
  sandbox.self = sandbox

  return { context: createContext(sandbox), events, clock }
}

// bluebird takes its Node branches when `process` reports itself as one, and
// reports warnings by emitting `warning` on it, which Node would also print.
function createNodeRealm (): Realm {
  const events: BluebirdEvent[] = []
  const record = recorder(events)
  const clock = new VirtualClock()
  const realmProcess = Object.create(process, {
    emit: {
      value: (event: string, ...args: any[]) => {
        if (event === 'warning') {
          record('process warning', args[0].message, args[0].stack)

          return true
        }

        return process.emit(event as any, ...args)
      },
    },
  })
  const sandbox: Record<string, unknown> = {
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    setImmediate: clock.setImmediate,
    process: realmProcess,
    console: { warn: (...args: unknown[]) => record('console.warn', ...args), log () {}, error () {} },
  }

  sandbox.global = sandbox

  return { context: createContext(sandbox), events, clock }
}

type ModuleFactory = (exports: object, require: (request: string) => unknown, module: { exports: object }) => void

function requireFrom (factories: Map<string, ModuleFactory>, entry: string) {
  const cache = new Map<string, { exports: object }>()

  const load = (name: string) => {
    const cached = cache.get(name)

    if (cached) {
      return cached.exports
    }

    const factory = factories.get(name)

    if (!factory) {
      throw new Error(`bluebird requested ${name}, which isn't in its release build`)
    }

    const module = { exports: {} }

    cache.set(name, module)
    // every request in bluebird's release build is relative to its own directory, like `./util`
    factory.call(module.exports, module.exports, (request: string) => load(`${path.basename(request, '.js')}.js`), module)

    return module.exports
  }

  return load(entry)
}

interface BluebirdSources {
  // `js/release/<file>`, sorted by file name
  release: { file: string, source: string }[]
  // `js/browser/bluebird.js`
  browser: string
}

async function readSources (bluebirdDir: string): Promise<BluebirdSources> {
  const releaseDir = path.join(bluebirdDir, 'js/release')
  const files = (await fs.readdir(releaseDir)).filter((file) => file.endsWith('.js')).sort()

  return {
    release: await Promise.all(files.map(async (file) => ({ file, source: await fs.readFile(path.join(releaseDir, file), 'utf8') }))),
    browser: await fs.readFile(path.join(bluebirdDir, 'js/browser/bluebird.js'), 'utf8'),
  }
}

// One file per module, as Node loads them
function loadReleaseBuildPerFile ({ context }: Realm, sources: BluebirdSources) {
  const factories = new Map(sources.release.map(({ file, source }) => {
    return [file, vm.compileFunction(source, ['exports', 'require', 'module'], {
      parsingContext: context,
      filename: `/project/node_modules/bluebird/js/release/${file}`,
    }) as ModuleFactory]
  }))

  return requireFrom(factories, 'bluebird.js')
}

// Every module in one file, as the production cypress_runner.js bundles them
function loadReleaseBuildAsOneFile ({ context }: Realm, sources: BluebirdSources) {
  const definitions = sources.release.map(({ file, source }) => {
    return `${JSON.stringify(file)}: function (exports, require, module) {\n${source}\n},`
  })
  const factories: Record<string, ModuleFactory> = vm.runInContext(`({\n${definitions.join('\n')}\n})`, context, {
    filename: 'http://localhost:3500/__cypress/runner/cypress_runner.js',
  })

  return requireFrom(new Map(Object.entries(factories)), 'bluebird.js')
}

function loadBrowserBuild ({ context }: Realm, sources: BluebirdSources) {
  vm.runInContext(sources.browser, context, {
    filename: 'http://localhost:3500/__cypress/runner/cypress_cross_origin_runner.js',
  })

  return context.Promise
}

function runScenarios (realm: Realm, bluebird: unknown) {
  const scenarios = vm.runInContext(SCENARIOS, realm.context, { filename: 'http://localhost:3500/__cypress/tests?p=cypress/e2e/spec.js' })
  let finished = false

  realm.clock.setTimeout(() => {
    scenarios(bluebird, recorder(realm.events), () => finished = true)
  })

  realm.clock.runAll(realm.context)

  if (!finished) {
    throw new Error('the scenarios ran out of timers before finishing')
  }

  return realm.events
}

// `bluebirdFrames` marks a frame in bluebird's own code. Long stack traces
// leave those out: by path for the release build's own files, and, where all of
// bluebird shares one file, by the line range setBounds finds.
const builds = [
  { name: 'the release build loaded as Node loads it', createRealm: createNodeRealm, load: loadReleaseBuildPerFile, bluebirdFrames: '/bluebird/js/release/' },
  { name: 'the release build bundled into one file', createRealm: createBrowserRealm, load: loadReleaseBuildAsOneFile, bluebirdFrames: '/cypress_runner.js:' },
  { name: 'the browser build', createRealm: createBrowserRealm, load: loadBrowserBuild, bluebirdFrames: '/cypress_cross_origin_runner.js:' },
]

describe('patches/bluebird+3.5.3.patch', () => {
  let pristineSources: BluebirdSources
  let patchedSources: BluebirdSources

  beforeAll(async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pristine-bluebird-'))

    try {
      const pristineDir = path.join(tmpDir, 'node_modules/bluebird')

      await fs.cp(patchedDir, pristineDir, { recursive: true })
      // Throws if a hunk doesn't match, as when the root copy isn't patched
      executeEffects(reversePatch(parsePatchFile(await fs.readFile(patchFile, 'utf8'))), { dryRun: false, cwd: tmpDir })

      pristineSources = await readSources(pristineDir)
      patchedSources = await readSources(patchedDir)
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })

  it('leaves every patched file with its original line count, so stack frames keep their line numbers', () => {
    const changedFiles = (sources: BluebirdSources) => {
      const release = Object.fromEntries(sources.release.map(({ file, source }) => [file, source]))

      return { 'async.js': release['async.js'], 'util.js': release['util.js'], 'debuggability.js': release['debuggability.js'], 'browser/bluebird.js': sources.browser }
    }
    const pristine = changedFiles(pristineSources)

    for (const [file, patched] of Object.entries(changedFiles(patchedSources))) {
      expect(patched, file).not.toEqual(pristine[file])
      expect(patched.split('\n').length, file).toEqual(pristine[file].split('\n').length)
    }
  })

  for (const { name, createRealm, load, bluebirdFrames } of builds) {
    it(`gives the same long stack traces and warnings as a pristine copy for ${name}`, () => {
      const [pristine, patched] = [pristineSources, patchedSources].map((sources) => {
        const realm = createRealm()

        return runScenarios(realm, load(realm, sources))
      })

      expect(pristine.filter(([label]) => label.endsWith('warn') || label.endsWith('warning'))).toHaveLength(2)

      for (const label of ['long stack trace', 'nested long stack trace']) {
        const trace = patched.find((event) => event[0] === label)?.[1]

        expect(trace, label).toContain('From previous event:')
        expect(trace, label).not.toContain(bluebirdFrames)
      }

      expect(patched).toEqual(pristine)
    })
  }
})
