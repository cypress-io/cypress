import vm from 'node:vm'
import { describe, it, expect } from 'vitest'
import type { RemotePageCall } from '@packages/types'
import { pageCallDeclaration, pageCallPayload } from '../../../../lib/automation/commands/remote_page_call'

const node = (nodeName: string, props: Record<string, unknown> = {}) => ({ nodeType: 1, nodeName, ...props })

// stands in for the page's main world, where the transports call the declaration with the nodes they resolved
const callInPage = async (page: Partial<RemotePageCall> & Pick<RemotePageCall, 'source'>, nodes: object[] = [], globals: Record<string, unknown> = {}) => {
  const call: RemotePageCall = { args: undefined, hasArgs: false, subject: { kind: 'none' }, ...page }
  const document = { nodeType: 9, nodeName: '#document', title: 'Checkout', defaultView: { name: 'aut', store: { user: { name: 'Ada Lovelace' } } } }
  const context = vm.createContext({ ...globals })
  const fn = vm.runInContext(`(${pageCallDeclaration(call)})`, context)

  return JSON.parse(await fn(pageCallPayload(call), document, ...nodes))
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

  it('revives args the driver tagged', async () => {
    const args = { missing: { __cypressRemote: 'undefined' }, onSave: { __cypressRemote: 'function', name: 'onSave' } }

    expect(await callInPage({ source: '({ missing, onSave }) => [missing === undefined, typeof onSave, onSave.name]', args, hasArgs: true }))
    .toEqual({ kind: 'value', value: [true, 'function', 'onSave'] })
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
