// `check` exits 0 when better-sqlite3's build/Release/better_sqlite3.node is the
// one the `rebuild-better-sqlite3` script last produced for the current
// better-sqlite3 version, Electron version, platform, arch and rebuild command,
// and 1 otherwise. `write` records those inputs after a successful rebuild.
//
// electron-rebuild's own skip check (`.forge-meta`) only compares arch and ABI,
// and passes when the binary is missing or was replaced by something else, such
// as an install script writing a Node-ABI build, so the rebuild keeps `-f` and
// this stamp decides whether to run it. The stamp lives in build/Release, which
// node-gyp clears at the start of a rebuild, so an interrupted rebuild leaves none.

import crypto from 'crypto'
import fs from 'fs/promises'
import path from 'path'

const SERVER_DIR = path.join(__dirname, '..')

export const STAMP_FILENAME = '.cypress-rebuild-stamp.json'

export interface BuildStamp {
  betterSqlite3: string
  electron: string
  platform: NodeJS.Platform
  arch: string
  rebuildCommand: string
  binarySha256: string
}

interface BuildPaths {
  releaseDir: string
  binary: string
  stamp: string
}

const readJson = async (file: string) => JSON.parse(await fs.readFile(file, 'utf8'))

const resolvePackageJson = (name: string) => require.resolve(`${name}/package.json`, { paths: [SERVER_DIR] })

export const getBuildPaths = (betterSqlite3Dir: string): BuildPaths => {
  const releaseDir = path.join(betterSqlite3Dir, 'build', 'Release')

  return {
    releaseDir,
    binary: path.join(releaseDir, 'better_sqlite3.node'),
    stamp: path.join(releaseDir, STAMP_FILENAME),
  }
}

const hashFile = async (file: string) => {
  return crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex')
}

export const computeStamp = async ({ binary, betterSqlite3PackageJson, electronPackageJson, serverPackageJson }: {
  binary: string
  betterSqlite3PackageJson: string
  electronPackageJson: string
  serverPackageJson: string
}): Promise<BuildStamp> => {
  const [betterSqlite3, electron, server, binarySha256] = await Promise.all([
    readJson(betterSqlite3PackageJson),
    readJson(electronPackageJson),
    readJson(serverPackageJson),
    hashFile(binary),
  ])

  return {
    betterSqlite3: betterSqlite3.version,
    electron: electron.version,
    platform: process.platform,
    arch: process.arch,
    rebuildCommand: server.scripts['rebuild-better-sqlite3'],
    binarySha256,
  }
}

const isSameStamp = (a: BuildStamp, b: BuildStamp) => {
  const keys = Object.keys(a) as (keyof BuildStamp)[]

  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key])
}

// Resolves to the reason a rebuild is needed, or undefined when the build is current.
export const findRebuildReason = async (paths: BuildPaths, computeCurrent: () => Promise<BuildStamp>): Promise<string | undefined> => {
  let recorded: BuildStamp

  try {
    recorded = await readJson(paths.stamp)
  } catch {
    return `no readable build stamp at ${paths.stamp}`
  }

  let current: BuildStamp

  try {
    current = await computeCurrent()
  } catch (err) {
    return `could not read the current build inputs: ${err.message}`
  }

  if (!isSameStamp(recorded, current)) {
    return `build inputs changed since the last rebuild:\n  recorded ${JSON.stringify(recorded)}\n  current  ${JSON.stringify(current)}`
  }

  return undefined
}

const main = async (command: string | undefined) => {
  const betterSqlite3PackageJson = resolvePackageJson('better-sqlite3')
  const paths = getBuildPaths(path.dirname(betterSqlite3PackageJson))
  const computeCurrent = () => {
    return computeStamp({
      binary: paths.binary,
      betterSqlite3PackageJson,
      electronPackageJson: resolvePackageJson('electron'),
      serverPackageJson: path.join(SERVER_DIR, 'package.json'),
    })
  }

  if (command === 'check') {
    const reason = await findRebuildReason(paths, computeCurrent)

    // eslint-disable-next-line no-console
    console.log(reason ? `Rebuilding better-sqlite3: ${reason}` : 'better-sqlite3 is already built for this Electron, skipping the rebuild')

    return reason ? 1 : 0
  }

  if (command === 'write') {
    await fs.writeFile(paths.stamp, `${JSON.stringify(await computeCurrent(), null, 2)}\n`)

    return 0
  }

  throw new Error(`Unknown command "${command}", expected "check" or "write"`)
}

if (require.main === module) {
  main(process.argv[2]).then((code) => {
    process.exitCode = code
  }, (err) => {
    // eslint-disable-next-line no-console
    console.error(err)
    process.exitCode = 2
  })
}
