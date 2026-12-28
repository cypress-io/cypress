import type {
  RequestMiddleware,
} from '@packages/proxy'
import {
  sendStaticResponse,
} from '../util'
import { handleInterceptRequest } from '../handle-intercept-request'
import { telemetry } from '@packages/telemetry'

// do not use a debug namespace in this file - use the per-request `this.debug` instead
// available as cypress-verbose:proxy:http
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- takes the name, so a stray `debug()` call fails
const debug = null

export const SetMatchingRoutes: RequestMiddleware = async function () {
  const span = telemetry.startSpan({ name: 'set:matching:routes', parentSpan: this.reqMiddlewareSpan, isVerbose: true })

  // proxiedUrl is normally absolute; path-only values can appear when Express
  // re-enters the catch-all proxy (e.g. trusted internal loopbacks).
  const devServerUrl = new URL(this.req.proxiedUrl, 'http://127.0.0.1')

  // if this is a request to the dev server, do not match any routes as
  // we do not want to allow the user to intercept requests to the dev server
  if (devServerUrl.pathname.startsWith(this.config.devServerPublicPathRoute)) {
    span?.end()

    return this.next()
  }

  if (this.networkInterceptionCore.matchesRoutePreflight(this.netStubbingState.routes, this.req)) {
    // send positive CORS preflight response
    return sendStaticResponse(this, {
      statusCode: 204,
      headers: {
        'access-control-max-age': '-1',
        'access-control-allow-credentials': 'true',
        'access-control-allow-origin': this.req.headers.origin || '*',
        'access-control-allow-methods': this.req.headers['access-control-request-method'] || '*',
        'access-control-allow-headers': this.req.headers['access-control-request-headers'] || '*',
      },
    })
  }

  this.req.matchingRoutes = this.networkInterceptionCore.matchRoutes(this.netStubbingState.routes, this.req)

  if (!this.req.matchingRoutes?.length && this.netStubbingState.routes.length) {
    this.debug('%s %s with resourceType %o matched 0 of %d registered route(s)', this.req.method, this.req.proxiedUrl, this.req.resourceType, this.netStubbingState.routes.length)
  }

  span?.end()
  this.next()
}

/**
 * Called when a new request is received in the proxy layer.
 */
export const InterceptRequest: RequestMiddleware = async function () {
  return this.networkInterceptionCore.handleRequest((core) => handleInterceptRequest(this, core))
}
