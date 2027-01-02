import _ from 'lodash'
import assert from 'assert'
import path from 'path'
import Debug from 'debug'
import minimist from 'minimist'
import { getBreakingRootKeys, getPublicConfigKeys, coerce } from '@packages/config'

import * as proxyUtil from './proxy'
import * as errors from '../errors'

const debug = Debug('cypress:server:args')

const nestedObjectsInCurlyBracesRe = /\{(.+?)\}/g
const nestedArraysInSquareBracketsRe = /\[(.+?)\]/g
const everythingAfterFirstEqualRe = /=(.*)/

const allowList = [
  'autoCancelAfterFailures',
  'apiKey',
  'appPath',
  'browser',
  'ci',
  'ciBuildId',
  'config',
  'configFile',
  'cwd',
  'emitWhenReady',
  'env',
  'expose',
  'execPath',
  'exit',
  'exitWithCode',
  'global',
  'group',
  'headed',
  'headless',
  'inspectBrk',
  'key',
  'mode',
  'outputPath',
  'parallel',
  'passWithNoTests',
  'ping',
  'port',
  'posixExitCodes',
  'project',
  'proxySource',
  'quiet',
  'record',
  'reporter',
  'reporterOptions',
  'returnPkg',
  'runMode',
  'runnerUi',
  'noRunnerUi',
  'runProject',
  'shard',
  'smokeTest',
  'spec',
  'tag',
  'testingType',
  'updating',
  'userNodePath',
  'userNodeVersion',
  'version',
  'workerIndex',
  'workers',
] as const

/** Parsed CLI argv object returned by {@link toObject}. */
export type ParsedCypressArgv = Record<string, unknown> & {
  _: string[]
  cwd: string
  invokedFromCli: boolean
  config: Record<string, unknown>
}

const isRecord = (value: unknown): value is Record<string, unknown> => _.isObject(value)

// returns true if the given string has double quote character "
// only at the last position.
const hasStrayEndQuote = (s: string): boolean => {
  const quoteAt = s.indexOf('"')

  return quoteAt === (s.length - 1)
}

const removeLastCharacter = (s: string): string => {
  return s.substring(0, s.length - 1)
}

const normalizeBackslash = (s: string): string => {
  if (hasStrayEndQuote(s)) {
    return removeLastCharacter(s)
  }

  return s
}

/**
 * remove stray double quote from runProject and other path properties
 * due to bug in NPM passing arguments with backslash at the end
 * @see https://github.com/cypress-io/cypress/issues/535
 *
 */
export const normalizeBackslashes = <T extends Record<string, unknown>>(options: T): T => {
  // these properties are paths and likely to have backslash on Windows
  const pathProperties = ['runProject', 'project', 'appPath', 'execPath', 'configFile'] as const

  const values: Record<string, unknown> = options

  pathProperties.forEach((property) => {
    const value = values[property]

    // sometimes a string parameter might get parsed into a boolean
    // for example "--project ''" will be transformed in "project: true"
    // which we should treat as undefined
    if (typeof value === 'string') {
      values[property] = normalizeBackslash(value)
    } else {
      delete values[property]
    }
  })

  return options
}

const stringify = (val: unknown): string => {
  if (_.isObject(val)) {
    return JSON.stringify(val)
  }

  return String(val)
}

const strToArray = (str: string): unknown => {
  const parsed = tryJSONParse(str)

  if (parsed) {
    return parsed
  }

  return str.split(',')
}

// swap out comma's for bars
const commasToPipes = (match: string): string => {
  return match.split(',').join('|')
}

// convert foo=bar|version=1.2.3 to
// foo=bar,version=1.2.3
const pipesToCommas = (str: string): string => {
  return str.split('|').join(',')
}

const tryJSONParse = (str: string): unknown => {
  try {
    // https://github.com/cypress-io/cypress/issues/6891
    return JSON.parse(str) === Infinity ? null : JSON.parse(str)
  } catch {
    return null
  }
}

const JSONOrCoerce = (str: string): unknown => {
  // valid JSON? horray
  const parsed = tryJSONParse(str)

  if (parsed) {
    // a number that does not round-trip back to the exact input text
    // (for example "1.10", "12e3", or a long id that loses precision)
    // falls through to coerce, which keeps it as a string
    if (typeof parsed !== 'number' || String(parsed) === str) {
      return parsed
    }
  }

  // convert bars back to commas
  const withCommas = pipesToCommas(str)

  // try to parse again?
  const parsed2 = tryJSONParse(withCommas)

  if (parsed2) {
    if (typeof parsed2 !== 'number' || String(parsed2) === withCommas) {
      return parsed2
    }
  }

  // nupe :-(
  return coerce(withCommas)
}

const sanitizeAndConvertNestedArgs = (arg: unknown, argName: string): unknown => {
  assert(_.isString(argName) && Boolean(argName), 'missing config argName to be parsed')

  try {
    if (typeof arg === 'object') {
      return arg
    }

    const str = String(arg)

    // if this is valid JSON then just
    // parse it and call it a day
    const parsed = tryJSONParse(str)

    if (parsed) {
      return parsed
    }

    // invalid JSON, so assume mixed usage
    // first find foo={a:b,b:c} and bar=[1,2,3]
    // syntax and turn those into
    // foo: a:b|b:c
    // bar: 1|2|3

    return _
    .chain(str)
    .replace(nestedObjectsInCurlyBracesRe, commasToPipes)
    .replace(nestedArraysInSquareBracketsRe, commasToPipes)
    // split only on commas that start a new key=value pair
    .split(/,(?=[^,]*=)/)
    .map((pair): [string, unknown] => {
      const [key, value] = pair.split(everythingAfterFirstEqualRe)

      if (value === undefined) {
        throw new Error(`expected a key=value pair, got: ${pair}`)
      }

      return [key, JSONOrCoerce(value)]
    })
    .fromPairs()
    .value()
  } catch (err) {
    debug('could not pass config %s value %s', argName, arg)
    debug('error %o', err)

    return errors.throwErr('COULD_NOT_PARSE_ARGUMENTS', argName, stringify(arg), 'Cannot parse as valid JSON')
  }
}

/**
 * Parses the '--spec' cli parameter to return an array of valid patterns.
 */
const parseSpecArgv = (pattern: string): string[] => {
  const TOKENS = {
    OPEN: ['{', '['],
    CLOSE: ['}', ']'],
  }
  const hasToken = [...TOKENS.OPEN, ...TOKENS.CLOSE].some((t) => {
    return pattern.includes(t)
  })
  const hasComma = pattern.includes(',')

  const sliceAndMutate = (str: string, end: number): [string, string, number] => {
    return [
      str.slice(0, end),
      str.substring(end, str.length),
      str.slice(0, end).length,
    ]
  }

  const sanitizeFinalPath = (p: string): string => {
    return p.split('')[0] === ',' ? p.substring(1, p.length) : p
  }

  if (!hasToken) {
    return pattern.split(',')
  }

  if (!hasComma) {
    return [pattern]
  }

  // Get comma rules.
  const opens: number[] = []
  const closes: number[] = []
  const rules = pattern
  .split('')
  .map((token, index) => {
    if (TOKENS.OPEN.includes(token)) {
      opens.push(index)
    }

    if (TOKENS.CLOSE.includes(token)) {
      closes.push(index)
    }

    if (token === ',') {
      const isBreakable =
          (!opens.length && !closes.length) ||
          (index > opens[opens.length - 1] &&
            index > closes[closes.length - 1] &&
            opens.length === closes.length)

      if (isBreakable) {
        return {
          comma: index,
          isBreakable: true,
        }
      }

      return {
        comma: index,
        isBreakable: false,
      }
    }

    return null
  })
  .filter((rule): rule is { comma: number, isBreakable: boolean } => rule != null)

  // Perform comma breaking logic.
  let carry = pattern
  let offset = 0
  const partial = rules
  .map((rule) => {
    if (!rule.isBreakable) {
      return null
    }

    const [res, mutated, offsettedBy] = sliceAndMutate(
      carry,
      rule.comma - offset,
    )

    offset += offsettedBy
    carry = mutated

    return res
  })
  .filter((s): s is string => Boolean(s))
  .map(sanitizeFinalPath)

  // In the end, carry will be left with the last path that hasn't been cut.
  return [...partial, sanitizeFinalPath(carry)]
}

/*
 * Certain config options (such as specPattern) are invalid at the root,
 * and can only be used inside a testing type. We want to be convenient
 * for the user though, so when they pass them in as CLI args, we
 * assume they're for the current testing type. This function moves
 * them from the root into the testing types they belong to, eg:
 * { specPattern: 'foo.js' }
 * ->
 * { e2e: { specPattern: 'foo.js' }, component: { specPattern: 'foo.js' } }
 */
const nestInvalidRootOptions = (config: Record<string, unknown>): void => {
  getBreakingRootKeys().forEach(({ name, testingTypes }) => {
    if (config[name] && testingTypes) {
      testingTypes.forEach((testingType) => {
        const testingTypeConfig = config[testingType] || {}

        if (!isRecord(testingTypeConfig)) {
          return errors.throwErr('COULD_NOT_PARSE_ARGUMENTS', 'config', stringify({ [testingType]: testingTypeConfig }), `${testingType} must be an object`)
        }

        testingTypeConfig[name] = config[name]
        config[testingType] = testingTypeConfig
      })

      delete config[name]
    }
  })
}

export function toObject (argv: string[]): ParsedCypressArgv {
  debug('argv array: %o', argv)

  const alias: Record<string, string> = {
    'api-key': 'apiKey',
    'app-path': 'appPath',
    'auto-cancel-after-failures': 'autoCancelAfterFailures',
    'ci-build-id': 'ciBuildId',
    'config-file': 'configFile',
    'emit-when-ready': 'emitWhenReady',
    'exec-path': 'execPath',
    'exit-with-code': 'exitWithCode',
    'inspect-brk': 'inspectBrk',
    'output-path': 'outputPath',
    'pass-with-no-tests': 'passWithNoTests',
    'proxy-source': 'proxySource',
    'reporter-options': 'reporterOptions',
    'return-pkg': 'returnPkg',
    'runner-ui': 'runnerUi',
    'run-mode': 'isTextTerminal',
    'run-project': 'runProject',
    'smoke-test': 'smokeTest',
    'testing-type': 'testingType',
    'posix-exit-codes': 'posixExitCodes',
    'worker-index': 'workerIndex',
  }

  // takes an array of args and converts
  // to an object
  const parsed = minimist(argv, {
    alias,
    // never cast the following CLI arguments
    string: ['ci-build-id', 'shard'],
  })

  debug('parsed argv options %o', { options: parsed })

  const allowed = _.pick(argv, allowList)

  // were we invoked from the CLI or directly?
  const invokedFromCli = Boolean(parsed.cwd)

  const coerced: Record<string, unknown> = _
  .chain(parsed)
  .defaults(allowed)
  .omit(_.keys(alias)) // remove aliases
  .extend({ invokedFromCli })
  .defaults({
    // set in case we
    // bypassed the cli
    cwd: process.cwd(),
  })
  .mapValues(coerce)
  .value()

  debug('argv parsed: %o', coerced)

  const options: ParsedCypressArgv = {
    ...coerced,
    _: parsed._,
    cwd: String(coerced.cwd),
    invokedFromCli,
    config: {},
  }

  // if we are updating we may have to pluck out the
  // appPath + execPath from the options._ because
  // in previous versions up until 0.14.0 these args
  // were not passed as dashes and instead were just
  // regular arguments
  if (options.updating && !options.appPath) {
    // take the last two arguments that were unknown
    // and apply them to both appPath + execPath
    const tail = options._.slice(-2)

    options.appPath = tail[0]
    options.execPath = tail[1]
  }

  const { spec } = options
  const { env, expose, reporterOptions, outputPath, tag, autoCancelAfterFailures } = options
  const project = options.project || options.runProject

  // if non-string key has been passed, set it to undefined
  // https://github.com/cypress-io/cypress/issues/14571
  if (typeof options.key !== 'string') {
    delete options.key
  }

  if (spec) {
    try {
      const resolvePath = (p: string): string => {
        return path.resolve(options.cwd, p)
      }

      // https://github.com/cypress-io/cypress/issues/8818
      // Sometimes spec is parsed to array. Because of that, we need check.
      if (typeof spec === 'string') {
        let specPattern = spec

        // clean up single quotes wrapping the spec for Windows users
        // https://github.com/cypress-io/cypress/issues/2298
        if (specPattern[0] === '\'' && specPattern[specPattern.length - 1] === '\'') {
          specPattern = specPattern.substring(1, specPattern.length - 1)
        }

        options.spec = parseSpecArgv(specPattern).map(resolvePath)
      } else if (Array.isArray(spec)) {
        options.spec = spec.map(resolvePath)
      } else {
        throw new TypeError(`expected spec to be a string or an array, got: ${typeof spec}`)
      }
    } catch (err) {
      debug('could not parse config spec value %s', spec)
      debug('error %o', err)

      return errors.throwErr('COULD_NOT_PARSE_ARGUMENTS', 'spec', stringify(spec), 'spec must be a string or comma-separated list')
    }
  }

  if (autoCancelAfterFailures && !((typeof autoCancelAfterFailures === 'number' && Number.isInteger(autoCancelAfterFailures)) || autoCancelAfterFailures === false)) {
    return errors.throwErr('COULD_NOT_PARSE_ARGUMENTS', 'auto-cancel-after-failures', stringify(autoCancelAfterFailures), 'auto-cancel-after-failures must be an integer or false')
  }

  if (tag) {
    options.tag = typeof tag === 'string' ? strToArray(tag) : tag
  }

  if (env) {
    options.env = sanitizeAndConvertNestedArgs(env, 'env')
  }

  if (expose) {
    options.expose = sanitizeAndConvertNestedArgs(expose, 'expose')
  }

  const proxySource = proxyUtil.loadSystemProxySettings()

  if (process.env.HTTP_PROXY) {
    if (proxySource) {
      options.proxySource = proxySource
    }

    options.proxyServer = process.env.HTTP_PROXY
    options.proxyBypassList = process.env.NO_PROXY
  }

  if (reporterOptions) {
    options.reporterOptions = sanitizeAndConvertNestedArgs(reporterOptions, 'reporterOptions')
  }

  if (coerced.config) {
    const config = sanitizeAndConvertNestedArgs(coerced.config, 'config')

    // a JSON primitive such as `--config 5` parses, but holds no config options
    if (isRecord(config)) {
      options.config = config
    }
  }

  // A user may pass in config options that are valid for
  // a specific testing type, but invalid at the root level.
  // We nest these automatically, making the assumption that
  // we know what they meant.
  nestInvalidRootOptions(options.config)

  // get a list of the available config keys
  const configKeys = getPublicConfigKeys()

  // and if any of our options match this
  const configValues = _.pick(options, configKeys)

  // then set them on config
  // this solves situations where we accept
  // root level arguments which also can
  // be set in configuration
  _.extend(options.config, configValues)

  configKeys.forEach((key) => {
    delete options[key]
  })

  normalizeBackslashes(options)
  debug('options %o', options)

  if (project && typeof project === 'string') {
    options.projectRoot = path.resolve(options.cwd, project)
  }

  // normalize output path from previous current working directory
  if (outputPath) {
    options.outputPath = path.resolve(options.cwd, String(outputPath))
  }

  if (options.smokeTest) {
    options.pong = options.ping
  }

  debug('argv options: %o', options)

  return options
}

export function toArray (obj: Record<string, unknown> = {}): string[] {
  // goes in reverse, takes an object
  // and converts to an array by picking
  // only the allowed properties and
  // mapping them to include the argument
  return _.map(_.pick(obj, allowList), (val, key) => {
    return `--${key}=${stringify(val)}`
  })
}
