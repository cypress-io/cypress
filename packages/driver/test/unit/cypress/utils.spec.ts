import { spawnSync } from 'child_process'
import { describe, it, expect, vi } from 'vitest'
import $utils from '../../../src/cypress/utils'

describe('driver/src/cypress/utils', () => {
  describe('.decodeBase64Unicode', () => {
    // https://github.com/cypress-io/cypress/issues/35201
    it('decodes a large payload within a capped heap', () => {
      // Runs in a child process so that exhausting the capped heap fails this
      // test with a non-zero exit instead of taking down the test runner. The
      // child receives the decoder as source text, so the decoder must not
      // reference anything outside its own body.
      const script = `
        const decode = ({ ${$utils.decodeBase64Unicode.toString()} }).decodeBase64Unicode
        const json = JSON.stringify({ mappings: 'AAAA;'.repeat(16e6 / 5) })

        process.stdout.write(String(decode(Buffer.from(json).toString('base64')) === json))
      `

      const result = spawnSync(process.execPath, ['--max-old-space-size=256', '-e', script], { encoding: 'utf8' })

      expect(result.signal).toBeNull()
      expect(result.status).toBe(0)
      expect(result.stdout).toBe('true')
    })

    it('decodes characters outside the Basic Multilingual Plane', () => {
      expect($utils.decodeBase64Unicode('eyJzdGF0ZSI6IvCfmYIifQ==')).toBe('{"state":"🙂"}')
    })

    it('throws on input that is not valid UTF-8', () => {
      expect(() => $utils.decodeBase64Unicode('/w==')).toThrow()
    })

    it('keeps a leading byte order mark', () => {
      expect($utils.decodeBase64Unicode('77u/e30=')).toBe('﻿{}')
    })
  })

  describe('.stripCustomProtocol', () => {
    it.each([
      ['webpack://_N_E/./pages/index.cy.js', 'pages/index.cy.js'],
      ['webpack:///./cypress/e2e/spec.cy.js', 'cypress/e2e/spec.cy.js'],
      ['webpack://my-app/./src/a.cy.ts', 'src/a.cy.ts'],
      ['webpack://./src/a.cy.ts', 'src/a.cy.ts'],
    ])('removes the webpack namespace from %s', (filePath, expected) => {
      expect($utils.stripCustomProtocol(filePath)).toBe(expected)
    })

    it.each([
      ['webpack:///../driver/src/cy.ts', '../driver/src/cy.ts'],
      ['webpack://_N_E/../shared/a.js', '_N_E/../shared/a.js'],
      ['cypress:///./cypress/e2e/spec.cy.js', './cypress/e2e/spec.cy.js'],
    ])('only removes the protocol from %s', (filePath, expected) => {
      expect($utils.stripCustomProtocol(filePath)).toBe(expected)
    })
  })

  describe('.monkeypatchBefore', () => {
    const runner = { name: 'mocha runner' }
    const hookFn = () => {}

    it('passes the caller\'s `this` and arguments to both functions when fn returns nothing', () => {
      const origFn = vi.fn(() => 'original result')
      const fn = vi.fn()
      const patched = $utils.monkeypatchBefore(origFn, fn)

      expect(patched.call(runner, 'beforeEach', hookFn)).toBe('original result')

      expect(fn.mock.calls).toEqual([['beforeEach', hookFn]])
      expect(fn.mock.contexts).toEqual([runner])
      expect(origFn.mock.calls).toEqual([['beforeEach', hookFn]])
      expect(origFn.mock.contexts).toEqual([runner])
    })

    it('calls origFn with the arguments fn returns', () => {
      const wrappedHookFn = () => {}
      const origFn = vi.fn()
      const patched = $utils.monkeypatchBefore(origFn, () => ['afterEach', wrappedHookFn])

      patched.call(runner, 'beforeEach', hookFn)

      expect(origFn.mock.calls).toEqual([['afterEach', wrappedHookFn]])
      expect(origFn.mock.contexts).toEqual([runner])
    })

    it('calls origFn with no arguments when called with none', () => {
      const origFn = vi.fn()

      $utils.monkeypatchBefore(origFn, () => {}).call(runner)

      expect(origFn.mock.calls).toEqual([[]])
    })
  })

  describe('.monkeypatchBeforeAsync', () => {
    const runnable = { title: 'logs in with a saved session' }
    const done = () => {}

    it('passes the caller\'s `this` and arguments to both functions when fn resolves to nothing', async () => {
      const origFn = vi.fn(() => 'original result')
      const fn = vi.fn(async () => undefined)
      const patched = $utils.monkeypatchBeforeAsync(origFn, fn)

      await expect(patched.call(runnable, done)).resolves.toBe('original result')

      expect(fn.mock.calls).toEqual([[done]])
      expect(fn.mock.contexts).toEqual([runnable])
      expect(origFn.mock.calls).toEqual([[done]])
      expect(origFn.mock.contexts).toEqual([runnable])
    })

    it('calls origFn with the arguments fn resolves to', async () => {
      const wrappedDone = () => {}
      const origFn = vi.fn()
      const patched = $utils.monkeypatchBeforeAsync(origFn, async () => [wrappedDone])

      await patched.call(runnable, done)

      expect(origFn.mock.calls).toEqual([[wrappedDone]])
      expect(origFn.mock.contexts).toEqual([runnable])
    })

    it('calls origFn with no arguments when called with none', async () => {
      const origFn = vi.fn()

      await $utils.monkeypatchBeforeAsync(origFn, async () => undefined).call(runnable)

      expect(origFn.mock.calls).toEqual([[]])
    })
  })
})
