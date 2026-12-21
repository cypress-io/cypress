import { describe, expect, it } from 'vitest'
import { describeShape, diffShapes, isCommonJsEntry } from '../check-cjs-exports.mts'

describe('check-cjs-exports', () => {
  describe('describeShape', () => {
    it('records an object export and its sorted keys', () => {
      expect(describeShape({ setupHooks () {}, ROOT_SELECTOR: '[data-cy-root]', getContainerEl () {} })).toEqual({
        type: 'object',
        keys: ['ROOT_SELECTOR', 'getContainerEl', 'setupHooks'],
      })
    })

    it('records a function export and the properties attached to it', () => {
      const preprocessor = Object.assign(() => {}, { defaultOptions: {}, __reset () {}, getFullWebpackOptions () {} })

      expect(describeShape(preprocessor)).toEqual({
        type: 'function',
        keys: ['__reset', 'defaultOptions', 'getFullWebpackOptions'],
      })
    })

    it('leaves out non-enumerable keys such as the __esModule marker', () => {
      const exports = Object.defineProperty({ default: {} }, '__esModule', { value: true })

      expect(describeShape(exports)).toEqual({ type: 'object', keys: ['default'] })
    })

    it('tells null and arrays apart from objects', () => {
      expect(describeShape(null)).toEqual({ type: 'null', keys: [] })
      expect(describeShape(['electron', 'chrome'])).toEqual({ type: 'array', keys: ['0', '1'] })
      expect(describeShape('14.5.0')).toEqual({ type: 'string', keys: [] })
    })
  })

  describe('diffShapes', () => {
    it('reports nothing when the shape is unchanged', () => {
      const shape = { type: 'object', keys: ['getPathToE2E'] }

      expect(diffShapes('@packages/example', shape, { ...shape })).toEqual([])
    })

    it('names the keys a switch from `export =` to `export default` moves', () => {
      expect(diffShapes('@packages/example', { type: 'object', keys: ['getPathToE2E'] }, { type: 'object', keys: ['default'] })).toEqual([
        '@packages/example: export gained keys [default].',
        '@packages/example: export lost keys [getPathToE2E].',
      ])
    })

    it('reports a change of export type', () => {
      expect(diffShapes('@cypress/webpack-preprocessor', { type: 'function', keys: ['__reset'] }, { type: 'object', keys: ['__reset'] })).toEqual([
        '@cypress/webpack-preprocessor: export type changed from function to object.',
      ])
    })

    it('reports a package missing from the snapshot or from the tree', () => {
      expect(diffShapes('@packages/icons', undefined, { type: 'object', keys: ['getPathToIcon'] })).toEqual([
        '@packages/icons: not in the snapshot. Its CommonJS export has type object and keys [getPathToIcon].',
      ])

      expect(diffShapes('@packages/icons', { type: 'object', keys: ['getPathToIcon'] }, undefined)).toEqual([
        '@packages/icons: in the snapshot, but its main entry is no longer CommonJS or the package is gone.',
      ])
    })
  })

  describe('isCommonJsEntry', () => {
    it('treats .cjs files and .js files outside "type": "module" packages as CommonJS', () => {
      expect(isCommonJsEntry('/repo/npm/react/dist/cypress-react.cjs.js', undefined)).toBe(true)
      expect(isCommonJsEntry('/repo/packages/config/cjs/index.js', undefined)).toBe(true)
      expect(isCommonJsEntry('/repo/npm/vite-dev-server/dist/index.js', 'module')).toBe(false)
      expect(isCommonJsEntry('/repo/packages/net-stubbing/lib/server/index.ts', undefined)).toBe(false)
    })
  })
})
