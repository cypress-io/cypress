import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs-extra'
import path from 'path'
import os from 'os'
import { getBundler, isDependencyInstalled, isDependencyInstalledByName } from '../src/frameworks'
import { WIZARD_DEPENDENCY_VITE, WIZARD_DEPENDENCY_WEBPACK } from '../src/dependencies'

describe('frameworks', () => {
  describe('isDependencyInstalledByName', () => {
    const TEMP_DIR = path.join(os.tmpdir(), 'is-dependency-installed-by-name-tmp')
    const TEMP_NODE_MODULES = path.join(TEMP_DIR, 'node_modules')

    beforeEach(async () => {
      await fs.mkdir(TEMP_DIR)
      await fs.mkdir(TEMP_NODE_MODULES)
    })

    afterEach(async () => {
      await fs.rm(TEMP_DIR, { recursive: true })
    })

    it('returns null version if dependency is not found', async () => {
      const result = await isDependencyInstalledByName('my-dep', TEMP_DIR)

      expect(result).toEqual({ dependency: 'my-dep', detectedVersion: null })
    })

    it('returns null version if there is no version in the package file', async () => {
      await fs.mkdir(path.join(TEMP_NODE_MODULES, 'my-dep'))
      await fs.writeFile(path.join(TEMP_NODE_MODULES, 'my-dep', 'package.json'), `{
        "name": "my-dep",
        "private": false,
        "main": "index.js",
        "license": "MIT"
      }
      `)

      const result = await isDependencyInstalledByName('my-dep', TEMP_DIR)

      expect(result).toEqual({ dependency: 'my-dep', detectedVersion: null })
    })

    it('returns package version if it finds the dependency', async () => {
      await fs.mkdir(path.join(TEMP_NODE_MODULES, 'my-dep'))
      await fs.writeFile(path.join(TEMP_NODE_MODULES, 'my-dep', 'package.json'), `{
        "name": "my-dep",
        "private": false,
        "version": "1.2.3",
        "main": "index.js",
        "license": "MIT"
      }
      `)

      const result = await isDependencyInstalledByName('my-dep', TEMP_DIR)

      expect(result).toEqual({ dependency: 'my-dep', detectedVersion: '1.2.3' })
    })
  })

  describe('isDependencyInstalled', () => {
    let projectPath: string

    beforeEach(async () => {
      projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'is-dependency-installed-'))
    })

    afterEach(async () => {
      await fs.rm(projectPath, { recursive: true })
    })

    const installVite = async (packageJson: { name: string, version?: string }) => {
      await fs.outputJson(path.join(projectPath, 'node_modules', 'vite', 'package.json'), packageJson)
    }

    it('is not satisfied if there is no version in the package file', async () => {
      await installVite({ name: 'vite' })

      expect(await isDependencyInstalled(WIZARD_DEPENDENCY_VITE, projectPath)).toEqual({
        dependency: WIZARD_DEPENDENCY_VITE,
        detectedVersion: null,
        satisfied: false,
      })
    })

    it('is not satisfied by a version below the minimum', async () => {
      await installVite({ name: 'vite', version: '2.9.18' })

      expect(await isDependencyInstalled(WIZARD_DEPENDENCY_VITE, projectPath)).toEqual({
        dependency: WIZARD_DEPENDENCY_VITE,
        detectedVersion: '2.9.18',
        satisfied: false,
      })
    })
  })

  describe('getBundler', () => {
    it('returns the dependency for a supported bundler', () => {
      expect(getBundler('vite')).toBe(WIZARD_DEPENDENCY_VITE)
      expect(getBundler('webpack')).toBe(WIZARD_DEPENDENCY_WEBPACK)
    })

    it('throws for an unsupported bundler', () => {
      // @ts-expect-error - a third-party framework definition is not type-checked at runtime
      expect(() => getBundler('parcel')).toThrow('Unknown bundler parcel')
    })
  })
})
