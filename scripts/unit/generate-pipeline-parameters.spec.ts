import { describe, it, expect } from 'vitest'
import { execFileSync, spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'

const repoRoot = path.join(__dirname, '..', '..')
const script = path.join(repoRoot, '.circleci', 'scripts', 'generate-pipeline-parameters.sh')

const readPackageJson = (dir: string) => JSON.parse(fs.readFileSync(path.join(repoRoot, dir, 'package.json'), 'utf8'))

// `--scope=cypress --scope @packages/{a,b}` becomes `['cypress', '@packages/a', '@packages/b']`
const rootTestScopes = (): string[] => {
  const { scripts } = readPackageJson('.')

  return [...scripts.test.matchAll(/--scope[= ](\S+)/g)].flatMap(([, scope]) => {
    const braces = scope.match(/^([^{]*)\{([^}]*)\}$/)

    return braces ? braces[2].split(',').map((name) => `${braces[1]}${name}`) : [scope]
  })
}

const workspaceDirsByName = (): Map<string, string> => {
  const { workspaces } = readPackageJson('.')

  return new Map(workspaces.packages
  .flatMap((pattern: string) => fs.globSync(`${pattern}/package.json`, { cwd: repoRoot }))
  .map((pkgPath: string) => {
    const dir = path.dirname(pkgPath)

    return [readPackageJson(dir).name, dir]
  }))
}

// Drops inherited GIT_* variables, which a git hook sets and which would point
// these commands at the caller's repository, and ignores the caller's git
// config, so commit signing or global hooks can't fail the scratch commits.
const isolatedEnv = (): NodeJS.ProcessEnv => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))

  return { ...env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1' }
}

const git = (cwd: string, ...args: string[]) => {
  execFileSync('git', ['-c', 'user.name=Jordan Avery', '-c', 'user.email=jordan.avery@example.com', ...args], { cwd, env: isolatedEnv(), stdio: 'ignore' })
}

// By default runs the script the way a GitHub push to develop does, so it diffs
// against HEAD~1 and never fetches from GitHub. An `undefined` value unsets that
// variable.
const parametersForChange = (changedFile: string, envOverrides: Record<string, string | undefined> = {}) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pipeline-params-'))

  try {
    git(cwd, 'init', '-q')
    git(cwd, 'commit', '-q', '--allow-empty', '-m', 'base')
    fs.mkdirSync(path.join(cwd, path.dirname(changedFile)), { recursive: true })
    fs.writeFileSync(path.join(cwd, changedFile), 'export {}\n')
    git(cwd, 'add', '.')
    git(cwd, 'commit', '-q', '-m', 'change')

    const env = { ...isolatedEnv(), CIRCLE_BRANCH: 'develop', CIRCLE_USERNAME: 'jordan-avery', TRIGGER_TYPE: 'github_oauth', BASE_REVISION: '', RUN_ALL_JOBS: 'false', ...envOverrides }
    const { status, stdout, stderr } = spawnSync('bash', [script], {
      cwd,
      encoding: 'utf8',
      env: Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined)),
    })

    expect(status, stderr).toBe(0)

    return { parameters: JSON.parse(stdout), stderr }
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true })
  }
}

// NOTE: CircleCI only runs this script on Linux, but windows-unit-tests also
// picks up this spec, where `bash` may be WSL's and the script may have CRLF
// line endings.
describe.skipIf(process.platform === 'win32')('generate-pipeline-parameters.sh', () => {
  // A scope that isn't a real workspace name, such as an unexpanded
  // `@packages/{a,b}`, fails the next test, so this only has to catch the
  // parser finding nothing at all.
  it('finds the workspaces the root test script covers', () => {
    expect(rootTestScopes()).not.toHaveLength(0)
  })

  // The unit-tests job runs the root `yarn test`, so a change to any workspace
  // it covers has to turn that job on. Otherwise the change merges untested and
  // fails first in the scheduled develop run, which turns everything on.
  it('runs unit-tests for a change to every workspace the root test script covers', { timeout: 60000 }, () => {
    const dirs = workspaceDirsByName()

    const missing = rootTestScopes().filter((name) => {
      const dir = dirs.get(name)

      expect(dir, `no workspace named ${name}`).toBeTypeOf('string')

      const { parameters, stderr } = parametersForChange(`${dir}/test/unit/example.spec.ts`)

      // A push falls back to running everything for an unmapped path, which
      // would turn unit-tests on without the mapping doing it.
      return parameters['run-unit-tests'] !== true || stderr.includes('unrecognized path')
    })

    expect(missing, `set unit_tests=true in generate-pipeline-parameters.sh for: ${missing.join(', ')}`).toStrictEqual([])
  })

  describe('trigger type', () => {
    const driverChange = 'packages/driver/src/cy/example.ts'

    it.each(['github_oauth', 'github_app'])('path-filters a %s push to develop', (triggerType) => {
      const { parameters } = parametersForChange(driverChange, { TRIGGER_TYPE: triggerType })

      expect(parameters['run-driver-tests']).toBe(true)
      expect(parameters['run-server-tests']).toBe(false)
      expect(parameters['bot-approval-required']).toBe(false)
    })

    it.each(['github_oauth', 'github_app'])('requires bot approval for a %s push with no CircleCI user', (triggerType) => {
      const { parameters } = parametersForChange(driverChange, { TRIGGER_TYPE: triggerType, CIRCLE_USERNAME: undefined })

      expect(parameters['bot-approval-required']).toBe(true)
    })

    it.each(['api', 'schedule', 'webhook', undefined])('runs every job on develop for trigger type %s', (triggerType) => {
      const { parameters, stderr } = parametersForChange(driverChange, { TRIGGER_TYPE: triggerType, CIRCLE_USERNAME: undefined })

      expect(stderr).toContain('is not a VCS push')
      expect(parameters['run-server-tests']).toBe(true)
      expect(parameters['bot-approval-required']).toBe(false)
    })
  })
})
