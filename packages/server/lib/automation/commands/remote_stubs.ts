import Debug from 'debug'
import type { RemoteStubCall, RemoteStubMissing, RemoteStubSpec } from '@packages/types'
import { IS_AUT_DOCUMENT } from './remote_visit'

const debug = Debug('cypress:server:automation:remote_stubs')

// the global a CDP or Playwright binding reports calls through; BiDi passes a channel instead
export const REMOTE_STUB_BINDING = '__cypressRemoteStubCall'

const REGISTRY_KEY = 'Symbol.for(\'cypress:remote:stubs\')'

// Arguments and return values cross to the spec as JSON. Values JSON can't carry are tagged so the
// driver can revive them: undefined stays undefined and a function becomes a named placeholder.
// With `toJSON`, an object that has a toJSON method is serialized as what it returns, as JSON.stringify does.
// With `isolateGetters`, a property whose getter throws becomes `'[Threw: <message>]'` rather than the whole object becoming `'[Object]'`.
// With `maxSize`, it throws `{ __cypressTooLarge: true }` once what it has walked is sure to be more than that many characters of JSON.
export const serializerSource = ({ maxDepth = 5, toJSON = false, isolateGetters = false, maxSize }: { maxDepth?: number, toJSON?: boolean, isolateGetters?: boolean, maxSize?: number } = {}) => {
  const sized = (code: string) => maxSize ? code : ''

  return `(value) => {
  const seen = new Set()${sized(`
  let size = 0
  const count = (length) => {
    size += length
    if (size > ${maxSize}) throw { __cypressTooLarge: true }
  }`)}
  // each value's own JSON length, or a string's length without the escapes JSON.stringify adds
  const leaf = (result) => {${sized(`
    count(typeof result === 'string' ? result.length + 2 : JSON.stringify(result).length)`)}
    return result
  }
  const walk = (value, depth) => {
    if (value === undefined) return leaf({ __cypressRemote: 'undefined' })
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return leaf(value)
    if (typeof value === 'number') return leaf(Number.isFinite(value) ? value : String(value))
    if (typeof value === 'function') return leaf({ __cypressRemote: 'function', name: value.name })
    if (typeof value !== 'object') return leaf(String(value))${sized(`
    const start = size`)}
    try {
      if (value === value.window) return leaf('[Window]')
      if (typeof value.nodeType === 'number' && typeof value.nodeName === 'string') {
        return leaf('<' + value.nodeName.toLowerCase() + (value.id ? '#' + value.id : '') + '>')
      }
      if (typeof value.then === 'function') return leaf('[Promise]')
      if (seen.has(value)) return leaf('[Circular]')
      if (depth > ${maxDepth}) return leaf('[Object]')${toJSON ? `
      if (typeof value.toJSON === 'function') return walk(value.toJSON(), depth + 1)` : ''}
      seen.add(value)
      if (value instanceof Error) return leaf({ name: value.name, message: value.message })
      if (Array.isArray(value)) {
        const result = value.map((item) => walk(item, depth + 1))${sized(`
        // brackets and commas
        count(result.length ? result.length + 1 : 2)`)}
        return result
      }
      const result = {}
      for (const key of Object.keys(value)) {${sized(`
        // quotes, colon and comma
        count(key.length + 4)`)}${isolateGetters ? `
        let item
        try {
          item = value[key]
        } catch (err) {
          result[key] = leaf('[Threw: ' + (err && err.message !== undefined ? err.message : String(err)) + ']')
          continue
        }
        result[key] = walk(item, depth + 1)` : `
        result[key] = walk(value[key], depth + 1)`}
      }${sized(`
      // braces, less the comma counted for a last key
      count(Object.keys(result).length ? 1 : 2)`)}
      return result
    } catch (err) {${sized(`
      if (err && err.__cypressTooLarge) throw err
      size = start`)}
      return leaf('[Object]')
    }
  }
  return walk(value, 0)
}`
}

const SERIALIZE = serializerSource()

// Installs each stub in the AUT's main world, or updates the behaviors of one already installed.
// `send` reports each call to the spec. A callsFake source is embedded as code rather than evaluated,
// so it runs under the AUT's Content-Security-Policy as any injected protocol script does.
//
// With `autOnly`, it's the preload script that runs before the page's own scripts. An object on a
// stub's path that the page hasn't created yet, such as `analytics` for `analytics.track`, gets an
// accessor in its place, and the stub is installed on whatever the page assigns to it, each time it does.
// Without it, it runs in the current document and returns the stubs it couldn't install as JSON
// (`[{ id, missing: 'owner' | 'method', path }]`), since the page has already created what it will.
export const installStubsSource = (specs: RemoteStubSpec[], { autOnly = false } = {}) => {
  const fakes = specs.flatMap((spec) => {
    return spec.behaviors.map((behavior, index) => {
      return behavior.kind === 'callsFake' ? `${JSON.stringify(`${spec.id}/${index}`)}: (${behavior.source}),` : ''
    })
  }).join('\n')

  return `(send) => {
  ${autOnly ? `if (!${IS_AUT_DOCUMENT}) return` : `if (location.protocol === 'about:') return '[]'`}
  const registry = window[${REGISTRY_KEY}] || Object.defineProperty(window, ${REGISTRY_KEY}, { value: { specs: new Map(), stubs: new Map(), traps: [] }, configurable: true })[${REGISTRY_KEY}]
  registry.send = send
  const serialize = ${SERIALIZE}
  const fakes = {
    ${fakes}
  }
  const toError = ({ name, message }) => {
    const err = new Error(message)
    if (name) err.name = name
    return err
  }
  const argsMatch = (expected, actual) => JSON.stringify(expected) === JSON.stringify(serialize(actual.slice(0, expected.length)))
  // like sinon, a behavior for matching arguments wins over the default one
  const findBehavior = (spec, args) => {
    const indexed = spec.behaviors.map((behavior, index) => ({ behavior, index }))
    return indexed.filter(({ behavior }) => behavior.args && argsMatch(behavior.args, args)).pop()
      || indexed.filter(({ behavior }) => !behavior.args).pop()
  }
  const isObject = (value) => (typeof value === 'object' && value !== null) || typeof value === 'function'
  const isReferenceError = (err) => !!err && err.name === 'ReferenceError'
  const toFakeError = (err) => ({ name: err.name, message: err.message, stack: err.stack })
  const createReplacement = (entry) => function (...args) {
    const { spec, fakes } = registry.specs.get(entry.id)
    const { original } = entry
    const found = findBehavior(spec, args)
    const callOriginal = () => typeof original === 'function' ? original.apply(this, args) : undefined
    let returned
    let error
    // a fake that reads a test variable throws a ReferenceError only because it runs here, so the spec reports it
    let fakeError
    try {
      if (!found) {
        returned = spec.type === 'spy' ? callOriginal() : undefined
      } else {
        const { behavior, index } = found
        if (behavior.kind === 'returns') returned = behavior.value
        if (behavior.kind === 'resolves') returned = Promise.resolve(behavior.value)
        if (behavior.kind === 'throws') error = toError(behavior.error)
        if (behavior.kind === 'rejects') returned = Promise.reject(toError(behavior.error))
        if (behavior.kind === 'callThrough') returned = callOriginal()
        if (behavior.kind === 'callsFake') {
          try {
            returned = fakes[spec.id + '/' + index].apply(this, args)
          } catch (err) {
            if (!isReferenceError(err)) throw err
            fakeError = toFakeError(err)
          }
          // An async fake rejects with it instead, so the page gets a promise that reports it and resolves
          // undefined, as for a synchronous fake. Any other rejection passes through, so one the page ignores
          // still reaches uncaught:exception. Only a native promise is chained, since calling another
          // thenable's then can run its code.
          if (returned instanceof Promise) {
            const id = spec.id
            returned = returned.then(undefined, (err) => {
              if (!isReferenceError(err)) throw err
              try {
                registry.send(JSON.stringify({ id, fakeError: toFakeError(err) }))
              } catch (sendErr) {}
            })
          }
        }
      }
    } catch (err) {
      error = err
    }
    try {
      registry.send(JSON.stringify({ id: spec.id, args: args.map((arg) => serialize(arg)), returned: serialize(returned), ...(fakeError && { fakeError }) }))
    } catch (err) {}
    if (error) throw error
    return returned
  }
  const trap = (owner, key) => {
    const existing = registry.traps.find((found) => found.owner === owner && found.key === key)
    if (existing) return existing
    const created = { owner, key, ids: new Set(), value: owner[key] }
    try {
      Object.defineProperty(owner, key, {
        configurable: true,
        enumerable: true,
        get: () => created.value,
        set (value) {
          created.value = value
          created.ids.forEach((id) => place(id, false))
        },
      })
    } catch (err) {
      return
    }
    registry.traps.push(created)
    return created
  }
  const restore = ({ owner, method, previous, replacement }) => {
    if (owner[method] !== replacement) return
    if (previous.had) owner[method] = previous.value
    else delete owner[method]
  }
  const isPending = (id) => !registry.stubs.has(id) && registry.traps.some((found) => found.ids.has(id))
  // installs the stub on the object at its path, returning what's missing when it can't
  const place = (id, report) => {
    const { spec } = registry.specs.get(id)
    const ownerPath = spec.path.slice(0, -1)
    const method = spec.path[spec.path.length - 1]
    let owner = window
    for (let i = 0; i < ownerPath.length; i++) {
      const next = owner[ownerPath[i]]
      if (!isObject(next)) {
        if (report) return { id, missing: 'owner', path: ownerPath.slice(0, i + 1).join('.') }
        if (next == null) trap(owner, ownerPath[i])?.ids.add(id)
        return
      }
      owner = next
    }
    let entry = registry.stubs.get(id)
    if (entry && entry.owner === owner && owner[method] === entry.replacement) return
    if (report && !spec.assigned && !(method in owner)) return { id, missing: 'method', path: spec.path.join('.') }
    if (entry) restore(entry)
    if (!entry) {
      entry = { id, method }
      entry.replacement = createReplacement(entry)
      registry.stubs.set(id, entry)
    }
    entry.owner = owner
    // what restoring puts back, which for an assigned stub is whatever it replaced, or no property at all
    entry.previous = { had: method in owner, value: owner[method] }
    // a stub assigned to the window replaces whatever was there, as the assignment would, so it has nothing to call through to
    entry.original = spec.assigned ? undefined : owner[method]
    owner[method] = entry.replacement
  }
  const problems = []
  for (const spec of ${JSON.stringify(specs)}) {
    registry.specs.set(spec.id, { spec, fakes })
    if (${!autOnly} && isPending(spec.id)) continue
    const problem = place(spec.id, ${!autOnly})
    if (problem) problems.push(problem)
  }
  return JSON.stringify(problems)
}`
}

export const RESTORE_STUBS_SOURCE = `() => {
  const registry = window[${REGISTRY_KEY}]
  if (!registry) return
  for (const { owner, method, previous, replacement } of registry.stubs.values()) {
    if (owner[method] !== replacement) continue
    if (previous.had) owner[method] = previous.value
    else delete owner[method]
  }
  for (const { owner, key, value } of registry.traps) {
    Object.defineProperty(owner, key, { value, writable: true, configurable: true, enumerable: true })
  }
  registry.specs.clear()
  registry.stubs.clear()
  registry.traps = []
}`

interface RemoteStubProblem extends RemoteStubMissing {
  id: string
}

const parseProblems = (result: unknown): RemoteStubProblem[] => {
  return typeof result === 'string' ? JSON.parse(result) : []
}

export interface RemoteStubsTransport {
  // runs `source(send)` in every new AUT document, and returns a function that stops it
  addPreloadScript: (source: string) => Promise<() => Promise<unknown>>
  // runs `source(send)` in the AUT's current document, resolving with what it returns
  callInAut: (source: string) => Promise<unknown>
}

export const parseStubCall = (payload: string): RemoteStubCall => JSON.parse(payload)

// The current test's cy.stub / cy.spy agents on the AUT's window. They're kept in one preload script,
// so they're in place in every document the AUT loads during the test, before its own scripts run.
export class RemoteStubs {
  private specs = new Map<string, RemoteStubSpec>()
  private removePreloadScript: (() => Promise<unknown>) | undefined
  // the driver sends changes without waiting, so they're applied in the order they arrive
  private queue: Promise<unknown> = Promise.resolve()

  constructor (private transport: RemoteStubsTransport) {}

  // resolves with what the current document lacks for the stub, which the preload script still waits for in later ones
  add (spec: RemoteStubSpec) {
    return this.enqueue(async () => {
      this.specs.set(spec.id, spec)

      return this.apply(spec)
    })
  }

  update ({ id, behaviors }: Pick<RemoteStubSpec, 'id' | 'behaviors'>) {
    return this.enqueue(async () => {
      const spec = this.specs.get(id)

      if (spec) {
        spec.behaviors = behaviors

        return this.apply(spec)
      }

      return undefined
    })
  }

  reset () {
    return this.enqueue(async () => {
      this.specs.clear()
      await this.clearPreloadScript()
      await this.transport.callInAut(RESTORE_STUBS_SOURCE).catch((err) => debug('could not restore stubs: %s', err?.message))
    })
  }

  private enqueue<T> (fn: () => Promise<T>) {
    const next = this.queue.then(fn)

    this.queue = next.catch(() => {})

    return next
  }

  private async apply (changed: RemoteStubSpec): Promise<RemoteStubMissing | undefined> {
    await this.clearPreloadScript()
    this.removePreloadScript = await this.transport.addPreloadScript(installStubsSource([...this.specs.values()], { autOnly: true }))
    // there may be no document to stub yet, and the preload script covers the next one
    const result = await this.transport.callInAut(installStubsSource([changed])).catch((err) => debug('could not stub the current document: %s', err?.message))
    const problem = parseProblems(result).find(({ id }) => id === changed.id)

    return problem && { missing: problem.missing, path: problem.path }
  }

  private async clearPreloadScript () {
    const remove = this.removePreloadScript

    this.removePreloadScript = undefined
    await remove?.().catch(() => {})
  }
}
