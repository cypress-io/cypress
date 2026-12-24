import _ from 'lodash'
import { resolveDevelopmentCloudWorkspaceUrl } from '@packages/config'

const app_config = require('../../config/app.json')

const environment = process.env.CYPRESS_CONFIG_ENV || process.env.CYPRESS_INTERNAL_ENV || 'development'

export const apiUrl: string = resolveDevelopmentCloudWorkspaceUrl(app_config[environment].api_url, environment)

const CLOUD_ENDPOINTS = {
  api: '',
  auth: 'auth',
  ping: 'ping',
  runs: 'runs',
  instances: 'runs/:id/instances',
  instanceTests: 'instances/:id/tests',
  instanceResults: 'instances/:id/results',
  instanceStdout: 'instances/:id/stdout',
  instanceArtifacts: 'instances/:id/artifacts',
  captureProtocolErrors: 'capture-protocol/errors',
  studioSession: 'studio/session',
  studioErrors: 'studio/errors',
  cyPromptSession: 'cy-prompt/session',
  cyPromptErrors: 'cy-prompt/errors',
  exceptions: 'exceptions',
  telemetry: 'telemetry',
} as const

const parseArgs = function (url: URL, args: any[] = []) {
  _.each(args, (value) => {
    if (_.isObject(value)) {
      // `{ tag: null }` becomes `tag=`; URLSearchParams would stringify it to `tag=null`
      _.forIn(value, (queryValue, key) => url.searchParams.set(key, queryValue ?? ''))

      return
    }

    if (_.isString(value) || _.isNumber(value)) {
      url.pathname = url.pathname.replace(':id', String(value))

      return
    }
  })

  return url
}

const _makeRoutes = (baseUrl: string, routes: typeof CLOUD_ENDPOINTS) => {
  return _.mapValues(routes, (value) => {
    return (...args: any[]): string => {
      let url = new URL(baseUrl)

      if (value) {
        url.pathname = value
      }

      if (args.length) {
        url = parseArgs(url, args)
      }

      return url.toString()
    }
  })
}

export const apiRoutes = _makeRoutes(apiUrl, CLOUD_ENDPOINTS)

export const makeRoutes = (baseUrl) => _makeRoutes(baseUrl, CLOUD_ENDPOINTS)
