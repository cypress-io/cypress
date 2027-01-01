import { describe, expect, it, vi } from 'vitest'
import { GlobalPubSub } from '../../src/globalPubSub'

describe('GlobalPubSub#emitThen', () => {
  it('waits for every listener, including the async ones', async () => {
    const pubSub = new GlobalPubSub()
    const order: string[] = []

    pubSub.on('test:cleanup', () => {
      order.push('sync listener')
    })

    pubSub.on('test:cleanup', async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
      order.push('async listener')
    })

    await pubSub.emitThen('test:cleanup')

    expect(order).toEqual(['sync listener', 'async listener'])
  })

  it('removes a `once` listener after calling it, as emit does', async () => {
    const pubSub = new GlobalPubSub()
    const listener = vi.fn()

    pubSub.once('test:cleanup', listener)

    await pubSub.emitThen('test:cleanup')
    await pubSub.emitThen('test:cleanup')

    expect(listener).toHaveBeenCalledTimes(1)
    expect(pubSub.listenerCount('test:cleanup')).toBe(0)
  })
})
