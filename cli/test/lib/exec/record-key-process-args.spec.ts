import { vi, describe, it, beforeEach, afterEach, expect } from 'vitest'
import fs from 'fs'
import fsp from 'fs/promises'
import os from 'os'
import path from 'path'
import { spawnSync } from 'child_process'
import run from '../../../lib/exec/run'
import cli from '../../../lib/cli'
import { run as runModuleApi } from '../../../lib/cypress'

// Obvious stand-in for a project record key. Not a credential.
const RECORD_KEY_PLACEHOLDER = 'record-key-placeholder'
const FLAG_RECORD_KEY_PLACEHOLDER = 'record-key-from-flag'
const ENV_RECORD_KEY_PLACEHOLDER = 'record-key-from-env'

const RECORD_KEY_ENV_NAMES = [
  'CYPRESS_RECORD_KEY',
  'npm_config_CYPRESS_RECORD_KEY',
  'npm_config_cypress_record_key',
  'npm_package_config_CYPRESS_RECORD_KEY',
] as const

const REPORTER_SOURCE = `
const fs = require('fs')
const reportPath = process.env.RECORD_KEY_ARGV_REPORT
const donePath = process.env.RECORD_KEY_ARGV_DONE
const body = JSON.stringify({
  pid: process.pid,
  argv: process.argv,
  recordKey: Object.prototype.hasOwnProperty.call(process.env, 'CYPRESS_RECORD_KEY')
    ? process.env.CYPRESS_RECORD_KEY
    : null,
})
fs.writeFileSync(reportPath + '.tmp', body)
fs.renameSync(reportPath + '.tmp', reportPath)
const deadline = Date.now() + 20000
while (!fs.existsSync(donePath) && Date.now() < deadline) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
}
process.exit(0)
`

interface ChildReport {
  pid: number
  argv: string[]
  recordKey: string | null
}

const clearRecordKeyEnv = (): void => {
  for (const name of RECORD_KEY_ENV_NAMES) {
    delete process.env[name]
  }
}

const writeShebangBinary = async (dir: string): Promise<string> => {
  const executable = path.join(dir, 'cypress-binary')

  await fsp.writeFile(executable, `#!/usr/bin/env node\n${REPORTER_SOURCE}`)
  await fsp.chmod(executable, 0o755)

  return executable
}

// ELECTRON_RUN_AS_NODE makes spawn run resources/app/index.js with the same
// argument list, using the binary itself as the Node executable.
const writeElectronAsNodeBinary = async (dir: string): Promise<string> => {
  const executable = path.join(dir, process.platform === 'win32' ? 'Cypress.exe' : 'Cypress')

  await fsp.symlink(process.execPath, executable)
  const appDir = path.join(dir, 'resources', 'app')

  await fsp.mkdir(appDir, { recursive: true })
  await fsp.writeFile(path.join(appDir, 'index.js'), REPORTER_SOURCE)

  return executable
}

const waitForReport = async (reportPath: string, hasSettled: () => boolean): Promise<ChildReport> => {
  const started = Date.now()

  while (Date.now() - started < 20000) {
    if (fs.existsSync(reportPath)) {
      return JSON.parse(await fsp.readFile(reportPath, 'utf8')) as ChildReport
    }

    if (hasSettled()) {
      break
    }

    await new Promise((resolve) => {
      setTimeout(resolve, 50)
    })
  }

  throw new Error('spawned Cypress process did not report its arguments')
}

const nobodyGroup = (): string => {
  const passwd = spawnSync('getent', ['passwd', 'nobody'], { encoding: 'utf8' })
  const gid = passwd.stdout.split(':')[3]
  const group = spawnSync('getent', ['group', gid], { encoding: 'utf8' })

  return group.stdout.split(':')[0]
}

// The command line file is world-readable. The environment file is not.
// Reading as another account is the check a local user can actually perform.
const readAsNobody = (procFile: string): { status: number | null, body: Buffer } => {
  const result = spawnSync('setpriv', [
    '--reuid=nobody',
    `--regid=${nobodyGroup()}`,
    '--init-groups',
    '--inh-caps=-all',
    'cat',
    procFile,
  ])

  return {
    status: result.status,
    body: result.stdout ?? Buffer.alloc(0),
  }
}

const assertRecordKeyStaysOffArgv = async (report: ChildReport, recordKey: string, projectDir: string): Promise<void> => {
  const leakedInArgv = report.argv.some((arg) => {
    return arg.includes(recordKey) || arg.includes(FLAG_RECORD_KEY_PLACEHOLDER) || arg.includes(ENV_RECORD_KEY_PLACEHOLDER)
  })

  expect(leakedInArgv).toBe(false)
  expect(report.recordKey).toBe(recordKey)
  expect(report.argv.some((arg) => arg.includes(projectDir))).toBe(true)

  if (process.platform !== 'linux') {
    return
  }

  const cmdlinePath = `/proc/${report.pid}/cmdline`
  const environPath = `/proc/${report.pid}/environ`
  const cmdline = await fsp.readFile(cmdlinePath)
  const cmdlineMode = (await fsp.stat(cmdlinePath)).mode
  const environMode = (await fsp.stat(environPath)).mode

  expect(cmdline.includes(recordKey)).toBe(false)
  expect(cmdline.includes(projectDir)).toBe(true)
  expect(cmdlineMode & 0o004).toBe(0o004)
  expect(environMode & 0o004).toBe(0)

  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    const visibleCommandLine = readAsNobody(cmdlinePath)
    const visibleEnvironment = readAsNobody(environPath)

    expect(visibleCommandLine.status).toBe(0)
    expect(visibleCommandLine.body.includes(Buffer.from(recordKey))).toBe(false)
    expect(visibleEnvironment.status).not.toBe(0)
  }
}

// A shebang script can be the Cypress executable on Unix. Windows needs a real
// executable, so there the same argument list is launched through the
// ELECTRON_RUN_AS_NODE branch.
const installRunBinary = async (root: string, mode: 'executable' | 'electron-as-node'): Promise<void> => {
  const asNode = mode === 'electron-as-node' || process.platform === 'win32'

  vi.stubEnv('CYPRESS_RUN_BINARY', asNode ? await writeElectronAsNodeBinary(root) : await writeShebangBinary(root))
  vi.stubEnv('CYPRESS_SKIP_VERIFY', 'true')
  vi.stubEnv('DISPLAY', ':99')
  vi.stubEnv('ELECTRON_RUN_AS_NODE', asNode ? '1' : '')
}

const launchRecordedRun = async (
  options: Record<string, unknown>,
  mode: 'executable' | 'electron-as-node',
): Promise<void> => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'cypress-record-key-'))
  const projectDir = path.join(root, 'project')
  const reportPath = path.join(root, 'report.json')
  const donePath = path.join(root, 'done')

  await fsp.mkdir(projectDir)
  await installRunBinary(root, mode)
  vi.stubEnv('RECORD_KEY_ARGV_REPORT', reportPath)
  vi.stubEnv('RECORD_KEY_ARGV_DONE', donePath)

  let settled = false
  let runError: unknown
  const pending = run.start({
    project: projectDir,
    ...options,
  }).then(() => {
    settled = true
  }, (err: unknown) => {
    settled = true
    runError = err
  })

  try {
    const report = await waitForReport(reportPath, () => settled)
    const expectedKey = typeof options.key === 'string' ? options.key : RECORD_KEY_PLACEHOLDER

    await assertRecordKeyStaysOffArgv(report, expectedKey, projectDir)
  } finally {
    await fsp.writeFile(donePath, 'done')
    await pending
    await fsp.rm(root, { recursive: true, force: true })
  }

  if (runError) {
    throw runError
  }
}

describe('recorded run record key', () => {
  beforeEach(() => {
    vi.unstubAllEnvs()
    clearRecordKeyEnv()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    clearRecordKeyEnv()
  })

  it('keeps CYPRESS_RECORD_KEY off the desktop app command line', async () => {
    vi.stubEnv('CYPRESS_RECORD_KEY', RECORD_KEY_PLACEHOLDER)

    await launchRecordedRun({}, 'executable')
  })

  it('keeps an explicit record key off the desktop app command line and still passes it in the environment', async () => {
    await launchRecordedRun({ key: RECORD_KEY_PLACEHOLDER }, 'executable')
  })

  it('uses the explicit record key when the environment names a different one', async () => {
    vi.stubEnv('CYPRESS_RECORD_KEY', ENV_RECORD_KEY_PLACEHOLDER)

    await launchRecordedRun({ key: FLAG_RECORD_KEY_PLACEHOLDER }, 'executable')
  })

  it('keeps a record key parsed from --key off the desktop app command line', async () => {
    const options = await cli.parseRunCommand(['cypress', 'run', '--key', RECORD_KEY_PLACEHOLDER])

    await launchRecordedRun(options, 'executable')
  })

  it('keeps a record key parsed from --key= off the desktop app command line', async () => {
    const options = await cli.parseRunCommand(['cypress', 'run', `--key=${RECORD_KEY_PLACEHOLDER}`])

    await launchRecordedRun(options, 'executable')
  })

  it('keeps the module API record key off the desktop app command line', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'cypress-record-key-'))
    const projectDir = path.join(root, 'project')
    const reportPath = path.join(root, 'report.json')
    const donePath = path.join(root, 'done')

    await fsp.mkdir(projectDir)
    await installRunBinary(root, 'executable')
    vi.stubEnv('RECORD_KEY_ARGV_REPORT', reportPath)
    vi.stubEnv('RECORD_KEY_ARGV_DONE', donePath)

    let settled = false
    const pending = runModuleApi({
      project: projectDir,
      key: RECORD_KEY_PLACEHOLDER,
    }).then(() => {
      settled = true
    }, () => {
      settled = true
    })

    try {
      const report = await waitForReport(reportPath, () => settled)

      await assertRecordKeyStaysOffArgv(report, RECORD_KEY_PLACEHOLDER, projectDir)
    } finally {
      await fsp.writeFile(donePath, 'done')
      await pending
      await fsp.rm(root, { recursive: true, force: true })
    }
  })

  it.each([
    'npm_config_CYPRESS_RECORD_KEY',
    'npm_config_cypress_record_key',
    'npm_package_config_CYPRESS_RECORD_KEY',
  ])('keeps a record key read from %s off the desktop app command line', async (name) => {
    vi.stubEnv(name, RECORD_KEY_PLACEHOLDER)

    await launchRecordedRun({}, 'executable')
  })

  it('keeps the record key off the command line when the binary runs as Node', async () => {
    vi.stubEnv('CYPRESS_RECORD_KEY', RECORD_KEY_PLACEHOLDER)

    await launchRecordedRun({}, 'electron-as-node')
  })
})
