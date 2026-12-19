import _ from 'lodash'
import { toBoolean } from 'underscore.string'
import { getRemoteRunnerOrigin, origin } from '@packages/network-tools'
import type { TestingType } from '@packages/types'

export const hideKeys = (token?: string | number | boolean) => {
  if (!token) {
    return
  }

  if (typeof token !== 'string') {
    // maybe somehow we passes key=true?
    // https://github.com/cypress-io/cypress/issues/14571
    return
  }

  return [
    token.slice(0, 5),
    token.slice(-5),
  ].join('...')
}

const getRootUrl = (obj: any, proxyUrl: string, testingType?: TestingType) => {
  if (!obj.baseUrl) {
    return proxyUrl
  }

  // the experimental driver serves the runner on the app's site and never moves it. Component testing
  // keeps it on the dev server's origin, since the spec runs in the AUT and reads `parent.Cypress`
  if (obj.experimentalDriver === true && testingType !== 'component') {
    return getRemoteRunnerOrigin(obj.baseUrl, obj.port)
  }

  return origin(obj.baseUrl)
}

export function setUrls (obj: any, testingType?: TestingType) {
  obj = _.clone(obj)

  // TODO: rename this to be proxyServer
  const proxyUrl = `http://localhost:${obj.port}`

  const rootUrl = getRootUrl(obj, proxyUrl, testingType)

  return {
    ...obj,
    proxyUrl,
    browserUrl: rootUrl + obj.clientRoute,
    reporterUrl: rootUrl + obj.reporterRoute,
  }
}

// https://github.com/cypress-io/cypress/issues/6810
const toArray = (value: any) => {
  const valueIsNotStringOrArray = typeof (value) !== 'string' || (value[0] !== '[' && value[value.length - 1] !== ']')

  if (valueIsNotStringOrArray) {
    return
  }

  // '[foo,bar]' => ['foo', 'bar']
  const convertStringToArray = () => value.substring(1, value.length - 1).split(',')
  const arr = convertStringToArray()

  // The default `toString` array method returns one string containing each array element separated
  // by commas, but without '[' or ']'. If an environment variable is intended to be an array, it
  // will begin and end with '[' and ']' respectively. To correctly compare the value argument to
  // the value in `process.env`, the `toString` method must be updated to include '[' and ']'.
  // Default `toString()` on array: ['foo', 'bar'].toString() => 'foo,bar'
  // Custom `toString()` on array: ['foo', 'bar'].toString() => '[foo,bar]'
  arr.toString = () => `[${arr.join(',')}]`

  return arr
}

// https://github.com/cypress-io/cypress/issues/8818
// toArray() above doesn't handle JSON string properly.
// For example, '[{a:b,c:d},{e:f,g:h}]' isn't the parsed object but ['{a:b', 'c:d}', '{e:f', 'g:h}']. It's useless.
// Because of that, we check if the value is a JSON string.
const fromJson = (value: string) => {
  try {
    return JSON.parse(value)
  } catch (e) {
    // do nothing
  }
}

export const coerce = (value: any) => {
  const num = _.toNumber(value)

  if (_.invoke(num, 'toString') === value) {
    return num
  }

  const bool = toBoolean(value)

  if (_.invoke(bool, 'toString') === value) {
    return bool
  }

  const obj = fromJson(value)

  if (obj && typeof obj === 'object') {
    return obj
  }

  const arr = toArray(value)

  if (_.invoke(arr, 'toString') === value) {
    return arr
  }

  return value
}

export const isResolvedConfigPropDefault = (config: Record<string, any>, prop: string) => {
  return config.resolved[prop].from === 'default'
}
