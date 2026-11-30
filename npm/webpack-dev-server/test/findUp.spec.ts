import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises'
import * as os from 'os'
import * as path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findUp } from '../src/findUp'

const webpackConfigNames = ['webpack.config.ts', 'webpack.config.js', 'webpack.config.mjs', 'webpack.config.cjs']

describe('findUp', () => {
  let tmpRoot: string
  let projectRoot: string
  let componentsDir: string

  const writeFileWithDirs = async (filePath: string, contents: string) => {
    await mkdir(path.dirname(filePath), { recursive: true })
    await writeFile(filePath, contents)
  }
  const writeConfig = (filePath: string) => writeFileWithDirs(filePath, 'module.exports = { mode: \'development\' }\n')

  beforeEach(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'webpack-dev-server-find-up-'))
    projectRoot = path.join(tmpRoot, 'storefront')
    componentsDir = path.join(projectRoot, 'src', 'components')
    await mkdir(componentsDir, { recursive: true })
  })

  afterEach(async () => {
    await rm(tmpRoot, { recursive: true, force: true })
  })

  it('returns the absolute path of a match in cwd', async () => {
    await writeConfig(path.join(projectRoot, 'webpack.config.js'))

    expect(await findUp(webpackConfigNames, { cwd: projectRoot })).toEqual(path.join(projectRoot, 'webpack.config.js'))
  })

  it('walks up from a nested directory to the nearest ancestor with a match', async () => {
    await writeFileWithDirs(path.join(projectRoot, 'angular.json'), '{ "version": 1, "projects": {} }\n')

    expect(await findUp(['angular.json'], { cwd: componentsDir })).toEqual(path.join(projectRoot, 'angular.json'))
  })

  it('prefers a match in a nearer directory over one further up', async () => {
    await writeConfig(path.join(projectRoot, 'webpack.config.js'))
    await writeConfig(path.join(projectRoot, 'src', 'webpack.config.js'))

    expect(await findUp(webpackConfigNames, { cwd: componentsDir })).toEqual(path.join(projectRoot, 'src', 'webpack.config.js'))
  })

  it('tries names in the order given within a directory', async () => {
    await writeConfig(path.join(projectRoot, 'webpack.config.cjs'))
    await writeConfig(path.join(projectRoot, 'webpack.config.js'))

    expect(await findUp(webpackConfigNames, { cwd: projectRoot })).toEqual(path.join(projectRoot, 'webpack.config.js'))
  })

  it('tries every name in a directory before moving to its parent', async () => {
    await writeConfig(path.join(projectRoot, 'webpack.config.ts'))
    await writeConfig(path.join(componentsDir, 'webpack.config.cjs'))

    expect(await findUp(webpackConfigNames, { cwd: componentsDir })).toEqual(path.join(componentsDir, 'webpack.config.cjs'))
  })

  it('skips a directory whose name matches', async () => {
    await mkdir(path.join(componentsDir, 'webpack.config.js'))
    await writeConfig(path.join(projectRoot, 'webpack.config.js'))

    expect(await findUp(webpackConfigNames, { cwd: componentsDir })).toEqual(path.join(projectRoot, 'webpack.config.js'))
  })

  it('resolves a relative cwd against the process cwd', async () => {
    await writeConfig(path.join(projectRoot, 'webpack.config.js'))

    const relativeCwd = path.relative(process.cwd(), componentsDir)

    expect(await findUp(webpackConfigNames, { cwd: relativeCwd })).toEqual(path.join(projectRoot, 'webpack.config.js'))
  })

  it('returns undefined when no directory up to the root has a match', async () => {
    expect(await findUp(webpackConfigNames, { cwd: componentsDir })).toBeUndefined()
  })
})
