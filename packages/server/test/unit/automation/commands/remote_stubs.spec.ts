import { describe, it, expect, vi, beforeEach } from 'vitest'
import vm from 'vm'
import { AUT_FRAME_NAME_IDENTIFIER, type RemoteStubSpec } from '@packages/types'
import { RESTORE_STUBS_SOURCE, RemoteStubs, installStubsSource, serializerSource } from '../../../../lib/automation/commands/remote_stubs'

const createWindow = () => {
  const sent: string[] = []
  const win = vm.createContext({ send: (payload: string) => sent.push(payload) })

  vm.runInContext(`
    globalThis.window = globalThis
    window.name = '${AUT_FRAME_NAME_IDENTIFIER}'
    window.location = { protocol: 'http:' }
    window.app = { greet: (name) => 'hello ' + name, calls: 0 }
  `, win)

  return {
    win,
    calls: () => sent.map((payload) => JSON.parse(payload)),
    // returns what the current document couldn't install
    install: (specs: RemoteStubSpec[]) => JSON.parse(vm.runInContext(`(${installStubsSource(specs)})(send)`, win)),
    preload: (specs: RemoteStubSpec[]) => vm.runInContext(`(${installStubsSource(specs, { autOnly: true })})(send)`, win),
    run: (code: string) => vm.runInContext(code, win),
  }
}

const spec = (overrides: Partial<RemoteStubSpec> = {}): RemoteStubSpec => {
  return { id: 'stub-1', type: 'stub', path: ['app', 'greet'], behaviors: [], ...overrides }
}

describe('serializerSource', () => {
  const serializer = (options: Parameters<typeof serializerSource>[0]) => vm.runInNewContext(`(${serializerSource(options)})`, { JSON, Object, Array, Number, String, Error })
  const order = { id: 7, customer: 'Ada Lovelace', coupon: undefined, total: 12.5, paid: false, items: [{ sku: 'ESP-1', quantity: 2 }, null], notes: {}, tags: [] }

  it('counts the JSON\'s own length, so a value exactly at maxSize is kept', () => {
    const length = JSON.stringify(serializer({ toJSON: true })(order)).length

    expect(serializer({ toJSON: true, maxSize: length })(order)).toEqual(serializer({ toJSON: true })(order))
    expect(() => serializer({ toJSON: true, maxSize: length - 1 })(order)).toThrow(expect.objectContaining({ __cypressTooLarge: true }))
  })

  it('stops walking once a list of small values passes maxSize', () => {
    const missing = Array.from({ length: 900000 })

    expect(() => serializer({ maxSize: 1000000 })(missing)).toThrow(expect.objectContaining({ __cypressTooLarge: true }))
  })
})

describe('remote stubs', () => {
  describe('installStubsSource', () => {
    it('stubs a method and reports each call', () => {
      const page = createWindow()

      page.install([spec({ behaviors: [{ kind: 'returns', value: 'stubbed' }] })])

      expect(page.run('app.greet(\'ada\')')).toEqual('stubbed')
      expect(page.calls()).toEqual([{ id: 'stub-1', args: ['ada'], returned: 'stubbed' }])
    })

    it('records an argument whose getter throws as an unreadable object', () => {
      const page = createWindow()

      page.install([spec({ behaviors: [{ kind: 'returns', value: 'stubbed' }] })])
      page.run('app.greet({ name: \'Ada Lovelace\', get email () { throw new Error(\'not loaded\') } })')

      expect(page.calls()).toEqual([{ id: 'stub-1', args: ['[Object]'], returned: 'stubbed' }])
    })

    it('calls through for a spy', () => {
      const page = createWindow()

      page.install([spec({ type: 'spy' })])

      expect(page.run('app.greet(\'ada\')')).toEqual('hello ada')
      expect(page.calls()).toEqual([{ id: 'stub-1', args: ['ada'], returned: 'hello ada' }])
    })

    it('prefers a behavior for matching arguments and runs a fake in the page', () => {
      const page = createWindow()

      page.install([spec({
        behaviors: [
          { kind: 'callsFake', source: '(name) => name.toUpperCase()' },
          { kind: 'returns', value: 'just for bob', args: ['bob'] },
        ],
      })])

      expect(page.run('[app.greet(\'ada\'), app.greet(\'bob\')]')).toEqual(['ADA', 'just for bob'])
    })

    it('throws, resolves and tags values JSON can\'t carry', async () => {
      const page = createWindow()

      page.install([spec({ behaviors: [{ kind: 'throws', error: { name: 'TypeError', message: 'nope' } }] })])

      expect(() => page.run('app.greet(undefined, () => {})')).toThrow('nope')
      expect(page.calls()[0].args).toEqual([{ __cypressRemote: 'undefined' }, { __cypressRemote: 'function', name: '' }])

      page.install([spec({ behaviors: [{ kind: 'resolves', value: 3 }] })])

      await expect(page.run('app.greet()')).resolves.toEqual(3)
    })

    it('updates the behaviors of a stub it already installed, and restores the original', () => {
      const page = createWindow()

      page.install([spec({ behaviors: [{ kind: 'returns', value: 'first' }] })])
      page.install([spec({ behaviors: [{ kind: 'returns', value: 'second' }] })])

      expect(page.run('app.greet(\'ada\')')).toEqual('second')

      page.run(`(${RESTORE_STUBS_SOURCE})()`)

      expect(page.run('app.greet(\'ada\')')).toEqual('hello ada')
    })

    it('reports an owner or method the current document doesn\'t have, without stubbing it', () => {
      const page = createWindow()

      expect(page.install([
        spec({ id: 'stub-1', path: ['analytics', 'track'] }),
        spec({ id: 'stub-2', path: ['app', 'api', 'save'] }),
        spec({ id: 'stub-3', path: ['app', 'greeet'] }),
      ])).toEqual([
        { id: 'stub-1', missing: 'owner', path: 'analytics' },
        { id: 'stub-2', missing: 'owner', path: 'app.api' },
        { id: 'stub-3', missing: 'method', path: 'app.greeet' },
      ])

      expect(page.run('[window.analytics, \'greeet\' in app]')).toEqual([undefined, false])
    })

    it('reports nothing in a blank document, which the preload script replaces', () => {
      const page = createWindow()

      page.run('window.location = { protocol: \'about:\' }')

      expect(page.install([spec({ path: ['analytics', 'track'] })])).toEqual([])
    })

    it('defines an assigned stub even when the window has no such method', () => {
      const page = createWindow()

      expect(page.install([spec({ path: ['ga'], assigned: true, behaviors: [{ kind: 'returns', value: 'tracked' }] })])).toEqual([])
      expect(page.run('ga(\'send\', \'pageview\')')).toEqual('tracked')
      expect(page.calls()).toEqual([{ id: 'stub-1', args: ['send', 'pageview'], returned: 'tracked' }])
    })

    it('stubs an object the page creates after the preload script, and again each time it\'s replaced', () => {
      const page = createWindow()

      page.preload([spec({ path: ['analytics', 'track'], behaviors: [{ kind: 'returns', value: 'stubbed' }] })])
      page.run('window.analytics = []')

      expect(page.run('analytics.track(\'signup\')')).toEqual('stubbed')

      page.run('window.analytics = { track: () => \'real\' }')

      expect(page.run('analytics.track(\'purchase\')')).toEqual('stubbed')
      expect(page.calls().map(({ args }) => args)).toEqual([['signup'], ['purchase']])
    })

    it('traps each level of a deeper path the page creates', () => {
      const page = createWindow()

      page.preload([spec({ path: ['shop', 'api', 'save'], behaviors: [{ kind: 'returns', value: 'saved' }] })])
      page.run('window.shop = {}; shop.api = { save: () => \'real\' }')

      expect(page.run('shop.api.save()')).toEqual('saved')
    })

    it('updates a stub still waiting for its object without reporting it missing', () => {
      const page = createWindow()

      page.preload([spec({ path: ['analytics', 'track'] })])

      expect(page.install([spec({ path: ['analytics', 'track'], behaviors: [{ kind: 'returns', value: 'updated' }] })])).toEqual([])

      page.run('window.analytics = { track: () => \'real\' }')

      expect(page.run('analytics.track()')).toEqual('updated')
    })

    it('reports a fake that reads a name the page doesn\'t have, and returns undefined to the page', () => {
      const page = createWindow()

      page.install([spec({ behaviors: [{ kind: 'callsFake', source: '() => fixture.user' }] })])

      expect(page.run('app.greet(\'ada\')')).toBeUndefined()
      expect(page.calls()).toEqual([{
        id: 'stub-1',
        args: ['ada'],
        returned: { __cypressRemote: 'undefined' },
        fakeError: expect.objectContaining({ name: 'ReferenceError', message: 'fixture is not defined' }),
      }])
    })

    it('reports a ReferenceError an async fake rejects with, and resolves undefined for the page', async () => {
      const page = createWindow()

      page.install([spec({ behaviors: [{ kind: 'callsFake', source: 'async () => fixture.user' }] })])

      await expect(page.run('app.greet(\'ada\')')).resolves.toBeUndefined()
      expect(page.calls()).toEqual([
        { id: 'stub-1', args: ['ada'], returned: '[Promise]' },
        { id: 'stub-1', fakeError: expect.objectContaining({ name: 'ReferenceError', message: 'fixture is not defined' }) },
      ])
    })

    it('passes any other rejection from an async fake on to the page', async () => {
      const page = createWindow()

      page.install([spec({ behaviors: [{ kind: 'callsFake', source: 'async () => { throw new Error(\'network down\') }' }] })])

      await expect(page.run('app.greet()')).rejects.toThrow('network down')
      expect(page.calls().filter((call) => call.fakeError)).toEqual([])
    })

    it('restores what an assigned stub replaced, or removes the property it added', () => {
      const page = createWindow()

      page.install([
        spec({ id: 'stub-1', path: ['app', 'greet'], assigned: true }),
        spec({ id: 'stub-2', path: ['ga'], assigned: true }),
      ])

      page.run(`(${RESTORE_STUBS_SOURCE})()`)

      expect(page.run('[app.greet(\'ada\'), \'ga\' in window]')).toEqual(['hello ada', false])
    })

    it('returns a thenable that isn\'t a promise as it is', () => {
      const page = createWindow()

      page.run('window.thenable = { then () { window.thenCalled = true }, id: 8 }')
      page.install([spec({ behaviors: [{ kind: 'callsFake', source: '() => window.thenable' }] })])

      expect(page.run('[app.greet() === window.thenable, window.thenCalled]')).toEqual([true, undefined])
    })

    it('rethrows any other error a fake throws', () => {
      const page = createWindow()

      page.install([spec({ behaviors: [{ kind: 'callsFake', source: '() => { throw new TypeError(\'bad input\') }' }] })])

      expect(() => page.run('app.greet()')).toThrow('bad input')
      expect(page.calls()[0].fakeError).toBeUndefined()
    })

    it('turns a trap back into a plain property on restore', () => {
      const page = createWindow()

      page.preload([spec({ path: ['analytics', 'track'] })])
      page.run('window.analytics = { track: () => \'real\' }')
      page.run(`(${RESTORE_STUBS_SOURCE})()`)

      expect(page.run('[analytics.track(), Object.getOwnPropertyDescriptor(window, \'analytics\').writable]')).toEqual(['real', true])
    })
  })

  describe('RemoteStubs', () => {
    let transport: { remove: ReturnType<typeof vi.fn>, addPreloadScript: ReturnType<typeof vi.fn>, callInAut: ReturnType<typeof vi.fn> }
    let stubs: RemoteStubs

    beforeEach(() => {
      const remove = vi.fn().mockResolvedValue(undefined)

      transport = { remove, addPreloadScript: vi.fn().mockResolvedValue(remove), callInAut: vi.fn().mockResolvedValue(undefined) }
      stubs = new RemoteStubs(transport)
    })

    it('keeps every stub in one preload script and applies the change to the current document', async () => {
      const first = spec()
      const second = spec({ id: 'stub-2', path: ['open'] })

      await stubs.add(first)
      await stubs.add(second)

      expect(transport.remove).toHaveBeenCalledOnce()
      expect(transport.addPreloadScript).toHaveBeenLastCalledWith(installStubsSource([first, second], { autOnly: true }))
      expect(transport.callInAut).toHaveBeenLastCalledWith(installStubsSource([second]))
    })

    it('applies updates in the order they arrive, even when there is no document', async () => {
      transport.callInAut.mockRejectedValue(new Error('no AUT'))

      const added = stubs.add(spec())
      const updated = stubs.update({ id: 'stub-1', behaviors: [{ kind: 'returns', value: 1 }] })

      await Promise.all([added, updated])

      expect(transport.addPreloadScript).toHaveBeenLastCalledWith(installStubsSource([spec({ behaviors: [{ kind: 'returns', value: 1 }] })], { autOnly: true }))
    })

    it('resolves with what the current document lacks for the stub, so the driver can report it', async () => {
      transport.callInAut.mockResolvedValue(JSON.stringify([{ id: 'stub-1', missing: 'owner', path: 'analytics' }]))

      await expect(stubs.add(spec({ path: ['analytics', 'track'] }))).resolves.toEqual({ missing: 'owner', path: 'analytics' })
      await expect(stubs.update({ id: 'stub-1', behaviors: [] })).resolves.toEqual({ missing: 'owner', path: 'analytics' })
    })

    it('resolves with nothing when the stub is installed', async () => {
      transport.callInAut.mockResolvedValue('[]')

      await expect(stubs.add(spec())).resolves.toBeUndefined()
    })

    it('removes the preload script and restores the document on reset', async () => {
      await stubs.add(spec())
      await stubs.reset()

      expect(transport.remove).toHaveBeenCalledOnce()
      expect(transport.callInAut).toHaveBeenLastCalledWith(RESTORE_STUBS_SOURCE)
    })
  })
})
