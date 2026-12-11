/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest'
import { createRetriedCall } from '../../../../src/cy/remote'

// lets the call's promise settle, as the AUT answering between two retries does
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('createRetriedCall', () => {
  it('waits for the AUT on the first attempt, then yields what the call resolved with', async () => {
    const retried = createRetriedCall<string>('evaluate')
    const start = vi.fn(() => Promise.resolve('Ada Lovelace'))

    expect(() => retried(start)).toThrow('`cy.evaluate()` is waiting for the AUT to answer.')
    await settle()

    expect(retried(start)).toBe('Ada Lovelace')
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('doesn\'t start another call while one is pending', async () => {
    const retried = createRetriedCall<string>('evaluate')
    const start = vi.fn(() => new Promise<string>(() => {}))

    for (let attempt = 0; attempt < 5; attempt++) {
      expect(() => retried(start)).toThrow('is waiting for the AUT to answer')
      await settle()
    }

    expect(start).toHaveBeenCalledTimes(1)
  })

  it('starts the next call only once a retry has seen the last result', async () => {
    const retried = createRetriedCall<number>('evaluate')
    let calls = 0
    const start = vi.fn(() => Promise.resolve(++calls))

    expect(() => retried(start)).toThrow('is waiting for the AUT to answer')
    await settle()

    // this retry sees the first result, so it doesn't start a call
    expect(retried(start)).toBe(1)
    expect(start).toHaveBeenCalledTimes(1)

    // an assertion that failed on that result retries, which starts the next call
    expect(retried(start)).toBe(1)
    expect(start).toHaveBeenCalledTimes(2)
    await settle()

    expect(retried(start)).toBe(2)
  })

  it('throws what the call rejected with until a later call resolves', async () => {
    const retried = createRetriedCall<string>('evaluate')
    const start = vi.fn()
    .mockImplementationOnce(() => Promise.reject(new TypeError('store is undefined')))
    .mockImplementationOnce(() => Promise.resolve('Ada Lovelace'))

    expect(() => retried(start)).toThrow('is waiting for the AUT to answer')
    await settle()

    expect(() => retried(start)).toThrow('store is undefined')
    // starts the next call, and throws the last error until it settles
    expect(() => retried(start)).toThrow('store is undefined')
    await settle()

    expect(retried(start)).toBe('Ada Lovelace')
    expect(start).toHaveBeenCalledTimes(2)
  })

  it('fails the attempt when start throws, and starts a call on the next attempt', async () => {
    const retried = createRetriedCall<string>('evaluate')
    const start = vi.fn()
    .mockImplementationOnce(() => {
      throw new Error('The subject is not in the AUT')
    })
    .mockReturnValueOnce(Promise.resolve('Ada Lovelace'))

    expect(() => retried(start)).toThrow('The subject is not in the AUT')
    expect(() => retried(start)).toThrow('is waiting for the AUT to answer')
    await settle()

    expect(retried(start)).toBe('Ada Lovelace')
    expect(start).toHaveBeenCalledTimes(2)
  })
})
