import { randomId } from './randomId'

describe('randomId', () => {
  it('returns 21 URL-safe characters', () => {
    expect(randomId()).to.match(/^[\w-]{21}$/)
  })

  it('returns a different id on each call', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => randomId()))

    expect(ids.size).to.equal(1000)
  })
})
