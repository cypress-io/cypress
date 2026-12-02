import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'
import vm from 'vm'

const { createServerEntryPointBundle, createStartCypressBundle } = require('../../binary/start-bundle')

describe('start-bundle', () => {
  describe('createStartCypressBundle', () => {
    let appDir: string
    let loadNodeAddon: NodeJS.RequireExtensions['.node']

    beforeEach(async () => {
      appDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'start-bundle-')))
      await fs.outputFile(path.join(appDir, 'packages', 'server', 'start-cypress.js'), `module.exports = require('addon-package')`)
      await fs.outputJson(path.join(appDir, 'node_modules', 'addon-package', 'package.json'), { main: 'dist/lib/index.js' })
      await fs.outputFile(path.join(appDir, 'node_modules', 'addon-package', 'dist', 'lib', 'index.js'), `module.exports = require('../../build/Release/addon.node')`)
      await fs.outputFile(path.join(appDir, 'node_modules', 'addon-package', 'build', 'Release', 'addon.node'), '')

      loadNodeAddon = require.extensions['.node']
      require.extensions['.node'] = (addonModule, filename) => {
        addonModule.exports = filename
      }
    })

    afterEach(async () => {
      require.extensions['.node'] = loadNodeAddon
      await fs.remove(appDir)
    })

    it('loads @cypress/request-promise from disk', async () => {
      const requestPromisePath = path.join(appDir, 'node_modules', '@cypress', 'request-promise', 'index.js')

      await fs.outputFile(path.join(appDir, 'packages', 'server', 'start-cypress.js'), `module.exports = require('@cypress/request-promise')`)
      await fs.outputFile(requestPromisePath, `module.exports = __filename`)

      const { loadedFromDisk } = await createStartCypressBundle(appDir)

      expect(require(path.join(appDir, 'packages', 'server', 'start-cypress.bundle.js'))).toBe(requestPromisePath)
      expect(loadedFromDisk).toContain('node_modules/@cypress/request-promise/index.js')
    })

    it('loads the copy of @cypress/request-promise that the requiring package resolves', async () => {
      const nestedPath = path.join(appDir, 'node_modules', 'consumer', 'node_modules', '@cypress', 'request-promise', 'index.js')

      await fs.outputFile(path.join(appDir, 'packages', 'server', 'start-cypress.js'), `module.exports = require('consumer')`)
      await fs.outputFile(path.join(appDir, 'node_modules', 'consumer', 'index.js'), `module.exports = require('@cypress/request-promise')`)
      await fs.outputFile(nestedPath, `module.exports = __filename`)
      await fs.outputFile(path.join(appDir, 'node_modules', '@cypress', 'request-promise', 'index.js'), `module.exports = __filename`)

      const { loadedFromDisk } = await createStartCypressBundle(appDir)

      expect(require(path.join(appDir, 'packages', 'server', 'start-cypress.bundle.js'))).toBe(nestedPath)
      expect(loadedFromDisk).toStrictEqual(['node_modules/consumer/node_modules/@cypress/request-promise/index.js'])
    })

    it('loads .injected modules from disk so their functions serialize without bundler helpers', async () => {
      const injectedPath = path.join(appDir, 'packages', 'server', 'lib', 'page-script.injected.js')

      await fs.outputFile(path.join(appDir, 'packages', 'server', 'start-cypress.js'), `module.exports = require('./lib/page-script.injected').pageScript`)
      await fs.outputFile(injectedPath, `exports.pageScript = () => { const createEvent = (type) => ({ type }); return createEvent('download') }`)

      const { loadedFromDisk } = await createStartCypressBundle(appDir)
      const pageScript = require(path.join(appDir, 'packages', 'server', 'start-cypress.bundle.js'))

      // the object comes from another realm, so it has that realm's Object constructor
      expect({ ...vm.runInNewContext(`(${pageScript})()`) }).toStrictEqual({ type: 'download' })
      expect(loadedFromDisk).toStrictEqual(['packages/server/lib/page-script.injected.js'])
    })

    it('loads mocha and the built-in junit and teamcity reporters from disk', async () => {
      const mochaPath = path.join(appDir, 'node_modules', 'mocha-7.2.0', 'index.js')
      const mochaReportersPath = path.join(appDir, 'node_modules', 'mocha-7.2.0', 'lib', 'reporters', 'index.js')
      const junitPath = path.join(appDir, 'node_modules', 'mocha-junit-reporter', 'index.js')
      const teamcityPath = path.join(appDir, 'node_modules', 'mocha-teamcity-reporter', 'lib', 'teamcity.js')

      await fs.outputFile(path.join(appDir, 'packages', 'server', 'start-cypress.js'), `module.exports = [require('mocha-7.2.0'), require('mocha-7.2.0/lib/reporters'), require('mocha-junit-reporter'), require('mocha-teamcity-reporter')]`)
      await fs.outputFile(mochaPath, `module.exports = __filename`)
      await fs.outputFile(mochaReportersPath, `module.exports = __filename`)
      await fs.outputFile(junitPath, `module.exports = __filename`)
      await fs.outputJson(path.join(appDir, 'node_modules', 'mocha-teamcity-reporter', 'package.json'), { main: 'lib/teamcity.js' })
      await fs.outputFile(teamcityPath, `module.exports = __filename`)

      const { loadedFromDisk } = await createStartCypressBundle(appDir)

      expect(require(path.join(appDir, 'packages', 'server', 'start-cypress.bundle.js'))).toStrictEqual([mochaPath, mochaReportersPath, junitPath, teamcityPath])
      expect([...loadedFromDisk].sort()).toStrictEqual([
        'node_modules/mocha-7.2.0/index.js',
        'node_modules/mocha-7.2.0/lib/reporters/index.js',
        'node_modules/mocha-junit-reporter/index.js',
        'node_modules/mocha-teamcity-reporter/lib/teamcity.js',
      ].sort())
    })

    it('keeps "use strict" in modules that use __dirname', async () => {
      await fs.outputFile(path.join(appDir, 'packages', 'server', 'start-cypress.js'), `module.exports = require('./lib/strict')`)
      await fs.outputFile(path.join(appDir, 'packages', 'server', 'lib', 'strict.js'), `#!/usr/bin/env node\n// header\n"use strict";\nmodule.exports = { dirname: __dirname, strict: (function () { return this })() === undefined }`)

      await createStartCypressBundle(appDir)

      expect(require(path.join(appDir, 'packages', 'server', 'start-cypress.bundle.js'))).toStrictEqual({ dirname: path.join(appDir, 'packages', 'server', 'lib'), strict: true })
    })

    it('keeps __filename in modules that use only __filename', async () => {
      await fs.outputFile(path.join(appDir, 'packages', 'server', 'start-cypress.js'), `module.exports = require('./lib/location')`)
      await fs.outputFile(path.join(appDir, 'packages', 'server', 'lib', 'location.js'), `module.exports = __filename`)

      await createStartCypressBundle(appDir)

      expect(require(path.join(appDir, 'packages', 'server', 'start-cypress.bundle.js'))).toBe(path.join(appDir, 'packages', 'server', 'lib', 'location.js'))
    })

    it('resolves an aliased require.resolve from the module that calls it', async () => {
      await fs.outputFile(path.join(appDir, 'packages', 'server', 'start-cypress.js'), `module.exports = require('data-package')`)
      await fs.outputFile(path.join(appDir, 'node_modules', 'data-package', 'index.js'), `const resolve = require.resolve\nmodule.exports = resolve('./data.json')`)
      await fs.outputJson(path.join(appDir, 'node_modules', 'data-package', 'data.json'), {})

      await createStartCypressBundle(appDir)

      expect(require(path.join(appDir, 'packages', 'server', 'start-cypress.bundle.js'))).toBe(path.join(appDir, 'node_modules', 'data-package', 'data.json'))
    })

    it('loads a native addon from the package that requires it', async () => {
      await createStartCypressBundle(appDir)

      expect(require(path.join(appDir, 'packages', 'server', 'start-cypress.bundle.js'))).toBe(path.join(appDir, 'node_modules', 'addon-package', 'build', 'Release', 'addon.node'))
    })
  })

  describe('createServerEntryPointBundle', () => {
    let appDir: string

    beforeEach(async () => {
      appDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'start-bundle-')))
      await fs.outputFile(path.join(appDir, 'packages', 'server', 'index.js'), `module.exports = require('./lib/helper') + require('./start-cypress')`)
      await fs.outputFile(path.join(appDir, 'packages', 'server', 'lib', 'helper.js'), `module.exports = 'helper:'`)
      await fs.outputFile(path.join(appDir, 'packages', 'server', 'start-cypress.js'), `module.exports = 'start-cypress'`)
    })

    afterEach(async () => {
      await fs.remove(appDir)
    })

    it('bundles index.js in place and leaves start-cypress out', async () => {
      const bundledDependencies = await createServerEntryPointBundle(appDir)

      await fs.remove(path.join(appDir, 'packages', 'server', 'lib', 'helper.js'))

      expect(require(path.join(appDir, 'packages', 'server', 'index.js'))).toBe('helper:start-cypress')
      expect(bundledDependencies).toStrictEqual(['./packages/server/lib/helper.js'])
    })
  })
})
