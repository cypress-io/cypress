import _ from 'lodash'
import os from 'os'
import { AsyncResource } from 'async_hooks'
import debugModule from 'debug'
import request from '@cypress/request-promise'
import humanInterval from 'human-interval'

import * as RequestErrors from '@cypress/request-promise/errors'

import pkg from '@packages/root'

import { machineId } from '../machine_id'
import * as errors from '../../errors'

import Bluebird from 'bluebird'

import type { AfterSpecDurations } from '@packages/types'
import { agent } from '@packages/network'
import type { CombinedAgent } from '@packages/network'

import { apiUrl, apiRoutes, makeRoutes } from '../routes'
import { getText } from '../../util/status_code'
import * as enc from '../encryption'
import getEnvInformationForProjectRoot from '../environment'

import type { OptionsWithUrl } from 'request-promise'
import { fs } from '../../util/fs'
import ProtocolManager from '../protocol'
import type { ProjectBase } from '../../project-base'
import * as humanTime from '../../util/human_time'
import { PUBLIC_KEY_VERSION } from '../constants'

import { transformError } from './axios_middleware/transform_error'
import { DecryptionError } from './cloud_request_errors'
import { isNonRetriableCertErrorCode } from '../network/non_retriable_cert_error_codes'
import { filterRuntimeConfigForRecording } from '../../config'

// Import cloud validation types for better type safety
import type {
  PostRunRequest_v3Type as CreateRunRequestType,
  PostRunResponse_v3Type as CreateRunResponseType,
  PostRunInstanceRequest_v2Type as CreateInstanceRequestType,
  PostRunInstanceResponse_v2 as CreateInstanceResponse,
  PostInstanceResultsRequest_v1Type as PostInstanceResultsRequestType,
  PostInstanceResultsResponse_v1Type as PostInstanceResultsResponseType,
  PostInstanceTestsResponse_v1Type as PostInstanceTestsResponseType,
  PutInstanceResponse_v2Type as UpdateInstanceStdoutResponseType,
  PutInstanceStdoutRequest_v1Type as UpdateInstanceStdoutRequestType,
} from '../../validations/cloudValidations'

// Define response type for putInstanceArtifacts (returns z.ZodAny with resExample: {})
type PutInstanceArtifactsResponseType = any
const debug = debugModule('cypress:server:cloud:api')
const debugProtocol = debugModule('cypress:server:protocol')
const debugVerbose = debugModule('cypress-verbose:server:cloud:api')

const THIRTY_SECONDS = humanInterval('30 seconds')
const SIXTY_SECONDS = humanInterval('60 seconds')
const TWO_MINUTES = humanInterval('2 minutes')

function defaultTimeout () {
  return process.env.CYPRESS_INTERNAL_API_TIMEOUT && !isNaN(Number(process.env.CYPRESS_INTERNAL_API_TIMEOUT)) ? Number(process.env.CYPRESS_INTERNAL_API_TIMEOUT) : SIXTY_SECONDS
}

function retryDelays (): number[] {
  return process.env.API_RETRY_INTERVALS
    ? process.env.API_RETRY_INTERVALS.split(',').map(_.toNumber)
    : [THIRTY_SECONDS, SIXTY_SECONDS, TWO_MINUTES]
}

const runnerCapabilities = {
  'dynamicSpecsInSerialMode': true,
  'skipSpecAction': true,
  'protocolMountVersion': 2,
  'filterTestsAction': true,
}

let responseCache = {}

const CAPTURE_ERRORS = !process.env.CYPRESS_LOCAL_PROTOCOL_PATH

export interface CypressRequestOptions extends OptionsWithUrl {
  encrypt?: boolean | 'always' | 'signed'
  method: string
  cacheable?: boolean
}

// We extend the RequestPromiseOptions interface with our own properties in an
// ad-hoc manner. Declaring this extension allows us to use typedefs without
// having to modify the original type definitions (which would be incorrect)
declare module '@cypress/request-promise' {
  interface RequestPromiseOptions {
    cacheable?: boolean
    url?: string
    encrypt?: boolean | 'always' | 'signed'
  }
}

// TODO: migrate to fetch from @cypress/request
const rp = request.defaults((params, callback) => {
  let resp

  if (params.cacheable && (resp = getCachedResponse(params))) {
    debug('resolving with cached response for %o', { url: params.url })

    return Bluebird.resolve(resp)
  }

  _.defaults(params, {
    agent,
    proxy: null,
    gzip: true,
    cacheable: false,
    encrypt: false,
    rejectUnauthorized: true,
  })

  const headers = params.headers ??= {}

  _.defaults(headers, {
    'x-os-name': os.platform(),
    'x-cypress-version': pkg.version,
  })

  const method = params.method?.toLowerCase()

  // use %j argument to ensure deep nested properties are serialized
  debug(
    'request to url: %s with params: %j and token: %s',
    `${params.method} ${params.url}`,
    _.pick(params, 'body', 'headers'),
    params.auth && params.auth.bearer,
  )

  return Bluebird.try(async () => {
    // If we're encrypting the request, we generate the JWE
    // and set it to the JSON body for the request
    if (params.encrypt === true || params.encrypt === 'always') {
      const { secretKey, jwe } = await enc.encryptRequest(params)

      params.transform = async function (body, response) {
        const { statusCode } = response
        const throwStatusCodeErrWithResp = (message, responseBody) => {
          // `this` is the request-promise options that rp calls transform with
          // @ts-expect-error - StatusCodeError expects request's Options, which require url, but RequestPromiseOptions makes it optional
          throw new RequestErrors.StatusCodeError(response.statusCode, message, this, responseBody)
        }

        // response is valid and we are encrypting
        if (response.headers['x-cypress-encrypted'] || params.encrypt === 'always') {
          let decryptedBody

          try {
            decryptedBody = await enc.decryptResponse(body, secretKey)
          } catch (e) {
            // we failed decrypting the response...

            // if status code is >=500 or 404 remove body
            if (statusCode >= 500 || statusCode === 404) {
              // remove server responses and replace with basic status code text
              throwStatusCodeErrWithResp(getText(statusCode), body)
            }

            throw new DecryptionError(e.message)
          }

          // If we've hit an encrypted payload error case, we need to re-constitute the error
          // as it would happen normally, with the body as an error property
          if (response.statusCode > 400) {
            throwStatusCodeErrWithResp(decryptedBody, decryptedBody)
          }

          return decryptedBody
        }

        return body
      }

      params.body = jwe

      headers['x-cypress-encrypted'] = PUBLIC_KEY_VERSION
    }

    // @ts-expect-error - we're hoping that the method is valid here
    return request[method](params, callback).promise() as RequestPromise<any>
  })
  .then((resp) => {
    if (params.cacheable) {
      debug('caching response for ', params.url)
      cacheResponse(resp, params)
    }

    debug(`${params.method} ${params.url} response received`)
    debugVerbose('response: %o', resp)

    return resp
  })
})

const cacheResponse = (resp, params) => {
  return responseCache[params.url] = resp
}

const getCachedResponse = (params) => {
  return responseCache[params.url]
}

const retryWithBackoff = (fn, options: { displayRetryErrors?: boolean } = { displayRetryErrors: true }) => {
  if (process.env.DISABLE_API_RETRIES) {
    debug('api retries disabled')

    return Bluebird.try(() => fn(0))
  }

  const attempt = (retryIndex) => {
    return Bluebird
    .try(() => fn(retryIndex))
    .catch(RequestErrors.TransformError, (err) => {
      // Unroll the error thrown from within the transform
      throw err.cause
    })
    // Bluebird runs its callbacks from one shared queue, so without the binds a
    // retry warning can print in the async context of unrelated work, such as
    // another spec's capture instead of the background upload that retried.
    .catch(isRetriableError, AsyncResource.bind((err) => {
      const delays = retryDelays()

      if (retryIndex >= delays.length) {
        throw err
      }

      const delayMs = delays[retryIndex]

      if (options.displayRetryErrors) {
        errors.warning(
          'CLOUD_API_RESPONSE_FAILED_RETRYING', {
            delay: humanTime.long(delayMs, false),
            tries: delays.length - retryIndex,
            response: err,
          },
        )
      }

      retryIndex++

      return Bluebird
      .delay(delayMs)
      .then(AsyncResource.bind(() => {
        debug(`retry #${retryIndex} after ${delayMs}ms`)

        return attempt(retryIndex)
      }))
    }))
  }

  return attempt(0)
}

const tagError = function (err) {
  err.isApiError = true
  throw err
}

// retry on timeouts, 5xx errors, or any error without a status code
// including decryption errors
const isRetriableError = (err) => {
  if (err instanceof DecryptionError) {
    return false
  }

  if (err.cause?.code && isNonRetriableCertErrorCode(err.cause?.code)) {
    return false
  }

  return err instanceof Bluebird.TimeoutError ||
    (err.statusCode >= 500 && err.statusCode < 600) ||
    (err.statusCode == null)
}

function noProxyPreflightTimeout (): number {
  try {
    const timeoutFromEnv = Number(process.env.CYPRESS_INITIAL_PREFLIGHT_TIMEOUT)

    return isNaN(timeoutFromEnv) ? 5000 : timeoutFromEnv
  } catch (e: unknown) {
    return 5000
  }
}

// Use cloud validation types for better type safety
type CreateRunOptions = CreateRunRequestType & {
  projectRoot: string
  project: ProjectBase
  timeout?: number
}

// Use cloud validation types for better type safety
type CreateRunResponse = CreateRunResponseType

export type ArtifactMetadata = {
  url: string
  fileSize?: number | bigint
  uploadDuration?: number
  success: boolean
  error?: string
  errorStack?: string
}

export type ProtocolMetadata = ArtifactMetadata & {
  specAccess?: {
    size: number
    offset: number
  }
  afterSpecDurations?: AfterSpecDurations & {
    afterSpecTotal: number
  }
}

export type UpdateInstanceArtifactsPayload = {
  screenshots: ArtifactMetadata[]
  video?: ArtifactMetadata
  protocol?: ProtocolMetadata
}

type UpdateInstanceArtifactsOptions = {
  runId: string
  instanceId: string
  timeout?: number
}
interface DefaultPreflightResult {
  encrypt: true
}

interface PreflightWarning {
  message: string
}

interface CachedPreflightResult {
  encrypt: boolean
  apiUrl: string
  warnings?: PreflightWarning[]
}

let preflightResult: DefaultPreflightResult | CachedPreflightResult = {
  encrypt: true,
}

let recordRoutes = apiRoutes

// Potential todos: Refactor to named exports, refactor away from `this.` in exports,
// move individual exports to their own files & convert this to barrelfile

export default {
  rp,

  // For internal testing
  setPreflightResult (toSet: any): void {
    preflightResult = {
      ...preflightResult,
      ...toSet,
    }
  },

  resetPreflightResult (): void {
    recordRoutes = apiRoutes
    preflightResult = {
      encrypt: true,
    }
  },

  ping (): Bluebird<any> {
    return rp.get(apiRoutes.ping())
    .catch(tagError)
  },

  getAuthUrls (): Bluebird<any> {
    return rp.get({
      url: apiRoutes.auth(),
      json: true,
      cacheable: true,
      headers: {
        'x-route-version': '2',
      },
    })
    .catch(tagError)
  },

  createRun (options: CreateRunOptions): Bluebird<CreateRunResponse> {
    const preflightOptions = _.pick(options, ['projectId', 'projectRoot', 'ciBuildId', 'browser', 'testingType', 'parallel', 'timeout'])

    return this.sendPreflight(preflightOptions)
    .then((result) => {
      const { warnings } = result

      return retryWithBackoff((attemptIndex) => {
        const body = {
          ..._.pick(options, [
            'autoCancelAfterFailures',
            'ci',
            'specs',
            'commit',
            'group',
            'platform',
            'parallel',
            'ciBuildId',
            'projectId',
            'recordKey',
            'specPattern',
            'tags',
            'testingType',
          ]),
          runnerCapabilities,
        }

        return rp.post({
          body,
          url: recordRoutes.runs(),
          json: true,
          encrypt: preflightResult.encrypt,
          timeout: options.timeout ?? defaultTimeout(),
          headers: {
            'x-route-version': '4',
            'x-cypress-request-attempt': attemptIndex,
          },
        })
        .then((result) => {
          // Tack on any preflight warnings prior to run warnings
          if (warnings) {
            result.warnings = warnings.concat(result.warnings ?? [])
          }

          return result
        })
      })
    })
    .then(async (result: CreateRunResponse) => {
      const protocolManager = new ProtocolManager()

      const captureProtocolUrl = result.capture?.url || result.captureProtocolUrl

      options.project.protocolManager = protocolManager

      debugProtocol({ captureProtocolUrl })

      let script

      try {
        const protocolUrl = captureProtocolUrl || process.env.CYPRESS_LOCAL_PROTOCOL_PATH

        if (protocolUrl) {
          script = await this.getCaptureProtocolScript(protocolUrl)
        }
      } catch (e) {
        debugProtocol('Error downloading capture code', e)
        const error = new Error(`Error downloading capture code: ${e.message}`)

        if (CAPTURE_ERRORS) {
          protocolManager.addFatalError('getCaptureProtocolScript', error, [result.captureProtocolUrl])
        } else {
          throw e
        }
      }

      if (script && (options.testingType === 'e2e' || options.testingType === 'component')) {
        const config = options.project.getConfig()

        await options.project.protocolManager.prepareAndSetupProtocol(script, {
          runId: result.runId,
          projectId: options.projectId,
          testingType: options.testingType,
          cloudApi: {
            url: apiUrl,
            retryWithBackoff: this.retryWithBackoff,
            requestPromise: this.rp,
          },
          projectConfig: _.pick(config, ['devServerPublicPathRoute', 'port', 'proxyUrl', 'namespace']),
          mountVersion: runnerCapabilities.protocolMountVersion,
          debugData: options.project.configDebugData,
          mode: 'record',
        })
      }

      return result
    })
    .catch(RequestErrors.StatusCodeError, transformError)
    .catch(tagError)
  },

  createInstance (runId: string, body: CreateInstanceRequestType, timeout?: number): Bluebird<CreateInstanceResponse> {
    return retryWithBackoff((attemptIndex) => {
      return rp.post({
        body,
        url: recordRoutes.instances(runId),
        json: true,
        encrypt: preflightResult.encrypt,
        timeout: timeout ?? defaultTimeout(),
        headers: {
          'x-route-version': '5',
          'x-cypress-run-id': runId,
          'x-cypress-request-attempt': attemptIndex,
        },
      })
      .catch(RequestErrors.StatusCodeError, transformError)
      .catch(tagError)
    }) as Bluebird<CreateInstanceResponse>
  },

  postInstanceTests (options: { instanceId: string, runId: string, timeout?: number, config?: any, [key: string]: any }): Bluebird<PostInstanceTestsResponseType> {
    const { instanceId, runId, timeout, config, ...body } = options

    return retryWithBackoff((attemptIndex) => {
      return rp.post({
        url: recordRoutes.instanceTests(instanceId),
        json: true,
        encrypt: preflightResult.encrypt,
        timeout: timeout ?? defaultTimeout(),
        headers: {
          'x-route-version': '1',
          'x-cypress-run-id': runId,
          'x-cypress-request-attempt': attemptIndex,
        },
        body: {
          ...body,
          config: filterRuntimeConfigForRecording(config ?? {}),
        },
      })
      .catch(RequestErrors.StatusCodeError, transformError)
      .catch(tagError)
    })
  },

  updateInstanceStdout (options: UpdateInstanceStdoutRequestType & { instanceId: string, runId: string, timeout?: number }): Bluebird<UpdateInstanceStdoutResponseType> {
    return retryWithBackoff((attemptIndex) => {
      return rp.put({
        url: recordRoutes.instanceStdout(options.instanceId),
        json: true,
        timeout: options.timeout ?? defaultTimeout(),
        body: {
          stdout: options.stdout,
        },
        headers: {
          'x-cypress-run-id': options.runId,
          'x-cypress-request-attempt': attemptIndex,

        },
      })
      .catch(RequestErrors.StatusCodeError, transformError)
      .catch(tagError)
    })
  },

  updateInstanceArtifacts (options: UpdateInstanceArtifactsOptions, body: UpdateInstanceArtifactsPayload): Bluebird<PutInstanceArtifactsResponseType> {
    debug('PUT %s %o', recordRoutes.instanceArtifacts(options.instanceId), body)

    return retryWithBackoff((attemptIndex) => {
      return rp.put({
        url: recordRoutes.instanceArtifacts(options.instanceId),
        json: true,
        timeout: options.timeout ?? defaultTimeout(),
        body,
        headers: {
          'x-route-version': '1',
          'x-cypress-run-id': options.runId,
          'x-cypress-request-attempt': attemptIndex,
        },
      })
      .catch(RequestErrors.StatusCodeError, transformError)
      .catch(tagError)
    })
  },

  postInstanceResults (options: PostInstanceResultsRequestType & { instanceId: string, runId: string, timeout?: number }): Bluebird<PostInstanceResultsResponseType> {
    return retryWithBackoff((attemptIndex) => {
      return rp.post({
        url: recordRoutes.instanceResults(options.instanceId),
        json: true,
        encrypt: preflightResult.encrypt,
        timeout: options.timeout ?? defaultTimeout(),
        headers: {
          'x-route-version': '1',
          'x-cypress-run-id': options.runId,
          'x-cypress-request-attempt': attemptIndex,
        },
        body: _.pick(options, [
          'stats',
          'tests',
          'exception',
          'video',
          'screenshots',
          'reporterStats',
          'metadata',
        ]),
      })
      .catch(RequestErrors.StatusCodeError, transformError)
      .catch(tagError)
    })
  },

  createCrashReport (body: any, authToken: string, timeout = 3000): Bluebird<any> {
    return rp.post({
      url: apiRoutes.exceptions(),
      json: true,
      body,
      auth: {
        bearer: authToken,
      },
    })
    .timeout(timeout)
    .catch(tagError)
  },

  postLogout (authToken: string): Bluebird<any> {
    return Bluebird.join(
      this.getAuthUrls(),
      machineId(),
      (urls, machineId) => {
        return rp.post({
          url: urls.dashboardLogoutUrl,
          json: true,
          auth: {
            bearer: authToken,
          },
          headers: {
            'x-machine-id': machineId,
          },
        })
        .catch({ statusCode: 401 }, () => {}) // do nothing on 401
        .catch(tagError)
      },
    )
  },

  clearCache (): void {
    responseCache = {}
  },

  sendPreflight (preflightInfo: any): Bluebird<any> {
    return retryWithBackoff(async (attemptIndex) => {
      const { projectRoot, timeout, ...preflightRequestBody } = preflightInfo

      const preflightBaseProxy = apiUrl.replace('api', 'api-proxy')

      const envInformation = await getEnvInformationForProjectRoot(projectRoot, process.pid.toString())

      const makeReq = (baseUrl: string, agent: CombinedAgent | null, timeout: number) => {
        return rp.post({
          url: `${baseUrl}preflight`,
          body: {
            apiUrl,
            envUrl: envInformation.envUrl,
            dependencies: envInformation.dependencies,
            errors: envInformation.errors,
            ...preflightRequestBody,
          },
          headers: {
            'x-route-version': '1',
            'x-cypress-request-attempt': attemptIndex,
          },
          timeout,
          json: true,
          encrypt: 'always',
          agent,
        })
        .catch(RequestErrors.TransformError, (err) => {
          // Unroll the error thrown from within the transform
          throw err.cause
        })
      }

      const postReqs = async () => {
        const initialPreflightTimeout = noProxyPreflightTimeout()

        if (initialPreflightTimeout >= 0) {
          try {
            return await makeReq(preflightBaseProxy, null, initialPreflightTimeout)
          } catch (err) {
            if (err.statusCode === 412) {
              throw err
            }
          }
        }

        return makeReq(apiUrl, agent, timeout)
      }

      const result = await postReqs()

      preflightResult = result // { encrypt: boolean, apiUrl: string }
      recordRoutes = makeRoutes(result.apiUrl)

      return result
    })
  },

  async getCaptureProtocolScript (url: string, options: { displayRetryErrors?: boolean } = { displayRetryErrors: true }) {
    // TODO(protocol): Ensure this is removed in production
    if (process.env.CYPRESS_LOCAL_PROTOCOL_PATH) {
      debugProtocol(`Loading protocol via script at local path %s`, process.env.CYPRESS_LOCAL_PROTOCOL_PATH)

      return fs.promises.readFile(process.env.CYPRESS_LOCAL_PROTOCOL_PATH, 'utf8')
    }

    const res = await retryWithBackoff(async (attemptIndex) => {
      return rp.get({
        url,
        headers: {
          'x-route-version': '1',
          'x-cypress-request-attempt': attemptIndex,
          'x-cypress-signature': PUBLIC_KEY_VERSION,
        },
        agent,
        encrypt: 'signed',
        resolveWithFullResponse: true,
      })
    }, options)

    const verified = enc.verifySignature(res.body, res.headers['x-cypress-signature'])

    if (!verified) {
      debugProtocol(`Unable to verify protocol signature %s`, url)

      throw new Error('Unable to verify protocol signature')
    }

    debugProtocol(`Loaded protocol via url %s`, url)

    return res.body
  },

  retryWithBackoff,
  runnerCapabilities,
}
