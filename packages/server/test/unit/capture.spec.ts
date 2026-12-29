/* eslint-disable no-console -- the tests capture what `console.log` writes to stdout */
import { Console } from 'node:console'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { MockInstance } from 'vitest'
import * as capture from '../../lib/capture'

describe('lib/capture', () => {
  afterEach(() => {
    return capture.restore()
  })

  describe('process.stdout.write', () => {
    let write: MockInstance<typeof process.stdout.write>
    let captured: ReturnType<typeof capture.stdout>

    beforeEach(() => {
      write = vi.spyOn(process.stdout, 'write')
      vi.stubGlobal('console', new Console({ stdout: process.stdout, stderr: process.stderr }))
      captured = capture.stdout()
    })

    afterEach(() => {
      write.mockRestore()
      vi.unstubAllGlobals()
    })

    it('slurps up stdout', () => {
      console.log('foo')
      console.log('bar')
      process.stdout.write('baz')

      expect(captured.data).toStrictEqual([
        'foo\n',
        'bar\n',
        'baz',
      ])

      expect(captured.toString()).toBe('foo\nbar\nbaz')

      expect(write).toHaveBeenCalledWith('foo\n', expect.any(Function))
      expect(write).toHaveBeenCalledWith('bar\n', expect.any(Function))

      expect(write).toHaveBeenCalledWith('baz')
    })

    it('passes every argument and `this` to the original write and returns its result', () => {
      const callback = () => {}

      write.mockImplementationOnce(() => false)

      expect(process.stdout.write('Downloading Cypress 15.0.0', 'utf8', callback)).toBe(false)

      expect(write).toHaveBeenLastCalledWith('Downloading Cypress 15.0.0', 'utf8', callback)
      expect(write.mock.contexts.at(-1)).toBe(process.stdout)
      expect(captured.data).toStrictEqual(['Downloading Cypress 15.0.0'])
    })
  })

  describe('process.log', () => {
    let log: typeof process.log
    let logStub: ReturnType<typeof vi.fn>
    let captured: ReturnType<typeof capture.stdout>

    beforeEach(() => {
      log = process.log
      logStub = vi.fn()
      process.log = logStub

      captured = capture.stdout()
    })

    afterEach(() => {
      process.log = log
    })

    it('slurps up logs', () => {
      process.log!('foo\n')
      process.log!('bar\n')

      expect(captured.data).toStrictEqual([
        'foo\n',
        'bar\n',
      ])

      expect(captured.toString()).toBe('foo\nbar\n')

      expect(logStub).toHaveBeenCalledWith('foo\n')

      expect(logStub).toHaveBeenCalledWith('bar\n')
    })

    it('passes every argument and `this` to the original log and returns its result', () => {
      logStub.mockReturnValueOnce(true)

      // Electron's process.log takes one string; the extra argument checks the
      // wrapper forwards whatever it is given
      expect(Reflect.apply(process.log!, process, ['Opening Cypress...\n', 'utf8'])).toBe(true)

      expect(logStub).toHaveBeenLastCalledWith('Opening Cypress...\n', 'utf8')
      expect(logStub.mock.contexts.at(-1)).toBe(process)
      expect(captured.data).toStrictEqual(['Opening Cypress...\n'])
    })
  })
})
