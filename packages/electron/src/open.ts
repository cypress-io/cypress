import path from 'path'
import { access, remove, ensureSymlink } from 'fs-extra'
import { getPathToResources, getSymlinkType, getPathToExec } from './paths'
import { filter, DEBUG_PREFIX } from '@packages/stderr-filtering'
import minimist from 'minimist'
import inspector from 'inspector'
import type { ChildProcess } from 'child_process'
import { spawn } from 'child_process'
import Debug from 'debug'
import os from 'os'

function getInspectFromUrl (url: string): string {
  const flag = process.execArgv.some((f) => f === '--inspect' || f.startsWith('--inspect=')) ? '--inspect' : '--inspect-brk'
  const port = process.debugPort + 1

  return `${flag}=${port}`
}

function getInspectFromOpts (argv: string[]): string | undefined {
  const opts = minimist(argv)

  if (opts.inspectBrk) {
    if (process.env.CYPRESS_DOCKER_DEV_INSPECT_OVERRIDE) {
      return `--inspect-brk=${process.env.CYPRESS_DOCKER_DEV_INSPECT_OVERRIDE}`
    }

    return '--inspect-brk=5566'
  }

  return undefined
}

// As a native Wayland client a hidden window gets no frames, so screenshots never complete.
// The CLI passes the same flag to the binary in `needsX11OzonePlatform`
// (cli/lib/exec/spawn.ts), so a change to when it applies belongs in both.
function getOzonePlatformArg (argv: string[]): string | undefined {
  const { runProject, headed, headless } = minimist(argv)
  // Values arrive as strings, so `--headed=false` gives the truthy 'false'
  const hidesWindows = runProject ? String(headed) !== 'true' : String(headless) === 'true'

  if (os.platform() !== 'linux' || !hidesWindows || process.env.ELECTRON_EXTRA_LAUNCH_ARGS?.includes('--ozone-platform')) {
    return undefined
  }

  return '--ozone-platform=x11'
}

export async function open (
  appPath: string,
  argv: string[],
): Promise<ChildProcess> {
  const debugElectron = Debug('cypress:electron')
  const debugStderr = Debug('cypress:internal-stderr')

  debugElectron('opening %s', appPath)

  appPath = path.resolve(appPath)
  const dest = getPathToResources('app')

  debugElectron('appPath %s', appPath)

  debugElectron('dest path %s', dest)

  try {
    await access(appPath)
    debugElectron('appPath is accessible %s', appPath)

    await remove(dest)

    const symlinkType = getSymlinkType()

    debugElectron('making symlink from %s to %s of type %s', appPath, dest, symlinkType)

    await ensureSymlink(appPath, dest, symlinkType)

    const execPath = getPathToExec()

    // we have an active debugger session
    const inspectorUrl = inspector.url()
    const inspectArg = inspectorUrl ?
      getInspectFromUrl(inspectorUrl) :
      getInspectFromOpts(argv)

    debugElectron('spawning %s with args', execPath, argv)

    const spawned = spawn(
      execPath,
      [
        ...argv,
        debugElectron.enabled ? '--enable-logging' : '',
        // eslint-disable-next-line no-restricted-properties -- the platform check and `?.` keep this from throwing on Windows
        os.platform() === 'linux' && (process.geteuid?.() === 0) ? '--no-sandbox' : '',
        inspectArg ?? '',
        getOzonePlatformArg(argv) ?? '',
      ].filter(Boolean),
      { stdio: 'pipe' },
    )

    const childClosed = Promise.withResolvers<number>()

    spawned.on('error', (err) => {
      console.error(err)

      childClosed.resolve(1)
    })

    spawned.on('close', (code, signal) => {
      debugElectron('electron closing %o', { code, signal })

      if (signal) {
        debugElectron('electron exited with a signal %s', signal)
        childClosed.resolve(128 + os.constants.signals[signal])
      } else {
        childClosed.resolve(code ?? 0)
      }
    })

    for (const signal of ['SIGINT', 'SIGTERM']) {
      process.once(signal, async () => {
        try {
          debugElectron('electron received signal %s', signal)
          const code = await childClosed.promise

          process.exit(code)
        } catch (err) {
          console.error(err)
          process.exit(1)
        }
      })
    }

    if (
      (process.env.ELECTRON_ENABLE_LOGGING ?? '') === '1' ||
      debugElectron.enabled ||
      (process.env.CYPRESS_INTERNAL_ENV ?? '') === 'development'
    ) {
      spawned.stderr.pipe(process.stderr)
    } else {
      spawned.stderr.pipe(filter(process.stderr, debugStderr, DEBUG_PREFIX))
    }

    spawned.stdout.pipe(process.stdout)
    process.stdin.pipe(spawned.stdin)

    return spawned
  } catch (err) {
    console.debug((err as Error).stack)
    process.exit(1)
  }
}
