import _ from 'lodash'
import execa from 'execa'
import type { ExecaReturnValue } from 'execa'
import semver from 'semver'
import { beforeEach, describe, expect, it } from 'vitest'
import pkg from '../../package.json'

const anyLineWithCaret = (str) => {
  return str[0] === '>'
}

const clean = (str) => {
  // Drops blank lines and the `> script` lines npm echoes before running a script.
  return _
  .chain(str)
  .split('\n')
  .compact()
  .reject(anyLineWithCaret)
  .join('\n')
  .value()
}

const env = _.omit(process.env, 'CYPRESS_DEBUG')

// With `reject: false`, execa resolves to its error object when the command
// fails, but types the result as a plain `ExecaReturnValue` either way.
const failureMessage = (result: ExecaReturnValue): string | undefined => {
  return 'message' in result && typeof result.message === 'string' ? result.message : undefined
}

// spawning child processes takes a while
describe('CLI Interface', { timeout: 20_000 }, () => {
  it('writes out ping value and exits', async () => {
    const { stdout } = await execa('npm', ['run', 'dev', '--', '--cwd=/foo/bar', '--smoke-test', '--ping=12345'], { env, extendEnv: false })

    expect(clean(stdout)).toBe('12345')
  })

  // This fails on MacOS due to an apparent limit on the buffer size of stdout
  it('writes out package.json and exits', async () => {
    const { stdout } = await execa('npm', ['run', 'dev', '--', '--return-pkg'], { env, extendEnv: false })
    const json = JSON.parse(clean(stdout))

    expect(json.name).toBe('cypress')
    expect(json.productName, stdout).toBe('Cypress')
  })

  // The spawned Electron process's exit code has to reach the caller, or a run
  // with failing tests exits 0 and CI reports it as passing.
  describe('exit codes', () => {
    describe('from start script command', () => {
      it('exits with code 22', async () => {
        const result = await execa(`${pkg.scripts.dev} --exit-with-code=22`, { shell: true, reject: false })

        expect(result.exitCode, failureMessage(result)).toBe(22)
      })

      it('exits with code 0', async () => {
        const result = await execa(`${pkg.scripts.dev} --exit-with-code=0`, { shell: true, reject: false })

        expect(result.exitCode, failureMessage(result)).toBe(0)
      })
    })

    describe('through NPM script', () => {
      let npmVersion: string

      /**
       * In certain versions of npm, code with an exit code of 10 (Internal Runtime Javascript Failure)
       * is ultimately displayed as an exit code of 1 (Uncaught Runtime Exception).
       * This seems to occur before Node 7 / NPM 4 and between Node 14/ NPM 7 and Node 16 / NPM 8.
       * Please see https://github.com/arzzen/all-exit-error-codes/blob/master/programming-languages/javascript/nodejs.md
       * for more details.
       */
      const doesNpmObscureInternalExitCode = (): boolean => {
        return semver.lt(npmVersion, '4.0.0') || (semver.gt(npmVersion, '6.0.0') && semver.lt(npmVersion, '8.0.0'))
      }

      beforeEach(() => {
        return execa('npm', ['-version'])
        .then((val) => val.stdout)
        .then((version) => {
          npmVersion = version

          expect(npmVersion).toBeTypeOf('string')
        })
      })

      it('passes a non-zero exit code through npm', async () => {
        const expectedCode = doesNpmObscureInternalExitCode() ? 1 : 10
        const result = await execa('npm', ['run', 'dev', '--', '--exit-with-code=10'], { reject: false })

        expect(result.exitCode, failureMessage(result)).toBe(expectedCode)
      })

      it('npm passes on 0 exit code', async () => {
        const result = await execa('npm', ['run', 'dev', '--', '--exit-with-code=0'], { reject: false })

        expect(result.exitCode, failureMessage(result)).toBe(0)
      })
    })
  })
})
