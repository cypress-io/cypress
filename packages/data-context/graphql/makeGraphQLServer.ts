import express from 'express'
import type { Request } from 'express'
import type { AddressInfo, Socket } from 'net'
import { DataContext, getCtx, globalPubSub } from '../src'
import type { GraphQLRequestInfo } from '../src'
import cors from 'cors'
import { corsOriginDelegate, isHostAllowed, isOriginAllowed } from './corsOriginDelegate'
import { SocketIOServer } from '@packages/socket'
import type { SocketIONamespace } from '@packages/socket'
import type { IncomingHttpHeaders, Server } from 'http'
import { graphqlHTTP } from 'express-graphql'
import serverDestroy from 'server-destroy'
import send from 'send'
import { getPathToDist } from '@packages/resolve-dist'
import httpProxy from 'http-proxy'
import debugLib from 'debug'
import { Server as WebSocketServer } from 'ws'
import { useServer } from 'graphql-ws/lib/use/ws'

import { getSpanNames, telemetry } from '@packages/telemetry'
import type { OTLPTraceExporterCloud } from '@packages/telemetry'

import { graphqlSchema } from './schema'
import { runnerMutationRule, tapOperationRule } from './rootFieldRules'
import { execute, formatError, getOperationAST, GraphQLError, Kind, locatedError, parse, specifiedRules, validate } from 'graphql'
import type { DefinitionNode, DocumentNode, ExecutionArgs, ExecutionResult, OperationDefinitionNode, OperationTypeNode, ValidationRule } from 'graphql'
import type { SubscribePayload } from 'graphql-ws'

const debug = debugLib(`cypress-verbose:graphql:operation`)
const debugTelemetry = debugLib(`cypress:data-context:graphql:telemetry`)
const debugErrors = debugLib(`cypress:data-context:graphql:errors`)

/**
 * The browser only logs GraphQL errors to its own DevTools console, so this
 * prints them to the terminal too when this namespace is enabled.
 */
function debugGraphQLErrors (operationName: string | null | undefined, errors: readonly GraphQLError[] | undefined) {
  if (!debugErrors.enabled || !errors?.length) {
    return
  }

  for (const error of errors) {
    // A syntax or validation error's stack points into graphql itself, so
    // print the stack only for an error thrown outside graphql, such as by a resolver.
    const thrownOutsideGraphql = error.originalError && !(error.originalError instanceof GraphQLError)

    debugErrors('%s failed at %s: %s', operationName ?? '(anonymous)', error.path?.join('.') ?? '(root)', thrownOutsideGraphql ? error.stack : error.message)
  }
}

const IS_DEVELOPMENT = process.env.CYPRESS_INTERNAL_ENV !== 'production'

let gqlSocketServer: SocketIONamespace
let gqlServer: Server
/** Keeps graphql-ws teardown in sync when `reinitializeCypress` replaces ctx but reuses the same HTTP server */
let gqlGraphqlWsDispose: (() => Promise<void>) | undefined

globalPubSub.on('reset:data-context', (ctx) => {
  ctx.actions.servers.setGqlServer(gqlServer)
  ctx.actions.servers.setGqlSocketServer(gqlSocketServer)
  ctx.actions.servers.setGqlGraphqlWsDispose(gqlGraphqlWsDispose)
})

function isUpgradeAllowed (req: { headers: IncomingHttpHeaders, socket: { localPort?: number } }): boolean {
  return isHostAllowed(req.headers.host, req.socket.localPort) && isOriginAllowed(req.headers.origin, req.socket.localPort)
}

export async function makeGraphQLServer () {
  const dfd = Promise.withResolvers<number>()
  const app = express()

  app.use((req, res, next) => {
    return isHostAllowed(req.headers.host, req.socket.localPort) ? next() : res.sendStatus(403)
  })

  app.use(cors(corsOriginDelegate))

  app.get('/cloud-notification', (req, res) => {
    const ctx = getCtx()

    const operationName = req.query.operationName

    if (!operationName || Array.isArray(operationName)) {
      res.sendStatus(200)

      return
    }

    switch (operationName) {
      case 'orgCreated':
        ctx.cloud.invalidate('Query', 'cloudViewer')
        .then(() => {
          ctx.emitter.cloudViewerChange()
        })
        .catch(ctx.logTraceError)

        break

      default:
        break
    }

    res.sendStatus(200)
  })

  app.use('/__launchpad/graphql/:operationName?', (req, res, next) => {
    return isOriginAllowed(req.headers.origin, req.socket.localPort) ? next() : res.sendStatus(403)
  }, graphQLHTTP)

  function makeProxy (): express.Handler {
    if (process.env.CYPRESS_INTERNAL_VITE_DEV) {
      const viteProxy = httpProxy.createProxyServer({
        target: `http://localhost:${process.env.CYPRESS_INTERNAL_VITE_LAUNCHPAD_PORT}/`,
      })

      return (req, res) => {
        viteProxy.web(req, res, {}, (e) => {})
      }
    }

    return (req, res) => {
      send(req, req.params[0] ?? '', {
        root: getPathToDist('launchpad'),
      }).pipe(res)
    }
  }

  if (telemetry.isEnabled()) {
    app.get('/__launchpad/index.html', (req, res, next) => {
      getCtx().html.launchpadHtml().then((html) => res.type('html').send(html), next)
    })
  }

  app.get('/__launchpad/*', makeProxy())

  const ctx = getCtx()
  const graphqlPort = process.env.CYPRESS_INTERNAL_GRAPHQL_PORT

  let srv: Server

  function listenCallback () {
    const port = (srv.address() as AddressInfo).port

    const endpoint = `http://localhost:${port}/__launchpad/graphql`

    if (process.env.NODE_ENV === 'development') {
      /* eslint-disable-next-line no-console */
      console.log(`GraphQL server is running at ${endpoint}`)
    }

    debug(`GraphQL Server at ${endpoint}`)

    gqlServer = srv

    ctx.actions.servers.setGqlServer(srv)

    dfd.resolve(port)
  }

  srv = app.listen(Number(graphqlPort) || 0, '127.0.0.1', listenCallback)

  serverDestroy(srv)

  const socketSrv = new SocketIOServer(srv, {
    path: '/__launchpad/socket',
    transports: ['websocket'],
    allowRequest: (req, callback) => {
      callback(null, isUpgradeAllowed(req))
    },
  })

  gqlSocketServer = socketSrv.of('/data-context')

  const gqlWs = graphqlWS(srv, '/__launchpad/graphql-ws')

  gqlGraphqlWsDispose = gqlWs.dispose
  ctx.actions.servers.setGqlGraphqlWsDispose(gqlWs.dispose)

  gqlSocketServer.on('connection', (socket) => {
    socket.on('graphql:request', handleGraphQLSocketRequest)
  })

  ctx.actions.servers.setGqlSocketServer(gqlSocketServer)

  if (telemetry.isEnabled()) {
    socketSrv.of('/telemetry').on('connection', (socket) => {
      socket.on('backend:request', handleTelemetrySocketRequest)
    })
  }

  return dfd.promise
}

/**
 * The browser's websocket span exporter sends spans as a `backend:request`
 * event named `telemetry`, so that is the only event this accepts.
 */
function handleTelemetrySocketRequest (eventName: unknown, payload: unknown, callback?: (res?: { error: Error }) => void) {
  if (typeof callback !== 'function') {
    return
  }

  if (eventName !== 'telemetry' || typeof payload !== 'string') {
    // A plain object, since socket.io serializes an Error instance to {}
    return callback({ error: { name: 'Error', message: `The launchpad telemetry socket cannot handle: ${String(eventName)}` } })
  }

  if (debugTelemetry.enabled) {
    debugTelemetry('exporting spans from launchpad: %s', getSpanNames(payload).join(', '))
  }

  (telemetry.exporter() as OTLPTraceExporterCloud | undefined)?.send(payload, () => {}, (err) => {
    debugTelemetry('error exporting telemetry data from launchpad %s', err)
  })

  callback()
}

interface GraphQLSocketPayload {
  query: string
  variables?: Record<string, any>
  operationName?: string
}

// TODO: replace this w/ persisted queries
/**
 * Handles the GraphQL operation run over WebSockets,
 * rather than HTTP to clear up the console from extra chatter
 * that doesn't originate from the users' web app.
 * @param uid
 * @param data
 * @param callback
 */
export const handleGraphQLSocketRequest = makeGraphQLSocketHandler([])

/**
 * The runner server's socket entry point, which also restricts mutations to
 * the ones the runner app sends.
 */
export const handleRunnerGraphQLSocketRequest = makeGraphQLSocketHandler([runnerMutationRule])

function makeGraphQLSocketHandler (validationRules: readonly ValidationRule[]) {
  const rules = [...specifiedRules, ...validationRules]

  // The rules are fixed here because socket.io passes every emitted argument to the handler.
  return (uid: string, payload: string, callback: (result: ExecutionResult) => void) => executeGraphQLSocketRequest(rules, uid, payload, callback)
}

async function executeGraphQLSocketRequest (validationRules: readonly ValidationRule[], uid: string, payload: string, callback: (result: ExecutionResult) => void) {
  if (typeof callback !== 'function') {
    return
  }

  let operation: GraphQLSocketPayload | undefined
  let document: DocumentNode
  let validationErrors: readonly GraphQLError[]

  try {
    operation = JSON.parse(payload) as GraphQLSocketPayload
    document = parse(operation.query)
    // Validation recurses through fragment spreads, so a long chain can throw.
    validationErrors = validate(graphqlSchema, document, validationRules)
  } catch (e) {
    const errors = [locatedError(e, undefined)]

    debugGraphQLErrors(operation?.operationName, errors)
    callback({ data: null, errors })

    return
  }

  if (validationErrors.length) {
    debugGraphQLErrors(operation.operationName, validationErrors)
    callback({ data: null, errors: validationErrors })

    return
  }

  DataContext.addActiveRequest()

  try {
    const result = await execute({
      operationName: operation.operationName,
      variableValues: operation.variables,
      document,
      schema: graphqlSchema,
      contextValue: graphqlRequestContext({
        app: 'app',
        context: getCtx(),
        document,
        variables: operation.variables ?? null,
      }),
    })

    debugGraphQLErrors(operation.operationName, result.errors)
    callback(result)
  } catch (e) {
    const errors = [locatedError(e, undefined)]

    debugGraphQLErrors(operation.operationName, errors)
    callback({ data: null, errors })
  } finally {
    DataContext.finishActiveRequest()
  }
}

/**
 * Creates a new WSServer conforming to the GraphQL over Websocket protocol:
 * https://github.com/enisdenjo/graphql-ws/blob/master/PROTOCOL.md
 *
 * @param httpServer The http server we are utilizing for the websocket
 * @param targetRoute Route to target in the server upgrade event
 * @param options.enforceOrigin Defaults to true: reject upgrades whose Host or Origin is not localhost on the server's listen port. Set to false only when the server receives proxied upgrades whose Origin reflects an upstream host (i.e. the test-runner server) and another allowlist gates inbound connections.
 * @param options.validationRules Applied to every operation in addition to the specified rules.
 * @returns WebSocket server and graphql-ws dispose — call `dispose()` before destroying the HTTP server.
 */
export interface GraphqlWsHandle {
  server: WebSocketServer
  dispose: () => Promise<void>
}

export interface GraphqlWsOptions {
  enforceOrigin?: boolean
  validationRules?: readonly ValidationRule[]
}

export const graphqlWS = (httpServer: Server, targetRoute: string, options: GraphqlWsOptions = {}): GraphqlWsHandle => {
  const { enforceOrigin = true, validationRules = [] } = options
  const rules = [...specifiedRules, ...validationRules]
  const graphqlWs = new WebSocketServer({ noServer: true })

  httpServer.on('upgrade', (req: Request, socket: Socket, head) => {
    if (req.url?.startsWith(targetRoute)) {
      if (enforceOrigin && !isUpgradeAllowed(req)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
        socket.destroy()

        return
      }

      return graphqlWs.handleUpgrade(req, socket, head, (client) => {
        graphqlWs.emit('connection', client, req)
      })
    }
  })

  const { dispose } = useServer({
    schema: graphqlSchema,
    context: () => getCtx(),
    onSubscribe: (ctx, message) => prepareGraphqlWsOperation(message.payload, rules),
    onNext: (ctx, message, args, result) => {
      debugGraphQLErrors(args.operationName, result.errors)
    },
  }, graphqlWs)

  return {
    server: graphqlWs,
    dispose: () => Promise.resolve(dispose()),
  }
}

/**
 * Parses and validates a graphql-ws operation, and prints any errors with the
 * operation's name. graphql-ws would otherwise do this itself, but it lets a
 * syntax error throw past `onError` and close the socket, and its `onError`
 * hook isn't told the operation name.
 */
function prepareGraphqlWsOperation (payload: SubscribePayload, rules: readonly ValidationRule[]): ExecutionArgs | readonly GraphQLError[] {
  let document: DocumentNode
  let errors: readonly GraphQLError[]

  try {
    document = parse(payload.query)
    errors = validate(graphqlSchema, document, rules)
  } catch (e) {
    const parseErrors = [locatedError(e, undefined)]

    debugGraphQLErrors(payload.operationName, parseErrors)

    return parseErrors
  }

  if (!errors.length && !getOperationAST(document, payload.operationName)) {
    errors = [new GraphQLError('Unable to identify operation')]
  }

  if (errors.length) {
    debugGraphQLErrors(payload.operationName, errors)

    return errors
  }

  return { schema: graphqlSchema, document, operationName: payload.operationName, variableValues: payload.variables }
}

const makeGraphQLHTTP = (validationRules: readonly ValidationRule[]) => {
  return graphqlHTTP((req, res, params) => {
    const context = getCtx()
    let document: DocumentNode | undefined

    // Parse the query ahead-of-time, so we can use in the graphqlRequestContext
    try {
      // @ts-expect-error - express-graphql types `params` as optional and `query` as nullable; parse() throws on a missing query, which the catch handles
      document = parse(params.query)
    } catch {
      // error will be re-thrown in customParseFn below
    }

    return {
      schema: graphqlSchema,
      graphiql: IS_DEVELOPMENT,
      validationRules,
      context: params && document ? graphqlRequestContext({
        req: req as Request,
        context,
        document,
        variables: params.variables,
      }) : undefined,
      // Called for parse and validation errors too, which skip customExecuteFn.
      customFormatErrorFn: (error) => {
        debugGraphQLErrors(params?.operationName, [error])

        return formatError(error)
      },
      customParseFn: (source) => {
        // No need to re-parse if we have a document, otherwise re-parse to throw the error
        return document ?? parse(source)
      },
      customExecuteFn: (args) => {
        const date = new Date()
        const prefix = `${args.operationName ?? '(anonymous)'}`

        DataContext.addActiveRequest()

        return Promise.resolve(execute(args)).then((val) => {
          debug(`${prefix} completed in ${new Date().valueOf() - date.valueOf()}ms with ${val.errors?.length ?? 0} errors`)

          return val
        }).finally(() => {
          DataContext.finishActiveRequest()
        })
      },
    }
  })
}

/**
 * An Express middleware function handler which can be added to
 * routes expected to service a GraphQL request from an HTTP client.
 */
const graphQLHTTP = makeGraphQLHTTP([])

/**
 * The runner server's HTTP handler for `cypress tap`, which also restricts
 * operations to the ones `cypress tap` sends.
 */
export const tapGraphQLHTTP = makeGraphQLHTTP([tapOperationRule])

interface GraphQLRequestContextOptions {
  app?: 'launchpad' | 'app'
  req?: Request
  context: DataContext
  document: DocumentNode
  variables: Record<string, unknown> | null
}

/**
 * Since the DataContext is considered a singleton throughout the electron app process,
 * we create a Proxy object for it, adding metadata associated each GraphQL operation.
 * This is used in middleware, such as the `nexusDeferIfNotLoadedPlugin`, to associate
 * remote requests to operations needing to be refetched on the client.
 */
function graphqlRequestContext (options: GraphQLRequestContextOptions) {
  const app = options.app ?? (options.req?.originalUrl.startsWith('/__launchpad') ? 'launchpad' : 'app')

  const primaryOperation = getPrimaryOperation(options.document)

  const requestInfo: GraphQLRequestInfo = {
    app,
    operation: (primaryOperation?.kind ?? 'query') as OperationTypeNode,
    document: options.document,
    headers: options.req?.headers ?? {},
    variables: options.variables,
    operationName: primaryOperation?.name?.value ?? null,
  }

  debug('Creating context for %s, operation %s', app, primaryOperation?.name?.value)

  return new Proxy(options.context, {
    get (target, p, receiver) {
      if (p === 'graphqlRequestInfo') {
        return requestInfo
      }

      if (p === 'actions' && IS_DEVELOPMENT && requestInfo.operation === 'query') {
        throw new Error(
          `Cannot access ctx.${p} within a query, only within mutations / outside of a GraphQL request\n` +
          `Seen in operation: ${requestInfo.operationName}`,
        )
      }

      return Reflect.get(target, p, receiver)
    },
  })
}

function getPrimaryOperation (query: DocumentNode): OperationDefinitionNode | undefined {
  return query.definitions.find(isOperationDefinitionNode)
}

function isOperationDefinitionNode (node: DefinitionNode): node is OperationDefinitionNode {
  return node.kind === Kind.OPERATION_DEFINITION
}
