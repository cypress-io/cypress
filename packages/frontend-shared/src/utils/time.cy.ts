import { getTimeAgo } from './time'

const NOW = Date.parse('2026-06-15T12:00:00.000Z')

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const cases: [offsetMs: number, past: string, future: string][] = [
  [1 * SECOND, 'just now', 'in a moment'],
  [29 * SECOND, 'just now', 'in a moment'],
  [29.999 * SECOND, 'just now', 'in a moment'],
  [30 * SECOND, '1 minute ago', 'in 1 minute'],
  [89 * SECOND, '1 minute ago', 'in 1 minute'],
  [90 * SECOND, '2 minutes ago', 'in 2 minutes'],
  [59 * MINUTE + 29 * SECOND, '59 minutes ago', 'in 59 minutes'],
  [59 * MINUTE + 30 * SECOND, '1 hour ago', 'in 1 hour'],
  [23 * HOUR + 29 * MINUTE, '23 hours ago', 'in 23 hours'],
  [23 * HOUR + 30 * MINUTE, '1 day ago', 'in 1 day'],
  [36 * HOUR, '2 days ago', 'in 2 days'],
  [6 * DAY + 11 * HOUR, '6 days ago', 'in 6 days'],
  [6 * DAY + 12 * HOUR, '1 week ago', 'in 1 week'],
  [10 * DAY, '1 week ago', 'in 1 week'],
  [26 * DAY, '4 weeks ago', 'in 4 weeks'],
  [27 * DAY, '1 month ago', 'in 1 month'],
  [45 * DAY, '1 month ago', 'in 1 month'],
  [350 * DAY, '11 months ago', 'in 11 months'],
  [351 * DAY, '1 year ago', 'in 1 year'],
  [400 * DAY, '1 year ago', 'in 1 year'],
  [3 * 365.25 * DAY, '3 years ago', 'in 3 years'],
]

describe('getTimeAgo', () => {
  beforeEach(() => {
    cy.clock(NOW, ['Date'])
  })

  it('formats the current moment as "just now"', () => {
    expect(getTimeAgo(new Date(NOW).toISOString())).to.equal('just now')
  })

  for (const [offsetMs, past, future] of cases) {
    it(`formats ${offsetMs}ms ago as "${past}"`, () => {
      expect(getTimeAgo(new Date(NOW - offsetMs).toISOString())).to.equal(past)
    })

    it(`formats ${offsetMs}ms from now as "${future}"`, () => {
      expect(getTimeAgo(new Date(NOW + offsetMs).toISOString())).to.equal(future)
    })
  }
})
