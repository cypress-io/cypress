import { describe, it, expect, vi, afterEach } from 'vitest'
import { uuidv4 } from '../lib/client/cdp-browser'

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('uuidv4', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('returns an RFC 4122 version 4 UUID', () => {
    for (let i = 0; i < 100; i++) {
      expect(uuidv4()).toMatch(UUID_V4)
    }
  })

  it('sets the version and variant bits whatever the random bytes are', () => {
    vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => (array as Uint8Array).fill(0xff))
    expect(uuidv4()).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff')

    vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => (array as Uint8Array).fill(0x00))
    expect(uuidv4()).toBe('00000000-0000-4000-8000-000000000000')
  })

  it('does not depend on crypto.randomUUID, which is missing outside secure contexts', () => {
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
      throw new Error('crypto.randomUUID is not available in an insecure context')
    })

    expect(uuidv4()).toMatch(UUID_V4)
  })

  it('returns a different id on each call', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => uuidv4()))

    expect(ids.size).toBe(1000)
  })
})
