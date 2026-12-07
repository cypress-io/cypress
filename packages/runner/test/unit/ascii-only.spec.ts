import { describe, expect, it } from 'vitest'
import vm from 'vm'
import { toAscii } from '@packages/web-config/ascii-only'

const isAscii = (source: string) => !/[\u0080-\uffff]/.test(source)

const expectSameResultInAscii = (source: string) => {
  const escaped = toAscii(source)

  expect(isAscii(escaped)).toBe(true)
  expect(vm.runInNewContext(escaped)).toEqual(vm.runInNewContext(source))

  return escaped
}

describe('toAscii', () => {
  it('returns ASCII source unchanged', () => {
    const source = `var host = 'example.com' // no escapes needed`

    expect(toAscii(source)).toBe(source)
  })

  it('escapes strings, untagged templates and identifiers', () => {
    expectSameResultInAscii(`var café = 'ẞ 公司 🙂'; var label = "\\é"; [café, label, \`→\${café}←\`]`)
  })

  it('escapes astral characters in identifiers as code points', () => {
    expect(expectSameResultInAscii(`var 𝑥 = 2; 𝑥 * 21`)).toContain('\\u{1D465}')
  })

  it('escapes regular expressions, including identity escapes and astral characters', () => {
    expectSameResultInAscii(`[
      'aẞb'.replace(/ẞ/g, 'ss'),
      /[ẞ…]/.test('…'),
      /[à-ÿ]/.test('é'),
      /\\ẞ/.test('ẞ'),
      /\\\\ẞ/.test('\\\\ẞ'),
      /^🙂$/u.test('🙂'),
      /^[🙂]$/u.test('🙂'),
      /^[🙂]$/v.test('🙂'),
      /^.{2}$/.test('🙂'),
    ]`)
  })

  it('escapes comments and Unicode whitespace between tokens', () => {
    const escaped = expectSameResultInAscii(`/*! © ẞ */\n// “quoted” →\nvar x\u00a0= 1 /* … */\u2028x`)

    expect(escaped).toContain('\\u00A9')
  })

  it('keeps a line terminator in a block comment as a line break for semicolon insertion', () => {
    expect(expectSameResultInAscii(`(function () { return /* \u2028 */ 42 })()`)).toContain('/* \n */')
  })

  it('refuses a tagged template, whose raw text an escape would change', () => {
    expect(() => toAscii('String.raw`ẞ`')).toThrow('tagged template')
  })

  it('escapes the expressions in a tagged template, which leave its raw text unchanged', () => {
    expectSameResultInAscii('String.raw`a${"ẞ"}b`')
  })

  it('refuses a line continuation that ends in a line separator', () => {
    expect(() => {
      toAscii(`'a\\\u2028b'`)
    }).toThrow('line continuation')
  })

  it('reads ES modules', () => {
    const escaped = toAscii(`export const label = 'ẞ'\nexport default /ẞ/u`, 'module')

    expect(isAscii(escaped)).toBe(true)
    expect(escaped).toContain(`export const label = '\\u1E9E'`)
  })
})
