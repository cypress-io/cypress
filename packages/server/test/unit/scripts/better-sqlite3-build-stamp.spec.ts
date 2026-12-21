import { readJson, writeJson } from 'fs-extra'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { computeStamp, findRebuildReason, getBuildPaths } from '../../../scripts/better-sqlite3-build-stamp'

const REBUILD_COMMAND = 'cross-env npm_config_force_build=1 electron-rebuild -f -o better-sqlite3'

describe('scripts/better-sqlite3-build-stamp', () => {
  let tmpDir: string
  let paths: ReturnType<typeof getBuildPaths>
  let betterSqlite3PackageJson: string
  let electronPackageJson: string
  let serverPackageJson: string

  const computeCurrent = () => {
    return computeStamp({ binary: paths.binary, betterSqlite3PackageJson, electronPackageJson, serverPackageJson })
  }

  const writeStampForCurrentBuild = async () => {
    await writeJson(paths.stamp, await computeCurrent())
  }

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'better-sqlite3-stamp-'))
    paths = getBuildPaths(path.join(tmpDir, 'better-sqlite3'))
    betterSqlite3PackageJson = path.join(tmpDir, 'better-sqlite3', 'package.json')
    electronPackageJson = path.join(tmpDir, 'electron.json')
    serverPackageJson = path.join(tmpDir, 'server.json')

    await fs.mkdir(paths.releaseDir, { recursive: true })
    await fs.writeFile(paths.binary, 'compiled for electron 43.8.4')
    await writeJson(betterSqlite3PackageJson, { name: 'better-sqlite3', version: '13.0.3' })
    await writeJson(electronPackageJson, { name: 'electron', version: '43.8.4' })
    await writeJson(serverPackageJson, { scripts: { 'rebuild-better-sqlite3': REBUILD_COMMAND } })
  })

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  it('records the build inputs and the binary hash', async () => {
    expect(await computeCurrent()).toEqual({
      betterSqlite3: '13.0.3',
      electron: '43.8.4',
      platform: process.platform,
      arch: process.arch,
      rebuildCommand: REBUILD_COMMAND,
      binarySha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    })
  })

  it('skips the rebuild when nothing changed', async () => {
    await writeStampForCurrentBuild()

    expect(await findRebuildReason(paths, computeCurrent)).toBeUndefined()
  })

  it('rebuilds when there is no stamp', async () => {
    expect(await findRebuildReason(paths, computeCurrent)).toMatch(/no readable build stamp/)
  })

  it('rebuilds when the binary is missing', async () => {
    await writeStampForCurrentBuild()
    await fs.rm(paths.binary)

    expect(await findRebuildReason(paths, computeCurrent)).toMatch(/could not read the current build inputs/)
  })

  it('rebuilds when the binary was replaced', async () => {
    await writeStampForCurrentBuild()
    await fs.writeFile(paths.binary, 'prebuilt for node 24.22.1')

    expect(await findRebuildReason(paths, computeCurrent)).toMatch(/build inputs changed/)
  })

  it('rebuilds when the Electron version changes', async () => {
    await writeStampForCurrentBuild()
    await writeJson(electronPackageJson, { name: 'electron', version: '44.0.0' })

    expect(await findRebuildReason(paths, computeCurrent)).toMatch(/build inputs changed/)
  })

  it('rebuilds when the better-sqlite3 version changes', async () => {
    await writeStampForCurrentBuild()
    await writeJson(betterSqlite3PackageJson, { name: 'better-sqlite3', version: '13.1.0' })

    expect(await findRebuildReason(paths, computeCurrent)).toMatch(/build inputs changed/)
  })

  it('rebuilds when the rebuild command changes', async () => {
    await writeStampForCurrentBuild()
    await writeJson(serverPackageJson, { scripts: { 'rebuild-better-sqlite3': 'electron-rebuild -f -o better-sqlite3' } })

    expect(await findRebuildReason(paths, computeCurrent)).toMatch(/build inputs changed/)
  })

  it('rebuilds when the stamp was recorded on another platform or arch', async () => {
    const otherPlatform = process.platform === 'darwin' ? 'linux' : 'darwin'
    const otherArch = process.arch === 'arm64' ? 'x64' : 'arm64'

    for (const override of [{ platform: otherPlatform }, { arch: otherArch }]) {
      await writeJson(paths.stamp, { ...await computeCurrent(), ...override })

      expect(await findRebuildReason(paths, computeCurrent)).toMatch(/build inputs changed/)
    }
  })

  it('falls back to the same command as rebuild-better-sqlite3', async () => {
    const { scripts } = await readJson(path.join(__dirname, '..', '..', '..', 'package.json'))

    expect(scripts['rebuild-better-sqlite3-if-needed']).toBe(`tsx ./scripts/better-sqlite3-build-stamp.ts check || (${scripts['rebuild-better-sqlite3']})`)
  })

  it('rebuilds when the stamp has a field the current build lacks', async () => {
    await writeJson(paths.stamp, { ...await computeCurrent(), nodeAbi: '148' })

    expect(await findRebuildReason(paths, computeCurrent)).toMatch(/build inputs changed/)
  })
})
