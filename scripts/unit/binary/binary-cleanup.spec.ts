import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'

const { consolidateDuplicateDependencies, createExactCaseChecker, removeBundledDependencies } = require('../../binary/binary-cleanup')

describe('binary-cleanup', () => {
  describe('createExactCaseChecker', () => {
    let baseDir: string

    beforeEach(async () => {
      baseDir = await fs.mkdtemp(path.join(os.tmpdir(), 'binary-cleanup-'))
      await fs.outputFile(path.join(baseDir, 'node_modules', 'mime', 'Mime.js'), '')
    })

    afterEach(async () => {
      await fs.remove(baseDir)
    })

    it('matches a path with the same case', async () => {
      const existsWithExactCase = createExactCaseChecker(baseDir)

      expect(await existsWithExactCase('./node_modules/mime/Mime.js')).toBe(true)
    })

    it('does not match a file that differs only in case', async () => {
      const existsWithExactCase = createExactCaseChecker(baseDir)

      expect(await existsWithExactCase('./node_modules/mime/mime.js')).toBe(false)
    })

    it('does not match a directory that differs only in case', async () => {
      const existsWithExactCase = createExactCaseChecker(baseDir)

      expect(await existsWithExactCase('./node_modules/MIME/Mime.js')).toBe(false)
    })

    it('does not match a missing path', async () => {
      const existsWithExactCase = createExactCaseChecker(baseDir)

      expect(await existsWithExactCase('./packages/server/node_modules/mime/Mime.js')).toBe(false)
    })
  })

  describe('removeBundledDependencies', () => {
    // getDependencyPathsToKeep always bundles these, so they have to exist
    const alwaysKeptEntryPoints = [
      'packages/server/lib/plugins/child/require_async_child.js',
      'packages/server/node_modules/@cypress/webpack-batteries-included-preprocessor/dist/index.js',
      'packages/server/node_modules/ts-loader/index.js',
      'npm/webpack-batteries-included-preprocessor/dist/index.js',
      'node_modules/tsx/dist/cjs/index.cjs',
      'node_modules/tsx/dist/loader.mjs',
      'node_modules/tslib/tslib.js',
      'node_modules/esbuild/lib/main.js',
      'node_modules/find-up/index.js',
      'node_modules/webpack/lib/webpack.js',
      'node_modules/webpack-dev-server/lib/Server.js',
      'node_modules/html-webpack-plugin-5/index.js',
      'node_modules/mocha-7.2.0/index.js',
      'packages/server/node_modules/webdriver/build/index.js',
      'packages/server/node_modules/@wdio/utils/build/node.js',
      'node_modules/jimp/dist/commonjs/index.js',
      'node_modules/pump/index.js',
      'node_modules/sprintf-js/src/sprintf.js',
      'node_modules/esutils/lib/utils.js',
      'node_modules/through/index.js',
      'node_modules/string-width/index.js',
      'node_modules/proxy-from-env/index.js',
      'node_modules/better-sqlite3/lib/index.js',
    ]

    let buildAppDir: string

    const exists = (relativePath: string) => fs.pathExists(path.join(buildAppDir, relativePath))

    beforeEach(async () => {
      buildAppDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'binary-cleanup-')))

      await Promise.all(alwaysKeptEntryPoints.map((entryPoint) => fs.outputFile(path.join(buildAppDir, entryPoint), '')))
      await fs.outputFile(path.join(buildAppDir, 'node_modules', 'lodash', 'lodash.js'), 'module.exports = {}')
    })

    afterEach(async () => {
      await fs.remove(buildAppDir)
    })

    it('keeps the dependencies of a .js file loaded from disk', async () => {
      await fs.outputFile(path.join(buildAppDir, 'node_modules', '@cypress', 'request-promise', 'lib', 'rp.js'), `module.exports = require('request-promise-core/configure/request2')`)
      await fs.outputFile(path.join(buildAppDir, 'node_modules', 'request-promise-core', 'configure', 'request2.js'), 'module.exports = () => {}')

      await removeBundledDependencies(buildAppDir, {
        bundledDependencies: ['./node_modules/request-promise-core/configure/request2.js', './node_modules/lodash/lodash.js'],
        loadedFromDisk: ['node_modules/@cypress/request-promise/lib/rp.js'],
      })

      expect(await exists('node_modules/request-promise-core/configure/request2.js')).toBe(true)
      expect(await exists('node_modules/lodash/lodash.js')).toBe(false)
    })

    it('keeps the dependencies of a .cjs file loaded from disk', async () => {
      await fs.outputFile(path.join(buildAppDir, 'node_modules', 'tsx', 'dist', 'preflight.cjs'), `module.exports = require('get-tsconfig')`)
      await fs.outputFile(path.join(buildAppDir, 'node_modules', 'get-tsconfig', 'index.js'), 'module.exports = () => {}')

      await removeBundledDependencies(buildAppDir, {
        bundledDependencies: ['./node_modules/get-tsconfig/index.js', './node_modules/lodash/lodash.js'],
        loadedFromDisk: ['node_modules/tsx/dist/preflight.cjs'],
      })

      expect(await exists('node_modules/tsx/dist/preflight.cjs')).toBe(true)
      expect(await exists('node_modules/get-tsconfig/index.js')).toBe(true)
      expect(await exists('node_modules/lodash/lodash.js')).toBe(false)
    })

    it('keeps a reporter loaded from disk that requires mocha', async () => {
      await fs.outputFile(path.join(buildAppDir, 'node_modules', 'mocha-junit-reporter', 'index.js'), `var Base = require('mocha').reporters.Base\nrequire.resolve('mocha')\nrequire('mocha/lib/stats-collector')\nmodule.exports = require('xml')`)
      await fs.outputFile(path.join(buildAppDir, 'node_modules', 'xml', 'lib', 'xml.js'), 'module.exports = () => {}')
      await fs.outputJson(path.join(buildAppDir, 'node_modules', 'xml', 'package.json'), { main: 'lib/xml.js' })

      await removeBundledDependencies(buildAppDir, {
        bundledDependencies: ['./node_modules/xml/lib/xml.js', './node_modules/lodash/lodash.js'],
        loadedFromDisk: ['node_modules/mocha-junit-reporter/index.js'],
      })

      expect(await exists('node_modules/mocha-junit-reporter/index.js')).toBe(true)
      expect(await exists('node_modules/xml/lib/xml.js')).toBe(true)
      expect(await exists('node_modules/lodash/lodash.js')).toBe(false)
    })
  })

  describe('consolidateDuplicateDependencies', () => {
    let buildAppDir: string

    const exists = (relativePath: string) => fs.pathExists(path.join(buildAppDir, relativePath))

    const install = (packageDir: string, name: string, version: string) => {
      return fs.outputJson(path.join(buildAppDir, packageDir, 'package.json'), { name, version })
    }

    beforeEach(async () => {
      buildAppDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'binary-cleanup-')))

      await install('node_modules/bluebird', 'bluebird', '3.7.2')
      await install('node_modules/lodash', 'lodash', '4.17.21')
    })

    afterEach(async () => {
      await fs.remove(buildAppDir)
    })

    it('removes the copies nested under workspace packages, as Yarn installs them', async () => {
      await install('packages/server/node_modules/lodash', 'lodash', '4.17.21')
      await install('packages/server/node_modules/send/node_modules/bluebird', 'bluebird', '3.5.3')
      await install('node_modules/@packages/data-context/node_modules/lodash', 'lodash', '4.17.15')
      await install('node_modules/@cypress/request/node_modules/bluebird', 'bluebird', '3.7.2')

      await consolidateDuplicateDependencies(buildAppDir)

      expect(await exists('packages/server/node_modules/lodash')).toBe(false)
      expect(await exists('packages/server/node_modules/send/node_modules/bluebird')).toBe(false)
      expect(await exists('node_modules/@packages/data-context/node_modules/lodash')).toBe(false)
      expect(await exists('node_modules/@cypress/request/node_modules/bluebird')).toBe(false)
      expect(await exists('node_modules/bluebird')).toBe(true)
      expect(await exists('node_modules/lodash')).toBe(true)
    })

    it('removes the copies nested under a hoisted third-party package, as pnpm\'s hoisted linker installs them', async () => {
      await install('node_modules/send/node_modules/bluebird', 'bluebird', '3.5.3')
      await install('node_modules/inquirer/node_modules/lodash', 'lodash', '4.17.15')

      await consolidateDuplicateDependencies(buildAppDir)

      expect(await exists('node_modules/send/node_modules/bluebird')).toBe(false)
      expect(await exists('node_modules/inquirer/node_modules/lodash')).toBe(false)
    })

    it('keeps a copy of a different major version from the one it would fall back to', async () => {
      await install('node_modules/getos/node_modules/lodash', 'lodash', '3.10.1')
      await install('node_modules/getos/node_modules/async/node_modules/lodash', 'lodash', '4.17.21')

      await consolidateDuplicateDependencies(buildAppDir)

      expect(await exists('node_modules/getos/node_modules/lodash')).toBe(true)
      // removing this one would make async load the lodash 3 above it
      expect(await exists('node_modules/getos/node_modules/async/node_modules/lodash')).toBe(true)
    })

    it('keeps a nested copy when there is no top-level copy to fall back to', async () => {
      await fs.remove(path.join(buildAppDir, 'node_modules', 'bluebird'))
      await install('packages/server/node_modules/bluebird', 'bluebird', '3.7.2')

      await consolidateDuplicateDependencies(buildAppDir)

      expect(await exists('packages/server/node_modules/bluebird')).toBe(true)
    })

    it('keeps a copy whose fallback is a symlink to that same copy, as a store-based layout links them', async () => {
      await fs.remove(path.join(buildAppDir, 'node_modules', 'lodash'))
      await install('node_modules/.pnpm/lodash@4.17.21/node_modules/lodash', 'lodash', '4.17.21')
      await fs.symlink(path.join(buildAppDir, 'node_modules/.pnpm/lodash@4.17.21/node_modules/lodash'), path.join(buildAppDir, 'node_modules', 'lodash'), 'dir')

      await consolidateDuplicateDependencies(buildAppDir)

      expect(await exists('node_modules/.pnpm/lodash@4.17.21/node_modules/lodash/package.json')).toBe(true)
    })

    it('does not follow a workspace symlink back into packages', async () => {
      await install('packages/server/node_modules/lodash', 'lodash', '4.17.21')
      await fs.ensureDir(path.join(buildAppDir, 'node_modules', '@packages'))
      await fs.symlink(path.join(buildAppDir, 'packages', 'server'), path.join(buildAppDir, 'node_modules', '@packages', 'server'), 'dir')

      await consolidateDuplicateDependencies(buildAppDir)

      expect(await exists('packages/server/node_modules/lodash')).toBe(false)
      expect(await exists('node_modules/lodash')).toBe(true)
    })
  })
})
