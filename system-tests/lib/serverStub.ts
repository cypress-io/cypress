import crypto from 'crypto'
import _ from 'lodash'
import { setTimeout as delay } from 'node:timers/promises'
import bodyParser from 'body-parser'
import Debug from 'debug'
import type { RequestHandler } from 'express'

import type { RecordSchemaVersions } from './validations/cloudValidations'
import { getExample, assertSchema } from './validations/cloudValidations'

import * as jose from 'jose'

import systemTests from './system-tests'

let CAPTURE_PROTOCOL_ENABLED = false
let CAPTURE_PROTOCOL_MESSAGE: string | undefined
let CAPTURE_PROTOCOL_UPLOAD_ENABLED = true
let CAPTURE_PROTOCOL_INVALID_SIG = false

import {
  TEST_PRIVATE,
  PROTOCOL_STUB_VALID,
} from './protocol-stubs/protocolStubResponse'

const debug = Debug('cypress:system-tests:server-stub')

export const postRunResponseWithWarnings = getExample('createRun', 4, 'res')

export const postRunInstanceResponse = getExample('createInstance', 5, 'res')

export const postInstanceTestsResponse = getExample('postInstanceTests', 1, 'res')

postInstanceTestsResponse.actions = []
export const postRunResponse = _.assign({}, postRunResponseWithWarnings, { warnings: [] })

// mocked here rather than attempting to intercept and mock an s3 req
export const CAPTURE_PROTOCOL_UPLOAD_URL = '/capture-protocol/upload/?x-amz-credential=1234abcd&x-amz-signature=1a2b3c-4d5e6f'

let protocolStub: {
  value: string
  compressed: Buffer
  hash: string
  sign: string
} | undefined = undefined

export const postRunResponseWithProtocolEnabled = () => {
  debug('protocol enabled post run response with hash: ', protocolStub?.hash)

  return {
    ...postRunResponse,
    captureProtocolUrl: protocolStub?.hash ? `http://localhost:1234/capture-protocol/script/${protocolStub?.hash}.js` : '',
    capture: {
      url: protocolStub?.hash ? `http://localhost:1234/capture-protocol/script/${protocolStub?.hash}.js` : '',
    },
  }
}

export const postRunResponseWithProtocolDisabled = (response = postRunResponse) => {
  debug('protocol disabled post run response with message')
  const disabledMessage = CAPTURE_PROTOCOL_MESSAGE || postRunResponse.capture?.disabledMessage

  return {
    ...response,
    captureProtocolUrl: '',

    capture: {
      url: '',
      disabledMessage,
    },
  }
}

type DeepPartial<T> = {
  [P in keyof T]?: DeepPartial<T[P]>;
}
const sendUploadUrls = function (req, res) {
  const { body } = req
  const instanceQuery = `?instanceId=${req.params.id}`

  let num = 0

  const json = {} as any

  if (body.video) {
    json.videoUploadUrl = `http://localhost:1234/videos/video.mp4${instanceQuery}`
  }

  const screenshotUploadUrls = _.map(body.screenshots, (s) => {
    num += 1

    return {
      screenshotId: s.screenshotId,
      uploadUrl: `http://localhost:1234/screenshots/${num}.png${instanceQuery}`,
    }
  })

  json.screenshotUploadUrls = screenshotUploadUrls

  if (CAPTURE_PROTOCOL_ENABLED) {
    if (CAPTURE_PROTOCOL_UPLOAD_ENABLED) {
      json.captureUploadUrl = `http://localhost:1234${CAPTURE_PROTOCOL_UPLOAD_URL}`
    } else {
      json.captureUploadUrl = `http://fake.test/url`
    }
  }

  return res.json(json)
}
const mockServerState = {
  requests: [] as { url: string, body: any, instanceId?: string }[],
  setSpecs (req) {
    mockServerState.specs = [...req.body.specs]
    mockServerState.allSpecs = [...req.body.specs]
  },
  allSpecs: [],
  specs: [],
  // every instance handed out by postRunInstance, in order; the last has no spec
  instances: [] as { spec: string | null, instanceId: string }[],
}

// Like Cloud, gives each claimed instance its own id, so that specs whose
// uploads overlap do not share a Test Replay archive path. The first keeps
// the id of the schema example that single-spec tests assert on.
const nextInstanceId = () => {
  const { instanceId } = postRunInstanceResponse
  const index = mockServerState.instances.length
  const lastGroup = instanceId.slice(instanceId.lastIndexOf('-') + 1)
  const nextGroup = (BigInt(`0x${lastGroup}`) + BigInt(index)).toString(16).padStart(lastGroup.length, '0')

  return `${instanceId.slice(0, instanceId.lastIndexOf('-') + 1)}${nextGroup}`
}

export const encryptBody = async (req, res, body) => {
  const enc = new jose.GeneralEncrypt(Buffer.from(JSON.stringify(body)))

  enc
  .setProtectedHeader({ alg: 'A256GCMKW', enc: 'A256GCM', zip: 'DEF' })
  .addRecipient(req.unwrappedSecretKey())

  res.header('x-cypress-encrypted', 'true')

  return await enc.encrypt()
}

type RouteHandler = {
  method: 'get' | 'post' | 'put' | 'delete'
  url: string
  reqSchema?: {
    [K in keyof RecordSchemaVersions]: [K, keyof RecordSchemaVersions[K]]
  }[keyof RecordSchemaVersions]
  resSchema?: {
    [K in keyof RecordSchemaVersions]: [K, keyof RecordSchemaVersions[K]]
  }[keyof RecordSchemaVersions]
  onReqBody?: (body: Record<string, unknown>) => void
  res?: RequestHandler | object
}

export const routeHandlers: Record<string, RouteHandler> = {
  sendPreflight: {
    method: 'post',
    url: '/preflight',
    res: async (req, res) => {
      const preflightResponse = { encrypt: true, apiUrl: req.body.apiUrl }

      return res.json(await encryptBody(req, res, preflightResponse))
    },
  },
  postRun: {
    method: 'post',
    url: '/runs',
    reqSchema: ['createRun', 4],
    resSchema: ['createRun', 4],
    res: (req, res) => {
      if (!req.body.specs) {
        throw new Error('expected for Test Runner to post specs')
      }

      mockServerState.setSpecs(req)

      const postRunResponseReturnVal = (CAPTURE_PROTOCOL_ENABLED && req.body.runnerCapabilities.protocolMountVersion === 2) ?
        (postRunResponseWithProtocolEnabled()) :
        (postRunResponseWithProtocolDisabled())

      return res.json(postRunResponseReturnVal)
    },
  },
  postRunInstance: {
    method: 'post',
    url: '/runs/:id/instances',
    reqSchema: ['createInstance', 5],
    resSchema: ['createInstance', 5],
    res: (req, res) => {
      const spec = mockServerState.specs.shift() || null
      const instanceId = nextInstanceId()

      mockServerState.instances.push({ spec, instanceId })
      res.locals.instanceId = instanceId

      const response = {
        ...postRunInstanceResponse,
        instanceId,
        spec,
        claimedInstances: mockServerState.allSpecs.length - mockServerState.specs.length,
        totalInstances: mockServerState.allSpecs.length,
      }

      return res.json(response)
    },
  },
  postInstanceTests: {
    method: 'post',
    url: '/instances/:id/tests',
    reqSchema: ['postInstanceTests', 1],
    resSchema: ['postInstanceTests', 1],
    res: postInstanceTestsResponse,
  },
  postInstanceResults: {
    method: 'post',
    url: '/instances/:id/results',
    reqSchema: ['postInstanceResults', 1],
    resSchema: ['postInstanceResults', 1],
    res: sendUploadUrls,
  },
  putArtifacts: {
    method: 'put',
    url: '/instances/:id/artifacts',
    // reqSchema: TODO(protocol): export this as part of manifest from cloud
    res: async (req, res) => {
      return res.sendStatus(200)
    },
  },
  putInstanceStdout: {
    method: 'put',
    url: '/instances/:id/stdout',
    reqSchema: ['updateInstanceStdout', 1],
    res (req, res) {
      return res.sendStatus(200)
    },
  },
  putVideo: {
    method: 'put',
    url: '/videos/:name',
    res (req, res) {
      return res.sendStatus(200)
    },
  },
  putScreenshots: {
    method: 'put',
    url: '/screenshots/:name',
    async res (req, res) {
      await delay(300)

      return res.sendStatus(200)
    },
  },
  getCaptureScript: {
    method: 'get',
    url: '/capture-protocol/script/*',
    res: async (req, res) => {
      if (protocolStub) {
        res.header('Content-Encoding', 'gzip')
        res.header('x-cypress-signature', CAPTURE_PROTOCOL_INVALID_SIG ? 'some-invalid-sig' : protocolStub.sign)
        res.status(200).send(protocolStub.compressed)
      } else {
        res.status(404).send('')
      }
    },
  },
  putCaptureScript: {
    method: 'put',
    url: '/capture-protocol/script/*',
    res: async (_, res) => {
      res.status(413).send('')
    },
  },
  putCaptureProtocolUpload: {
    method: 'put',
    url: '/capture-protocol/upload',
    res: (req, res) => {
      return res.status(200).json({
        ok: true,
      })
    },
  },
  postCaptureProtocolErrors: {
    method: 'post',
    url: '/capture-protocol/errors',
    res: (req, res) => {
      return res.status(200).send('')
    },
  },
}

export const createRoutes = (props: DeepPartial<typeof routeHandlers> = {}) => {
  return _.values(_.merge(_.cloneDeep(routeHandlers), props))
}

// eslint-disable-next-line mocha/no-root-hooks -- resets the stub server state before every test in the mocha run
beforeEach(() => {
  mockServerState.requests.length = 0
  mockServerState.specs.length = 0
  mockServerState.allSpecs.length = 0
  mockServerState.instances.length = 0
})

export const getRequestUrls = () => {
  return _.map(mockServerState.requests, 'url').filter((u) => u !== 'POST /preflight')
}

export const getRequests = () => {
  return mockServerState.requests.filter((r) => r.url !== 'POST /preflight')
}

/**
 * The requests made for each instance, in the order they were answered:
 * its claim, the requests under `/instances/:id`, and its uploads.
 */
export const getRequestUrlsByInstance = () => {
  return _.mapValues(_.groupBy(getRequests().filter((r) => r.instanceId), 'instanceId'), (requests) => _.map(requests, 'url'))
}

export const getInstanceIdForSpec = (spec: string) => {
  const instance = mockServerState.instances.find((i) => i.spec === spec)

  if (!instance) {
    throw new Error(`no instance was claimed for ${spec}`)
  }

  return instance.instanceId
}

// The protocol stubs keep their events across specs and write them to the
// current spec's DB file, so the last spec's file holds the whole run.
export const getLastSpecInstanceId = () => {
  const instance = _.findLast(mockServerState.instances, (i) => i.spec !== null)

  if (!instance) {
    throw new Error('no instance was claimed for a spec')
  }

  return instance.instanceId
}

const getResponse = function (responseSchema) {
  if (!responseSchema) {
    throw new Error('No response schema supplied')
  }

  if (_.isObject(responseSchema)) {
    return responseSchema
  }

  const [name, version] = responseSchema

  // @ts-expect-error - the schema name and version come from an untyped tuple, which cannot satisfy the generated schema keys
  return getExample(name, version, 'res')
}

const sendResponse = function (req, res, responseBody) {
  return new Promise<void>((resolve) => {
    const _writeRaw = res._writeRaw

    res._writeRaw = function (...args) {
      resolve()

      return _writeRaw.apply(this, args)
    }

    if (_.isFunction(responseBody)) {
      return responseBody(req, res)
    }

    res.json(getResponse(responseBody))
    resolve()
  })
}

type BodySchema = NonNullable<RouteHandler['reqSchema']>

const assertBodySchema = (schema: BodySchema, type: 'req' | 'res', body: unknown) => {
  const [name, version] = schema

  // @ts-expect-error - TS can't tie the version to its schema name once both come out of a union of tuples
  assertSchema(name, version, type)(body)
}

const ensureSchema = function (onRequestBody, expectedRequestSchema: BodySchema | undefined, responseBody, expectedResponseSchema: BodySchema | undefined) {
  return async function (req, res) {
    const { body } = req

    if (_.isFunction(onRequestBody)) {
      onRequestBody(body)
    }

    try {
      if (expectedRequestSchema) {
        assertBodySchema(expectedRequestSchema, 'req', body)
      }

      res.expectedResponseSchema = expectedResponseSchema

      await sendResponse(req, res, responseBody)

      // an upload URL names its instance in `instanceId`, which the key leaves
      // out so that it reads as the upload path, e.g. `PUT /videos/video.mp4`
      const key = [req.method, req.query.instanceId ? req.path : req.url].join(' ')

      mockServerState.requests.push({
        url: key,
        body,
        instanceId: res.locals.instanceId ?? (req.path.startsWith('/instances/') ? req.params.id : req.query.instanceId),
      })
    } catch (err) {
      console.log('Schema Error:', err.message)
      debug(err)

      return res.status(412).json(err)
    }
  }
}

const assertResponseBodySchema = function (req, res, next) {
  const oldWrite = res.write
  const oldEnd = res.end

  const chunks = []

  res.write = (chunk) => {
    // buffer the response, we'll really write it on end
    return chunks.push(chunk)
  }

  res.end = function (chunk) {
    if (chunk) {
      chunks.push(chunk)
    }

    res.write = oldWrite
    res.end = oldEnd

    if (res.expectedResponseSchema && _.inRange(res.statusCode, 200, 299)) {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))

      try {
        assertBodySchema(res.expectedResponseSchema, 'res', body)
      } catch (err) {
        console.log('Schema Error:', err.message)

        return res.status(412).json(err)
      }
    }

    chunks.map((chunk) => {
      return res.write(chunk)
    })

    return res.end()
  }

  return next()
}

const onServer = (routes) => {
  return function (app) {
    app.use(bodyParser.json())
    app.use((req, res, next) => {
      if (req.headers['x-cypress-encrypted']) {
        const jwe = req.body

        req.unwrappedSecretKey = () => {
          return crypto.createSecretKey(
            crypto.privateDecrypt(
              TEST_PRIVATE,
              Buffer.from(jwe.recipients[0].encrypted_key, 'base64url'),
            ),
          )
        }

        return jose.generalDecrypt(jwe, TEST_PRIVATE).then(({ plaintext }) => Buffer.from(plaintext).toString('utf8')).then((body) => {
          req.body = JSON.parse(body)
          next()
        }).catch(next)
      }

      return next()
    })

    app.use(assertResponseBodySchema)

    return _.each(routes, (route) => {
      return app[route.method](route.url, ensureSchema(
        route.onReqBody,
        route.reqSchema,
        route.res,
        route.resSchema,
      ))
    })
  }
}

/* eslint-disable mocha/no-root-hooks -- each helper registers its hooks in the describe that calls it */
export const enableCaptureProtocol = (stub = PROTOCOL_STUB_VALID) => {
  beforeEach(() => {
    protocolStub = stub
    CAPTURE_PROTOCOL_ENABLED = true
    CAPTURE_PROTOCOL_MESSAGE = undefined
  })

  afterEach(() => {
    protocolStub = undefined
    CAPTURE_PROTOCOL_ENABLED = false
    CAPTURE_PROTOCOL_MESSAGE = undefined
  })
}

export const disableCaptureProtocolWithMessage = (message: string) => {
  beforeEach(() => {
    CAPTURE_PROTOCOL_ENABLED = false
    CAPTURE_PROTOCOL_MESSAGE = message
  })

  afterEach(() => {
    CAPTURE_PROTOCOL_MESSAGE = undefined
  })
}

export const enableInvalidProtocolSignature = () => {
  beforeEach(() => {
    CAPTURE_PROTOCOL_INVALID_SIG = true
  })

  afterEach(() => {
    CAPTURE_PROTOCOL_INVALID_SIG = false
  })
}

export const disableCaptureProtocolUploadUrl = () => {
  beforeEach(() => {
    CAPTURE_PROTOCOL_UPLOAD_ENABLED = false
  })

  afterEach(() => {
    CAPTURE_PROTOCOL_ENABLED = true
  })
}
/* eslint-enable mocha/no-root-hooks */

export const setupStubbedServer = (routes) => {
  systemTests.setup({
    servers: [{
      port: 1234,
      onServer: onServer(routes),
    }, {
      port: 3131,
      static: true,
    }],
  })

  return mockServerState
}
