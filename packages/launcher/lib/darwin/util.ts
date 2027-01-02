import Debug from 'debug'
import { notInstalledErr } from '../errors'
import { utils } from '../utils'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'
import plist from 'plist'

const debugVerbose = Debug('cypress-verbose:launcher:darwin:util')

// a stuck Spotlight index must not block browser detection
const MDFIND_TIMEOUT_MS = 3000
// after a timeout, Spotlight is skipped for a while so one detection pass waits at most once
const MDFIND_BACKOFF_MS = 60000

let mdfindSkippedUntil = 0

/** parses Info.plist file from given application and returns a property, or undefined when the plist lacks it */
function parsePlist (p: string, property: string): Promise<string | undefined> {
  const pl = path.join(p, 'Contents', 'Info.plist')

  debugVerbose('reading property file "%s"', pl)

  const failed = (e: Error) => {
    const msg = `Info.plist not found: ${pl}
    ${e.message}`

    debugVerbose('could not read Info.plist %o', { pl, e })
    throw notInstalledErr('', msg)
  }

  return fs
  .readFile(pl, 'utf8')
  .then(plist.parse)
  .catch(failed)
  .then((val) => {
    // an empty document parses to [], and a plist may also hold a single value instead of a dict
    if (val === null || typeof val !== 'object' || Array.isArray(val)) {
      debugVerbose('Info.plist has no properties %o', { pl, val })
      throw notInstalledErr('', `Info.plist has no properties: ${pl}`)
    }

    if (val[property] === undefined || val[property] === null) {
      return undefined
    }

    return String(val[property]) // explicitly convert value to String type
  })
}

/** uses mdfind to find apps using a Mac app id like 'com.google.Chrome.canary', resolving to [] when it finds none */
function mdfind (id: string): Promise<string[]> {
  if (Date.now() < mdfindSkippedUntil) {
    debugVerbose('skipping mdfind for %s: a recent call timed out', id)

    return Promise.resolve([])
  }

  // execa does not use a shell, so the query is passed as one argument
  const args = [`kMDItemCFBundleIdentifier=="${id}"`]

  debugVerbose('looking for bundle id %s using command: mdfind %o', id, args)

  return utils.execa('mdfind', args, { timeout: MDFIND_TIMEOUT_MS })
  .then((val) => {
    // mdfind ends each path with \n, and a path may start or end with a space: only empty lines are dropped
    const paths = val.stdout.split('\n').filter((p) => p.length > 0)

    debugVerbose('found %s at %o', id, paths)

    return paths
  }, (err) => {
    debugVerbose('could not find %s %o', id, err)

    if (err?.timedOut) {
      mdfindSkippedUntil = Date.now() + MDFIND_BACKOFF_MS
    }

    return []
  })
}

type AppInfo = {
  path: string
  version: string
}

export type FindAppParams = {
  // The name of the application (e.g. 'Google Chrome.app')
  appName: string
  // The path to the executable within the application (e.g. 'Contents/MacOS/Google Chrome')
  executable: string
  // The CFBundleIdentifier in the Info.plist (e.g. 'com.google.Chrome')
  bundleId: string
  // The key from the Info.plist to find the version (e.g. 'KSVersion')
  versionProperty: string
}

function formApplicationPath (appName: string) {
  return path.join('/Applications', appName)
}

const isInside = (dir: string, p: string) => p.startsWith(`${dir}/`)

// copies in the Trash or in caches are not installs the user can launch
const isIgnoredPath = (p: string) => {
  return p.includes('/.Trash/') || p.includes('/Library/Caches/')
}

/**
 * groups copies by how likely they are to be the install the user means, best first:
 * directly in /Applications, then inside /Applications or ~/Applications, then anywhere else,
 * then on another volume (an external drive or a mounted disk image) as a last resort
 */
function groupByLocation (paths: string[]): string[][] {
  const homeApplications = path.join(os.homedir(), 'Applications')
  const groups: string[][] = [[], [], [], []]

  for (const p of paths) {
    if (path.dirname(p) === '/Applications') {
      groups[0].push(p)
    } else if (isInside('/Applications', p) || isInside(homeApplications, p)) {
      groups[1].push(p)
    } else if (isInside('/Volumes', p)) {
      groups[3].push(p)
    } else {
      groups[2].push(p)
    }
  }

  return groups.filter((group) => group.length > 0)
}

/** compares versions like '131.0.6778.85' or '140.0b10' by their numbers, in order */
function compareVersions (a: string, b: string): number {
  const aParts = (a.match(/\d+/g) ?? []).map(Number)
  const bParts = (b.match(/\d+/g) ?? []).map(Number)

  for (let i = 0; i < Math.max(aParts.length, bParts.length); i++) {
    const diff = (aParts[i] ?? 0) - (bParts[i] ?? 0)

    if (diff !== 0) {
      return diff
    }
  }

  return 0
}

/** finds an application and its version */
export async function findApp ({ appName, executable, bundleId, versionProperty }: FindAppParams): Promise<AppInfo> {
  debugVerbose('looking for app %s bundle id %s', executable, bundleId)

  const toAppInfo = (foundPath: string, version: string | undefined): AppInfo => {
    return {
      path: path.join(foundPath, executable),
      version: String(version),
    }
  }

  // the canonical install is used whenever its Info.plist can be read, without asking Spotlight
  const applicationPath = formApplicationPath(appName)
  let applicationPathError: unknown

  try {
    const version = await parsePlist(applicationPath, versionProperty)

    debugVerbose('got plist: %o', { foundPath: applicationPath, version })

    return toAppInfo(applicationPath, version)
  } catch (err) {
    applicationPathError = err
  }

  // other copies need a version to be compared: in each location group, the highest version wins
  type FoundCopy = { foundPath: string, version: string }

  const readVersion = async (foundPath: string): Promise<FoundCopy | undefined> => {
    try {
      const version = await parsePlist(foundPath, versionProperty)

      if (version === undefined) {
        debugVerbose('skipping %s: %s not found in its Info.plist', foundPath, versionProperty)

        return undefined
      }

      return { foundPath, version }
    } catch (err) {
      debugVerbose('could not use %s for %s %o', foundPath, bundleId, err)

      return undefined
    }
  }

  const foundPaths = (await mdfind(bundleId)).filter((p) => p !== applicationPath && !isIgnoredPath(p))

  for (const group of groupByLocation(Array.from(new Set(foundPaths)).sort())) {
    const found = (await Promise.all(group.map(readVersion))).filter((app): app is FoundCopy => app !== undefined)

    if (found.length > 0) {
      // the sort is stable, so equal versions keep the alphabetical path order
      const [newest] = found.sort((a, b) => compareVersions(b.version, a.version))

      debugVerbose('got plist: %o', newest)

      return toAppInfo(newest.foundPath, newest.version)
    }
  }

  throw applicationPathError
}
