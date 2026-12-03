import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'
import vm from 'vm'

const { toAscii, writeBrowserBundlesAsAscii } = require('../../binary/ascii-browser-bundles')

const evaluate = (source: string) => vm.runInNewContext(source)
const isAscii = (source: string) => !/[\u0080-\uffff]/.test(source)

const expectSameResultInAscii = (source: string) => {
  const escaped = toAscii(source)

  expect(isAscii(escaped)).toBe(true)
  expect(evaluate(escaped)).toEqual(evaluate(source))
}

describe('ascii-browser-bundles', () => {
  describe('toAscii', () => {
    it('escapes strings, templates and identifiers', () => {
      expectSameResultInAscii(`var café = 'ẞ 公司 🙂'; [café, \`→\${café}←\`]`)
    })

    it('refuses a tagged template, whose raw text an escape would change', () => {
      expect(() => toAscii('String.raw`ẞ`')).toThrow('a character outside ASCII is still in the bundle')
    })

    it('escapes regular expressions, including identity escapes and astral characters', () => {
      expectSameResultInAscii(`[
        'aẞb'.replace(/ẞ/g, 'ss'),
        /[ẞ…]/.test('…'),
        /\\ẞ/.test('ẞ'),
        /\\\\ẞ/.test('\\\\ẞ'),
        /^🙂$/u.test('🙂'),
        /^[🙂]$/u.test('🙂'),
        /^.{2}$/.test('🙂'),
      ]`)
    })

    it('escapes comments, including legal comments', () => {
      const escaped = toAscii(`/*! © ẞ */\n// “quoted” →\nvar x = 1 /* … */\nx`)

      expect(isAscii(escaped)).toBe(true)
      expect(escaped).toContain('\\u00A9')
      expect(evaluate(escaped)).toBe(1)
    })

    it('reads ES modules', () => {
      const escaped = toAscii(`export const label = 'ẞ'\nexport default /ẞ/u`, { sourceType: 'module' })

      expect(isAscii(escaped)).toBe(true)
      expect(escaped).toContain('export')
    })
  })

  describe('writeBrowserBundlesAsAscii', () => {
    let appDir: string

    beforeEach(async () => {
      appDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ascii-browser-bundles-'))
    })

    afterEach(async () => {
      await fs.remove(appDir)
    })

    it('rewrites the runner and app bundles and leaves other files alone', async () => {
      const runner = path.join(appDir, 'packages', 'runner', 'dist', 'cypress_runner.js')
      const appChunk = path.join(appDir, 'packages', 'app', 'dist', 'assets', 'index.js')
      const css = path.join(appDir, 'packages', 'app', 'dist', 'assets', 'index.css')

      await fs.outputFile(runner, `window.label = 'ẞ'`)
      await fs.outputFile(appChunk, `export const label = 'ẞ'`)
      await fs.outputFile(css, `.a::before { content: 'ẞ' }`)

      await writeBrowserBundlesAsAscii(appDir)

      expect(await fs.readFile(runner, 'utf8')).toContain('"\\u1E9E"')
      expect(await fs.readFile(appChunk, 'utf8')).toContain('"\\u1E9E"')
      expect(await fs.readFile(css, 'utf8')).toBe(`.a::before { content: 'ẞ' }`)
    })

    it('refuses a bundle with a linked source map, whose columns rewriting it would move', async () => {
      const runner = path.join(appDir, 'packages', 'runner', 'dist', 'cypress_runner.js')

      await fs.outputFile(runner, `window.pattern = /ẞ/\n//# sourceMappingURL=cypress_runner.js.map`)

      await expect(writeBrowserBundlesAsAscii(appDir)).rejects.toThrow('has a source map')
    })
  })
})
