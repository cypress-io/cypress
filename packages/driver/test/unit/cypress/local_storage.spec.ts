/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import $LocalStorage from '../../../src/cypress/local_storage'

describe('src/cypress/local_storage', () => {
  describe('.clear', () => {
    beforeEach(() => {
      localStorage.clear()
      $LocalStorage.setStorages(localStorage, null)
    })

    afterEach(() => {
      $LocalStorage.unsetStorages()
      localStorage.clear()
    })

    beforeEach(() => {
      localStorage.setItem('debug', 'cypress:*')
      localStorage.setItem('app:debugMode', 'true')
      localStorage.setItem('authToken', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c3JfOGYzYTJjNzEiLCJlbWFpbCI6ImphbmUuZG9lQGV4YW1wbGUuY29tIiwiaWF0IjoxNzYzNjgzMjAwfQ.JaVsgIApSBU0bEGfl0rHAJoU2ao8VW3nks_QEma_Y50')
      localStorage.setItem('DEBUG', 'express:*')
    })

    it('removes every item, including those whose key mentions debug', () => {
      $LocalStorage.clear([])

      expect(Object.keys(localStorage)).toEqual([])
    })

    it('removes the debug item when it is named', () => {
      $LocalStorage.clear('debug')

      expect(Object.keys(localStorage).sort()).toEqual(['DEBUG', 'app:debugMode', 'authToken'])
    })

    it('removes every item a RegExp matches', () => {
      $LocalStorage.clear(/debug/i)

      expect(Object.keys(localStorage)).toEqual(['authToken'])
    })
  })
})
