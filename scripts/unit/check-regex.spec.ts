import { describe, it, expect } from 'vitest'

const { buildWorstCaseInput, parseRegexArg } = require('../check-regex')

describe('check-regex', () => {
  describe('parseRegexArg', () => {
    it('splits a regex literal into source and flags', () => {
      expect(parseRegexArg('/^\\s+\\S[^\\s:]*:/u')).toStrictEqual({ source: '^\\s+\\S[^\\s:]*:', flags: 'u' })
    })

    it('keeps slashes inside the source', () => {
      expect(parseRegexArg('/^https?:\\/\\/[^/]+/i')).toStrictEqual({ source: '^https?:\\/\\/[^/]+', flags: 'i' })
    })

    it('treats anything else as a bare source', () => {
      expect(parseRegexArg(':(\\d+):(\\d+)\\)?$')).toStrictEqual({ source: ':(\\d+):(\\d+)\\)?$', flags: '' })
    })
  })

  describe('buildWorstCaseInput', () => {
    // recheck 4.6.2's worst-case input for /^\s*(?:at )?.*@?\((.*?):(\d+):(\d+)\)?$/
    const recipe = {
      pumps: [{ prefix: '', pump: ' ', bias: 0 }, { prefix: '', pump: '(', bias: 0 }],
      suffix: ' ',
      base: 1651,
    }

    it('rebuilds recheck\'s own string at its base length', () => {
      expect(buildWorstCaseInput(recipe, 3303)).toBe(`${' '.repeat(1651)}${'('.repeat(1651)} `)
    })

    it('scales to the requested length', () => {
      const str = buildWorstCaseInput(recipe, 50_000)

      expect(str.length).toBeGreaterThanOrEqual(49_998)
      expect(str.length).toBeLessThanOrEqual(50_000)
      expect(str.startsWith(' '.repeat(24_999))).toBe(true)
    })

    it('honours prefixes and bias', () => {
      expect(buildWorstCaseInput({ pumps: [{ prefix: 'x', pump: 'ab', bias: 1 }], suffix: '!' }, 10)).toBe('xabababab!')
    })
  })
})
