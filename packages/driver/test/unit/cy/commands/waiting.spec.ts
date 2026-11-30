import { describe, it, expect } from 'vitest'
import { ordinal } from '../../../../src/cy/commands/waiting'

describe('cy/commands/waiting', () => {
  describe('ordinal', () => {
    it.each([
      [0, '0th'],
      [1, '1st'],
      [2, '2nd'],
      [3, '3rd'],
      [4, '4th'],
      [11, '11th'],
      [12, '12th'],
      [13, '13th'],
      [21, '21st'],
      [22, '22nd'],
      [23, '23rd'],
      [101, '101st'],
      [111, '111th'],
      [112, '112th'],
      [1001, '1001st'],
    ])('formats %i as %s', (num, expected) => {
      expect(ordinal(num)).toBe(expected)
    })
  })
})
