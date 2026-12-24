import path from 'path'
import { homedir } from 'os'
import { tmpDir } from '../fixtures'
import type { InstallCommand } from './types'

export function getPnpmCommand (opts: {
  yarnV311: boolean
  updateLockFile: boolean
  isCI: boolean
  runScripts: boolean
}): InstallCommand {
  let cmd = 'pnpm install'

  if (opts.yarnV311) throw new Error('_cyYarnV311 is not supported with PNPM.')

  if (!opts.runScripts) cmd += ' --ignore-scripts'

  if (!opts.updateLockFile) cmd += ' --frozen-lockfile'

  if (opts.isCI) cmd += ` --store-dir=${homedir()}/.pnpm-store`
  else cmd += ` --store-dir=${path.join(tmpDir, 'cy-system-tests-pnpm-store', String(Date.now()))}`

  return { cmd }
}
