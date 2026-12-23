import { describe, expect, it } from 'vitest'
import { errorMessage } from '../../../lib/util/error_message'

describe('errorMessage', () => {
  it('returns the message of an error', () => {
    expect(errorMessage(new TypeError('Invalid InterceptionId.'))).toBe('Invalid InterceptionId.')
  })

  it.each([
    ['Target closed', 'Target closed'],
    [undefined, 'undefined'],
    [null, 'null'],
  ])('converts a thrown %s to a string', (thrown, message) => {
    expect(errorMessage(thrown)).toBe(message)
  })
})
