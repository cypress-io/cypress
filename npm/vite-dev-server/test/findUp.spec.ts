import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findUp } from '../src/findUp'

const viteConfigNames = ['vite.config.ts', 'vite.config.js', 'vite.config.mjs', 'vite.config.mts']

describe('findUp', () => {
  let tmpRoot: string
  let projectRoot: string
  let componentsDir: string

  const writeConfig = async (filePath: string) => {
    await mkdir(path.dirname(filePath), { recursive: true })
    await writeFile(filePath, 'export default { server: { port: 5173 } }\n')
  }

  beforeEach(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'vite-dev-server-find-up-'))
    projectRoot = path.join(tmpRoot, 'storefront')
    componentsDir = path.join(projectRoot, 'src', 'components')
    await mkdir(componentsDir, { recursive: true })
  })

  afterEach(async () => {
    await rm(tmpRoot, { recursive: true, force: true })
  })

  it('returns the absolute path of a match in cwd', async () => {
    await writeConfig(path.join(projectRoot, 'vite.config.ts'))

    expect(await findUp(viteConfigNames, { cwd: projectRoot })).toEqual(path.join(projectRoot, 'vite.config.ts'))
  })

  it('walks up from a nested directory to the nearest ancestor with a match', async () => {
    await writeConfig(path.join(projectRoot, 'vite.config.ts'))

    expect(await findUp(viteConfigNames, { cwd: componentsDir })).toEqual(path.join(projectRoot, 'vite.config.ts'))
  })

  it('prefers a match in a nearer directory over one further up', async () => {
    await writeConfig(path.join(projectRoot, 'vite.config.ts'))
    await writeConfig(path.join(projectRoot, 'src', 'vite.config.ts'))

    expect(await findUp(viteConfigNames, { cwd: componentsDir })).toEqual(path.join(projectRoot, 'src', 'vite.config.ts'))
  })

  it('tries names in the order given within a directory', async () => {
    await writeConfig(path.join(projectRoot, 'vite.config.mjs'))
    await writeConfig(path.join(projectRoot, 'vite.config.js'))

    expect(await findUp(viteConfigNames, { cwd: projectRoot })).toEqual(path.join(projectRoot, 'vite.config.js'))
  })

  it('tries every name in a directory before moving to its parent', async () => {
    await writeConfig(path.join(projectRoot, 'vite.config.ts'))
    await writeConfig(path.join(componentsDir, 'vite.config.mts'))

    expect(await findUp(viteConfigNames, { cwd: componentsDir })).toEqual(path.join(componentsDir, 'vite.config.mts'))
  })

  it('skips a directory whose name matches', async () => {
    await mkdir(path.join(componentsDir, 'vite.config.ts'))
    await writeConfig(path.join(projectRoot, 'vite.config.ts'))

    expect(await findUp(viteConfigNames, { cwd: componentsDir })).toEqual(path.join(projectRoot, 'vite.config.ts'))
  })

  it('resolves a relative cwd against the process cwd', async () => {
    await writeConfig(path.join(projectRoot, 'vite.config.ts'))

    const relativeCwd = path.relative(process.cwd(), componentsDir)

    expect(await findUp(viteConfigNames, { cwd: relativeCwd })).toEqual(path.join(projectRoot, 'vite.config.ts'))
  })

  it('returns undefined when no directory up to the root has a match', async () => {
    expect(await findUp(viteConfigNames, { cwd: componentsDir })).toBeUndefined()
  })
})
