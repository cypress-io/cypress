import _ from 'lodash'
import Debug from 'debug'
import util from '../util'
import { start as spawnStart } from './spawn'
import { start } from '../tasks/verify'
import { exitWithError, errors } from '../errors'
import { processTestingType, throwInvalidOptionError, checkConfigFile } from './shared'

const debug = Debug('cypress:cli:run')

/**
 * Typically a user passes a string path to the project.
 * But "cypress open" allows using `false` to open in global mode,
 * and the user can accidentally execute `cypress run --project false`
 * which should be invalid.
 */
const isValidProject = (v: any): boolean => {
  if (typeof v === 'boolean') {
    return false
  }

  if (v === '' || v === 'false' || v === 'true') {
    return false
  }

  return true
}

/**
 * Maps options collected by the CLI
 * and forms list of CLI arguments to the server.
 *
 * Note: there is lightweight validation, with errors
 * thrown synchronously.
 *
 * @returns {string[]} list of CLI arguments
 */
const processRunOptions = (options: any = {}): string[] => {
  debug('processing run options %o', options)

  if (!isValidProject(options.project)) {
    debug('invalid project option %o', { project: options.project })

    return throwInvalidOptionError(errors.invalidRunProjectPath)
  }

  const args: string[] = ['--run-project', options.project]

  if (options.autoCancelAfterFailures || options.autoCancelAfterFailures === 0 || options.autoCancelAfterFailures === false) {
    args.push('--auto-cancel-after-failures', options.autoCancelAfterFailures)
  }

  if (options.browser) {
    args.push('--browser', options.browser)
  }

  if (options.ciBuildId) {
    args.push('--ci-build-id', options.ciBuildId)
  }

  if (options.config) {
    args.push('--config', options.config)
  }

  if (options.configFile !== undefined) {
    checkConfigFile(options)
    args.push('--config-file', options.configFile)
  }

  if (options.env) {
    args.push('--env', options.env)
  }

  if (options.expose) {
    args.push('--expose', options.expose)
  }

  if (options.exit === false) {
    args.push('--no-exit')
  }

  if (options.group) {
    args.push('--group', options.group)
  }

  if (options.headed) {
    args.push('--headed', options.headed)
  }

  if (options.headless) {
    if (options.headed) {
      return throwInvalidOptionError(errors.incompatibleHeadlessFlags)
    }

    args.push('--headed', String(!options.headless))
  }

  // if key is set use that - else attempt to find it by environment variable
  if (options.key == null) {
    debug('--key is not set, looking up environment variable CYPRESS_RECORD_KEY')
    options.key = util.getEnv('CYPRESS_RECORD_KEY')
  }

  // if we have a key assume we're in record mode
  if (options.key) {
    args.push('--key', options.key)
  }

  if (options.outputPath) {
    args.push('--output-path', options.outputPath)
  }

  if (options.parallel) {
    args.push('--parallel')
  }

  if (options.enableGpu) {
    args.push('--enable-gpu')
  }

  if (options.passWithNoTests) {
    args.push('--pass-with-no-tests')
  }

  if (options.posixExitCodes) {
    args.push('--posix-exit-codes')
  }

  if (options.port) {
    args.push('--port', options.port)
  }

  if (options.quiet) {
    args.push('--quiet')
  }

  if (options.workers != null) {
    args.push('--workers', options.workers)
  }

  if (options.shard != null) {
    args.push('--shard', options.shard)
  }

  // if record is defined and we're not
  // already in ci mode, then send it up
  if (options.record != null) {
    args.push('--record', options.record)
  }

  // if we have a specific reporter push that into the args
  if (options.reporter) {
    args.push('--reporter', options.reporter)
  }

  // if we have a specific reporter push that into the args
  if (options.reporterOptions) {
    args.push('--reporter-options', options.reporterOptions)
  }

  if (options.runnerUi != null) {
    args.push('--runner-ui', options.runnerUi)
  }

  // if we have specific spec(s) push that into the args
  if (options.spec) {
    args.push('--spec', options.spec)
  }

  if (options.tag) {
    args.push('--tag', options.tag)
  }

  if (options.inspect) {
    args.push('--inspect')
  }

  if (options.inspectBrk) {
    args.push('--inspectBrk')
  }

  args.push(...processTestingType(options))

  return args
}

const runModule = {
  processRunOptions,
  isValidProject,
  // resolves with the number of failed tests
  async start (options: any = {}): Promise<any> {
    _.defaults(options, {
      key: null,
      spec: null,
      reporter: null,
      reporterOptions: null,
      project: process.cwd(),
    })

    function run (): any {
      try {
        const args = processRunOptions(options)

        debug('run to spawn.start args %j', args)

        return spawnStart(args, {
          dev: options.dev,
          headless: !options.headed,
        })
      } catch (err: any) {
        if (err.details) {
          return exitWithError(err.details)()
        }

        throw err
      }
    }

    if (options.dev) {
      return run()
    }

    await start()

    return run()
  },
}

export default runModule
