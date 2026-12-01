import path from 'path'
import fs from 'fs'
import { promisify } from 'util'

type FoldersWithDist = 'static' | 'driver' | 'app' | 'runner' | 'launchpad'

export const resolveFromPackages = (...args: string[]) => {
  return path.join(...[__dirname, '..', '..', ...args])
}

const getRunnerContents = (filename: string) => {
  // The callback API, looked up on each call, picks up the graceful-fs patch the server
  // applies to `fs` to queue opens on EMFILE. graceful-fs doesn't patch `fs.promises`.
  return promisify(fs.readFile)(getPathToDist('runner', filename))
}

export const getPathToDist = (folder: FoldersWithDist, ...args: string[]) => {
  return path.join(...[__dirname, '..', '..', folder, 'dist', ...args])
}

export const getRunnerInjectionContents = () => {
  return getRunnerContents('injection.js')
}

export const getRunnerCrossOriginInjectionContents = () => {
  return getRunnerContents('injection_cross_origin.js')
}

export const getPathToDesktopIndex = (graphqlPort: number) => {
  return `http://localhost:${graphqlPort}/__launchpad/index.html`
}
