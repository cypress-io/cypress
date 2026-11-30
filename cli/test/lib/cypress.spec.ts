import { vi, beforeEach, describe, it, expect } from 'vitest'
import os from 'os'
import path from 'path'
import fs from 'fs-extra'
import open from '../../lib/exec/open'
import run from '../../lib/exec/run'
import * as cypress from '../../lib/cypress'

vi.mock('fs-extra', async (importActual) => {
  const actual = await importActual()

  return {
    // @ts-expect-error - importActual returns unknown, which cannot be spread
    ...actual,
    default: {
      // @ts-expect-error - importActual returns unknown, so .default is untyped
      ...actual.default,
      readJson: vi.fn(),
      // `promises` is a non-enumerable getter on fs-extra, so the spread above drops it
      promises: {
        // @ts-expect-error - importActual returns unknown, so .default is untyped
        ...actual.default.promises,
        mkdtemp: vi.fn(),
        writeFile: vi.fn(),
        rm: vi.fn(),
      },
    },
  }
})

vi.mock('../../lib/exec/open', async (importActual) => {
  const actual = await importActual()

  return {
    // @ts-expect-error - importActual returns unknown, which cannot be spread
    ...actual,
    default: {
      // @ts-expect-error - importActual returns unknown, so .default is untyped
      ...actual.default,
      start: vi.fn(),
    },
  }
})

vi.mock('../../lib/exec/run', async (importActual) => {
  const actual = await importActual()

  return {
    // @ts-expect-error - importActual returns unknown, which cannot be spread
    ...actual,
    default: {
      // @ts-expect-error - importActual returns unknown, so .default is untyped
      ...actual.default,
      start: vi.fn(),
    },
  }
})

describe('cypress', function () {
  const tmpDir = path.join(path.sep, 'mock-tmp')
  const outputDir = path.join(tmpDir, 'cypress-run-a1b2c3')
  const outputPath = path.join(outputDir, 'results.json')

  beforeEach(function () {
    vi.unstubAllEnvs()
    vi.resetModules()
    vi.restoreAllMocks()
    vi.clearAllMocks()

    vi.spyOn(os, 'tmpdir').mockReturnValue(tmpDir)
    vi.mocked(fs.promises.mkdtemp).mockResolvedValue(outputDir)
    vi.mocked(fs.promises.writeFile).mockResolvedValue(undefined)
    vi.mocked(fs.promises.rm).mockResolvedValue(undefined)
  })

  describe('.open', function () {
    it('calls open#start, passing in options', async function () {
      await cypress.open({ foo: 'foo' })

      expect(open.start).toHaveBeenCalledWith({ foo: 'foo' })
    })

    it('normalizes config object', async () => {
      const config = {
        pageLoadTime: 10000,
        watchForFileChanges: false,
      }

      await cypress.open({ config })

      expect(open.start).toHaveBeenCalledWith({ config: JSON.stringify(config) })
    })
  })

  describe('.run fails to write results file', function () {
    it('resolves with error object', async function () {
      vi.mocked(run.start).mockResolvedValue(2)

      vi.mocked(fs.readJson).mockImplementation(async (args) => {
        if (args === outputPath) {
          return Promise.resolve(undefined)
        }

        return Promise.reject(new Error('readJson not expected to fall through to this point'))
      })

      const results = await cypress.run()

      expect(results).toEqual({
        status: 'failed',
        failures: 2,
        message: 'Could not find Cypress test run results',
      })

      expect(fs.promises.rm).toHaveBeenCalledWith(outputDir, { recursive: true, force: true })
    })
  })

  describe('.run', function () {
    beforeEach(async function () {
      vi.mocked(run.start).mockResolvedValue(undefined)

      vi.mocked(fs.readJson).mockImplementation(async (args) => {
        if (args === outputPath) {
          return Promise.resolve({
            code: 0,
            failingTests: [],
          })
        }

        return Promise.reject(new Error('readJson not expected to fall through to this point'))
      })
    })

    it('calls run#start, passing in options', async () => {
      await cypress.run({ spec: 'foo', autoCancelAfterFailures: 4 })

      expect(run.start).toHaveBeenCalledWith({
        outputPath,
        spec: 'foo',
        autoCancelAfterFailures: 4,
      })
    })

    it('calls run#start, passing in autoCancelAfterFailures false', async () => {
      await cypress.run({ autoCancelAfterFailures: false })

      expect(run.start).toHaveBeenCalledWith({
        outputPath,
        autoCancelAfterFailures: false,
      })
    })

    it('calls run#start, passing in autoCancelAfterFailures 0', async () => {
      await cypress.run({ autoCancelAfterFailures: 0 })

      expect(run.start).toHaveBeenCalledWith({
        outputPath,
        autoCancelAfterFailures: 0,
      })
    })

    it('normalizes config object', async () => {
      const config = {
        pageLoadTime: 10000,
        watchForFileChanges: false,
      }

      await cypress.run({ config })

      expect(run.start).toHaveBeenCalledWith({
        outputPath,
        config: JSON.stringify(config),
      })
    })

    it('normalizes env option if passed an object', async () => {
      const env = { foo: 'bar', another: 'one' }

      await cypress.run({ env })

      expect(run.start).toHaveBeenCalledWith({
        outputPath,
        env: JSON.stringify(env),
      })
    })

    it('creates an empty results file in a new temp directory and passes it to run#start', async () => {
      await cypress.run()

      expect(fs.promises.mkdtemp).toHaveBeenCalledWith(path.join(tmpDir, 'cypress-run-'))
      expect(fs.promises.writeFile).toHaveBeenCalledWith(outputPath, '')
      expect(vi.mocked(fs.promises.writeFile).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(run.start).mock.invocationCallOrder[0])

      expect(run.start).toHaveBeenCalledWith(expect.objectContaining({
        outputPath,
      }))
    })

    it('resolves with contents of tmp file', async () => {
      const results = await cypress.run()

      expect(results).toMatchSnapshot()
    })

    it('removes the temp directory after reading the results', async () => {
      await cypress.run()

      expect(fs.promises.rm).toHaveBeenCalledWith(outputDir, { recursive: true, force: true })
      expect(vi.mocked(fs.readJson).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(fs.promises.rm).mock.invocationCallOrder[0])
    })

    it('removes the temp directory and rethrows when run#start rejects', async () => {
      const error = new Error('No version of Cypress is installed in: /root/.cache/Cypress/15.0.0/Cypress')

      vi.mocked(run.start).mockRejectedValue(error)

      await expect(cypress.run()).rejects.toBe(error)

      expect(fs.readJson).not.toHaveBeenCalled()
      expect(fs.promises.rm).toHaveBeenCalledWith(outputDir, { recursive: true, force: true })
    })

    describe('when removing the temp directory fails', function () {
      beforeEach(function () {
        vi.mocked(fs.promises.rm).mockRejectedValue(Object.assign(
          new Error(`EBUSY: resource busy or locked, rmdir '${outputDir}'`),
          { code: 'EBUSY' },
        ))
      })

      it('still resolves with the run results', async () => {
        await expect(cypress.run()).resolves.toEqual({
          code: 0,
          failingTests: [],
        })
      })

      it('still rethrows the error from run#start', async () => {
        const error = new Error('No version of Cypress is installed in: /root/.cache/Cypress/15.0.0/Cypress')

        vi.mocked(run.start).mockRejectedValue(error)

        await expect(cypress.run()).rejects.toBe(error)
      })
    })

    it('does not create a temp directory when the project is invalid', async () => {
      await expect(cypress.run({ project: '' })).rejects.toThrow()

      expect(fs.promises.mkdtemp).not.toHaveBeenCalled()
    })

    it('rejects if project is an empty string', async () => {
      await expect(cypress.run({ project: '' })).rejects.toThrow()
    })

    it('rejects if project is true', async () => {
      await expect(cypress.run({ project: true })).rejects.toThrow()
    })

    it('rejects if project is false', async () => {
      await expect(cypress.run({ project: false })).rejects.toThrow()
    })

    it('passes quiet: true', async () => {
      await cypress.run({
        quiet: true,
      })

      expect(run.start).toHaveBeenCalledWith(expect.objectContaining({
        quiet: true,
      }))
    })
  })

  describe('cli', function () {
    describe('.parseRunArguments', function () {
      it('parses CLI cypress run arguments', async () => {
        const args = 'cypress run --browser chrome --spec my/test/spec.js'.split(' ')

        const options = await cypress.cli.parseRunArguments(args)

        expect(options).toEqual({
          browser: 'chrome',
          spec: 'my/test/spec.js',
        })
      })

      it('parses CLI cypress run shorthand arguments', async () => {
        const args = 'cypress run -b firefox -p 5005 --headed --quiet'.split(' ')
        const options = await cypress.cli.parseRunArguments(args)

        expect(options).toEqual({
          browser: 'firefox',
          port: 5005,
          headed: true,
          quiet: true,
        })
      })

      it('coerces --record and --dev', async () => {
        const args = 'cypress run --record false --dev true'.split(' ')
        const options = await cypress.cli.parseRunArguments(args)

        expect(options).toEqual({
          record: false,
          dev: true,
        })
      })

      it('coerces --config-file cypress.config.js to string', async () => {
        const args = 'cypress run --config-file cypress.config.js'.split(' ')
        const options = await cypress.cli.parseRunArguments(args)

        expect(options).toEqual({
          configFile: 'cypress.config.js',
        })
      })

      it('parses config', async () => {
        const args = 'cypress run --config baseUrl=localhost,video=true'.split(' ')
        const options = await cypress.cli.parseRunArguments(args)

        // we don't need to convert the config into an object
        // since the logic inside cypress.run handles that
        expect(options).toEqual({
          config: 'baseUrl=localhost,video=true',
        })
      })

      it('parses env', async () => {
        const args = 'cypress run --env MY_NUMBER=42,MY_FLAG=true'.split(' ')
        const options = await cypress.cli.parseRunArguments(args)

        // we don't need to convert the environment into an object
        // since the logic inside cypress.run handles that
        expect(options).toEqual({
          env: 'MY_NUMBER=42,MY_FLAG=true',
        })
      })
    })
  })
})
