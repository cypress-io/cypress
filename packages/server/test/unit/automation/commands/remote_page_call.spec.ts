import vm from 'node:vm'
import { describe, it, expect } from 'vitest'
import type { RemotePageCall } from '@packages/types'
import { pageCallDeclaration, pageCallInterrupted, pageCallPayload } from '../../../../lib/automation/commands/remote_page_call'

const node = (nodeName: string, props: Record<string, unknown> = {}) => ({ nodeType: 1, nodeName, ...props })

// stands in for the page's main world, where the transports call the declaration with the nodes they resolved;
// a callback calls `navigate()` to fire the window's beforeunload listeners
const runInPage = async (page: Partial<RemotePageCall> & Pick<RemotePageCall, 'source'>, nodes: object[] = [], globals: Record<string, unknown> = {}) => {
  const call: RemotePageCall = { args: undefined, hasArgs: false, subject: { kind: 'none' }, timeout: 4000, ...page }
  const listeners = new Set<() => void>()
  const defaultView = {
    name: 'aut',
    store: { user: { name: 'Ada Lovelace' }, cart: null },
    get checkoutFrame () {
      throw new Error('Blocked a frame with origin "http://localhost:3500" from accessing a cross-origin frame.')
    },
    addEventListener: (type: string, listener: () => void) => type === 'beforeunload' && listeners.add(listener),
    removeEventListener: (type: string, listener: () => void) => listeners.delete(listener),
  }
  const document = { nodeType: 9, nodeName: '#document', title: 'Checkout', defaultView }
  const context = vm.createContext({ navigate: () => listeners.forEach((listener) => listener()), ...globals })
  const fn = vm.runInContext(`(${pageCallDeclaration(call)})`, context)

  return { result: JSON.parse(await fn(pageCallPayload(call), document, ...nodes)), listeners }
}

const callInPage = async (...params: Parameters<typeof runInPage>) => {
  const { navigating, ...result } = (await runInPage(...params)).result

  return result
}

describe('remote page calls', () => {
  it('calls the callback with no arguments, or with args', async () => {
    expect(await callInPage({ source: '(...args) => args.length' })).toEqual({ kind: 'value', value: 0 })
    expect(await callInPage({ source: '({ id }) => id * 2', args: { id: 7 }, hasArgs: true })).toEqual({ kind: 'value', value: 14 })
  })

  it('passes the elements, the document or the value at a window path first, then args', async () => {
    const items = [node('LI', { textContent: 'Espresso' }), node('LI', { textContent: 'Latte' })]

    expect(await callInPage({ source: '(els, { sep }) => els.map((el) => el.textContent).join(sep)', args: { sep: ', ' }, hasArgs: true, subject: { kind: 'elements' } }, items))
    .toEqual({ kind: 'value', value: 'Espresso, Latte' })

    expect(await callInPage({ source: '(doc) => doc.title', subject: { kind: 'document' } })).toEqual({ kind: 'value', value: 'Checkout' })
    expect(await callInPage({ source: '(name) => name', subject: { kind: 'window', path: ['store', 'user', 'name'] } })).toEqual({ kind: 'value', value: 'Ada Lovelace' })
    expect(await callInPage({ source: '(win) => win.name', subject: { kind: 'window', path: [] } })).toEqual({ kind: 'value', value: 'aut' })
  })

  it('revives undefined in args', async () => {
    const args = { coupon: { __cypressRemote: 'undefined' }, quantity: 2 }

    expect(await callInPage({ source: '(order) => [order.coupon === undefined, \'coupon\' in order, order.quantity]', args, hasArgs: true }))
    .toEqual({ kind: 'value', value: [true, true, 2] })
  })

  it('reports a window path that reaches null or undefined without calling the callback', async () => {
    const source = '() => { throw new Error(\'the callback ran\') }'

    expect(await callInPage({ source, subject: { kind: 'window', path: ['store', 'orders', 'latest'] } }))
    .toEqual({ kind: 'missingProperty', path: ['store', 'orders'], value: 'undefined' })

    expect(await callInPage({ source, subject: { kind: 'window', path: ['store', 'cart', 'total'] } }))
    .toEqual({ kind: 'missingProperty', path: ['store', 'cart'], value: 'null' })
  })

  it('reports a window path whose property throws when read without calling the callback', async () => {
    expect(await callInPage({ source: '() => { throw new Error(\'the callback ran\') }', subject: { kind: 'window', path: ['checkoutFrame', 'cart'] } }))
    .toEqual({ kind: 'unreadableProperty', path: ['checkoutFrame'], message: 'Blocked a frame with origin "http://localhost:3500" from accessing a cross-origin frame.' })
  })

  it('reports whether the page began to unload while the callback ran, and stops listening once it returns', async () => {
    const submitted = await runInPage({ source: '() => { navigate(); return \'submitted\' }' })

    expect(submitted.result).toEqual({ kind: 'value', value: 'submitted', navigating: true })
    expect(submitted.listeners.size).toBe(0)
    expect((await runInPage({ source: '() => \'stayed\'' })).result).toEqual({ kind: 'value', value: 'stayed', navigating: false })
    expect((await runInPage({ source: '() => { navigate(); throw new Error(\'checkout failed\') }' }, [], { Error })).result)
    .toMatchObject({ kind: 'threw', navigating: true })

    // a getter that navigates while an oversized result is serialized
    expect((await runInPage({ source: '() => ({ get order () { navigate(); return \'x\'.repeat(1000001) } })' })).result)
    .toEqual({ kind: 'tooLarge', limit: 1000000, navigating: true })
  })

  it('awaits a returned promise', async () => {
    expect(await callInPage({ source: 'async () => \'resolved\'' })).toEqual({ kind: 'value', value: 'resolved' })
  })

  it('serializes the result as JSON, tagging undefined and nested functions and describing nested nodes', async () => {
    const result = await callInPage({ source: '(els) => ({ missing: undefined, at: new Date(0), onSave: function onSave () {}, first: els[0] })', subject: { kind: 'elements' } }, [node('LI', { id: 'espresso' })], { Date })

    expect(result).toEqual({ kind: 'value', value: {
      missing: { __cypressRemote: 'undefined' },
      at: '1970-01-01T00:00:00.000Z',
      onSave: { __cypressRemote: 'function', name: 'onSave' },
      first: '<li#espresso>',
    } })
  })

  it('reads each property on its own, so a getter that throws doesn\'t hide the rest of the object', async () => {
    const source = '() => ({ total: 42, get discount () { throw new Error(\'pricing is not loaded\') } })'

    expect(await callInPage({ source }, [], { Error })).toEqual({ kind: 'value', value: { total: 42, discount: '[Threw: pricing is not loaded]' } })
  })

  it('stops at the depth limit when toJSON returns the object itself', async () => {
    expect(await callInPage({ source: '() => ({ id: 7, toJSON () { return this } })' })).toEqual({ kind: 'value', value: '[Object]' })
  })

  it('reports a result over the size limit instead of sending it', async () => {
    expect(await callInPage({ source: '() => \'x\'.repeat(1000001)' })).toEqual({ kind: 'tooLarge', limit: 1000000 })
    expect(await callInPage({ source: '() => Array.from({ length: 100000 }, (_, id) => ({ id, name: \'Ada Lovelace\' }))' }, [], { Array }))
    .toEqual({ kind: 'tooLarge', limit: 1000000 })

    expect(await callInPage({ source: '() => Array.from({ length: 200000 }, () => 123456)' }, [], { Array })).toEqual({ kind: 'tooLarge', limit: 1000000 })
    expect(await callInPage({ source: '() => \'x\'.repeat(1000)' })).toEqual({ kind: 'value', value: 'x'.repeat(1000) })
  })

  it('reports a returned node or list of nodes instead of serializing it', async () => {
    const items = [node('LI'), node('LI')]

    expect(await callInPage({ source: '(els) => els[0]', subject: { kind: 'elements' } }, items)).toEqual({ kind: 'elements' })
    expect(await callInPage({ source: '(els) => els', subject: { kind: 'elements' } }, items)).toEqual({ kind: 'elements' })
    expect(await callInPage({ source: '(els) => ({ jquery: \'3.7.1\', length: 2, 0: els[0], 1: els[1] })', subject: { kind: 'elements' } }, items)).toEqual({ kind: 'elements' })
    expect(await callInPage({ source: '() => []' })).toEqual({ kind: 'value', value: [] })
  })

  it('reports a returned subclass of an element list, such as select.options, as elements', async () => {
    const source = `(els) => {
      class HTMLCollection { get [Symbol.toStringTag] () { return 'HTMLCollection' } }
      class HTMLOptionsCollection extends HTMLCollection { get [Symbol.toStringTag] () { return 'HTMLOptionsCollection' } }
      return Object.assign(new HTMLOptionsCollection(), { 0: els[0], 1: els[1], length: 2 })
    }`

    expect(await callInPage({ source, subject: { kind: 'elements' } }, [node('OPTION'), node('OPTION')], { Symbol, Object })).toEqual({ kind: 'elements' })
  })

  it('serializes a value whose properties throw when read, such as a cross-origin window, instead of reporting a throw', async () => {
    // like a cross-origin window, which allows reading `then`, so it can be awaited
    const source = `() => new Proxy({}, {
      get (target, key) {
        if (key === 'then') return undefined
        throw new Error('SecurityError: Blocked a frame from accessing a cross-origin frame.')
      },
      getPrototypeOf () { return null },
    })`

    expect(await callInPage({ source }, [], { Proxy })).toEqual({ kind: 'value', value: '[Object]' })
  })

  it('reports what the callback throws', async () => {
    const result = await callInPage({ source: '() => { throw new TypeError(\'store is undefined\') }' }, [], { TypeError })

    expect(result).toMatchObject({ kind: 'threw', error: { name: 'TypeError', message: 'store is undefined' } })
  })

  it('resolves a name the callback doesn\'t declare to the page\'s global, not to the call\'s own variables', async () => {
    const globals = { elements: 'page elements', args: 'page args', payload: 'page payload', serialize: 'page serialize' }

    expect(await callInPage({ source: '() => [elements, args, payload, serialize]', args: { id: 7 }, hasArgs: true }, [node('LI')], globals))
    .toEqual({ kind: 'value', value: ['page elements', 'page args', 'page payload', 'page serialize'] })
  })
})

describe('pageCallInterrupted', () => {
  it('reports an unload as a navigation that fails without running the callback again', () => {
    for (const message of [
      'Execution context was destroyed.',
      'Execution context was destroyed, most likely because of a navigation',
      'Inspected target navigated or closed',
      'WebDriver Bidi command "script.callFunction" failed with error: no such frame - DiscardedBrowsingContextError: Actor \'MessageHandlerFrame\' destroyed before query \'MessageHandlerFrameParent:sendCommand\' was resolved',
    ]) {
      expect(pageCallInterrupted(message)).toEqual({
        ok: false,
        navigating: true,
        error: { name: 'Error', message: 'The page unloaded before the callback finished, so it has no result to yield.', retry: false },
      })
    }
  })

  it('reports any other failure without running the callback again', () => {
    expect(pageCallInterrupted('Object reference chain is too long')).toEqual({
      ok: false,
      error: { name: 'Error', message: 'The callback could not run in the page: Object reference chain is too long', retry: false },
    })
  })
})
