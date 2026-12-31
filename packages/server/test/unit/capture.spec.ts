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

  describe('.redirect', () => {
    let write: MockInstance<typeof process.stdout.write>
    let captured: ReturnType<typeof capture.stdout>

    beforeEach(() => {
      write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
      vi.stubGlobal('console', new Console({ stdout: process.stdout, stderr: process.stderr }))
      captured = capture.stdout()
    })

    afterEach(() => {
      write.mockRestore()
      vi.unstubAllGlobals()
    })

    it('sends what the redirected work prints to its buffer, and nothing to the capture or the terminal', async () => {
      const output = new capture.OutputBuffer()

      await capture.redirect(output, async () => {
        console.log('  (Uploaded Cloud Artifacts: login.cy.ts)')
        await new Promise((resolve) => setTimeout(resolve, 5))
        process.stdout.write('  - Video - Done Uploading 1.2 MB in 391ms 1/1\n')
      })

      expect(output.toString()).toBe('  (Uploaded Cloud Artifacts: login.cy.ts)\n  - Video - Done Uploading 1.2 MB in 391ms 1/1\n')
      expect(captured.data).toStrictEqual([])
      expect(write).not.toHaveBeenCalled()
    })

    it('keeps output that is printed alongside the redirected work in the capture', async () => {
      const output = new capture.OutputBuffer()
      let finishUpload: () => void = () => {}

      const job = capture.redirect(output, async () => {
        await new Promise<void>((resolve) => finishUpload = resolve)
        process.stdout.write('  - Screenshot - Done Uploading 48 kB in 162ms 1/1\n')
      })

      process.stdout.write('  Running:  checkout.cy.ts\n')
      finishUpload()
      await job

      expect(captured.data).toStrictEqual(['  Running:  checkout.cy.ts\n'])
      expect(output.toString()).toBe('  - Screenshot - Done Uploading 48 kB in 162ms 1/1\n')
    })

    it('calls back a redirected write with a callback', async () => {
      const callback = vi.fn()

      capture.redirect(new capture.OutputBuffer(), () => {
        expect(process.stdout.write('  - Test Replay - Done Uploading 3.4 MB in 1.2s 1/1\n', callback)).toBe(true)
      })

      await new Promise((resolve) => process.nextTick(resolve))

      expect(callback).toHaveBeenCalledOnce()
    })

    it('stops redirecting once the buffer is closed', () => {
      const output = new capture.OutputBuffer()

      capture.redirect(output, () => {
        process.stdout.write('  - Video - Failed Uploading after 30s 1/1\n')
        output.close()
        process.stdout.write('Warning: We encountered an error while confirming the upload of artifacts.\n')
      })

      expect(output.toString()).toBe('  - Video - Failed Uploading after 30s 1/1\n')
      expect(captured.data).toStrictEqual(['Warning: We encountered an error while confirming the upload of artifacts.\n'])
    })

    it('redirects process.log', () => {
      const log = process.log
      const logStub = vi.fn()

      process.log = logStub
      capture.stdout()

      const output = new capture.OutputBuffer()

      capture.redirect(output, () => {
        process.log!('  (Uploaded Cloud Artifacts: login.cy.ts)\n')
      })

      process.log = log

      expect(output.toString()).toBe('  (Uploaded Cloud Artifacts: login.cy.ts)\n')
      expect(logStub).not.toHaveBeenCalled()
    })
  })

  describe('.writeToTerminal', () => {
    it('writes with the original write, so an active capture does not see it', async () => {
      vi.resetModules()

      const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
      const freshCapture = await import('../../lib/capture')
      const captured = freshCapture.stdout()

      freshCapture.writeToTerminal('  (Uploaded Cloud Artifacts: login.cy.ts)\n')

      expect(write).toHaveBeenCalledExactlyOnceWith('  (Uploaded Cloud Artifacts: login.cy.ts)\n')
      expect(write.mock.contexts[0]).toBe(process.stdout)
      expect(captured.data).toStrictEqual([])

      freshCapture.restore()
      write.mockRestore()
    })
  })
})
