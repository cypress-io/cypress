import debugModule from 'debug'
import http from 'http'
import https from 'https'
import _ from 'lodash'
import net from 'net'
import { getProxyForUrl } from 'proxy-from-env'
import url from 'url'
import { ALPNProtocols, createRetryingSocket, getAddress } from './connect'
import { lenientOptions } from './http-utils'
import { clientCertificateStoreSingleton } from './client-certificates'
import type { CaOptions } from './ca'
import { getCaOptions } from './ca'

const debug = debugModule('cypress:network:agent')
const CRLF = '\r\n'
const statusCodeRe = /^HTTP\/1.[01] (\d*)/

let baseCaOptions: CaOptions | undefined
const getCaOptionsAsync = async (): Promise<CaOptions> => {
  try {
    const options = await getCaOptions()

    baseCaOptions = options

    return options
  } catch (error) {
    debug('Error getting CA options', error)

    // Errors reading the config are treated as warnings by npm and node and handled by those processes separately
    // from what we're doing here.
    return {} as CaOptions
  }
}
let baseCaOptionsPromise: Promise<CaOptions> = getCaOptionsAsync()

// This is for testing purposes only
export const _resetBaseCaOptionsPromise = () => {
  baseCaOptions = undefined
  baseCaOptionsPromise = getCaOptionsAsync()
}

const mergeCAOptions = (options: https.RequestOptions, caOptions: CaOptions): https.RequestOptions => {
  if (!caOptions.ca) {
    return options
  }

  if (!options.ca) {
    return {
      ...options,
      ca: caOptions.ca,
    }
  }

  // First, normalize the options.ca option. It can be a string, a Buffer, an array of strings, or an array of Buffers
  const caArray = _.castArray(options.ca).map((caOption) => caOption.toString())

  return {
    ...options,
    ca: [...caArray, ...caOptions.ca],
  }
}

type WithProxyOpts<RequestOptions> = RequestOptions & {
  proxy: string
  shouldRetry?: boolean
}

type RequestOptionsWithProxy = WithProxyOpts<http.RequestOptions>

type HttpsRequestOptions = https.RequestOptions & {
  minVersion?: 'TLSv1'
  ALPNProtocols?: string[]
}

type HttpsRequestOptionsWithProxy = WithProxyOpts<HttpsRequestOptions>

type FamilyCache = {
  [host: string]: 4 | 6
}

type ProxyUrl = Pick<url.Url, 'protocol' | 'hostname' | 'port' | 'auth'>

type RequestUri = Pick<url.Url, 'protocol' | 'hostname' | 'port' | 'path' | 'href'>

// `URL` keeps the brackets of an IPv6 host (`[::1]`); `net.connect`, `net.isIP` and the
// CONNECT head take the bare address.
const unbracket = (hostname: string) => (hostname.startsWith('[') ? hostname.slice(1, -1) : hostname)

const toError = (err: unknown) => (err instanceof Error ? err : new Error(String(err)))

// `req.destroy(err)` holds the error until a socket is assigned, which never happens for a
// request the agent gives up on, so the caller would wait forever. This is how
// `http.Agent` fails a request it can't connect.
const failRequest = (req: http.ClientRequest, err: unknown) => {
  req.onSocket(undefined, toError(err))
}

/**
 * Reads a proxy URL into the fields the agent connects with:
 * `http://jane.doe:p%40ss@[::1]:3128` gives hostname `::1`, port `3128` and auth
 * `jane.doe:p@ss`. A default or absent port reads as an empty string.
 */
export const parseProxyUrl = (proxy: string): ProxyUrl => {
  const parsed = new URL(proxy)
  const username = decodeURIComponent(parsed.username)
  const password = decodeURIComponent(parsed.password)

  return {
    protocol: parsed.protocol,
    hostname: unbracket(parsed.hostname),
    port: parsed.port,
    auth: password ? `${username}:${password}` : username || null,
  }
}

const DEFAULT_PORTS: Record<string, string> = { 'http:': '80', 'ws:': '80', 'https:': '443', 'wss:': '443' }

/**
 * Reads a request's href into the fields that picking a client certificate and tunnelling
 * through an upstream proxy need: `https://[::1]:8443/a?b=1` gives hostname `::1`, port
 * `8443` and path `/a?b=1`, and `http://example.com/` gives port `80`.
 *
 * `URL` reads a default port as an empty string, and the upstream proxy tunnel falls back
 * to 443 for one, which would send a plain http request to port 80 through the TLS port.
 */
export const parseRequestUri = (href: string): RequestUri => {
  const parsed = new URL(href)

  return {
    protocol: parsed.protocol,
    hostname: unbracket(parsed.hostname),
    port: parsed.port || (DEFAULT_PORTS[parsed.protocol] ?? ''),
    path: `${parsed.pathname}${parsed.search}`,
    href: parsed.href,
  }
}

export function buildConnectReqHead (hostname: string, port: string, proxy: ProxyUrl) {
  const connectReq = [`CONNECT ${hostname}:${port} HTTP/1.1`]

  connectReq.push(`Host: ${hostname}:${port}`)

  if (proxy.auth) {
    connectReq.push(`Proxy-Authorization: Basic ${Buffer.from(proxy.auth).toString('base64')}`)
  }

  return connectReq.join(CRLF) + _.repeat(CRLF, 2)
}

interface CreateProxySockOpts {
  proxy: ProxyUrl
  shouldRetry?: boolean
}

type CreateProxySockCb = (
  (err: undefined, result: net.Socket, triggerRetry: (err: Error) => void) => void
) & (
  (err: Error) => void
)

export const createProxySock = (opts: CreateProxySockOpts, cb: CreateProxySockCb) => {
  if (opts.proxy.protocol !== 'https:' && opts.proxy.protocol !== 'http:') {
    return cb(new Error(`Unsupported proxy protocol: ${opts.proxy.protocol}`))
  }

  const isHttps = opts.proxy.protocol === 'https:'
  const port = opts.proxy.port || (isHttps ? 443 : 80)

  const connectOpts: any = {
    port: Number(port),
    host: opts.proxy.hostname,
    useTls: isHttps,
  }

  if (!opts.shouldRetry) {
    connectOpts.getDelayMsForRetry = () => undefined
  }

  createRetryingSocket(connectOpts, (err, sock, triggerRetry) => {
    if (err) {
      return cb(err)
    }

    cb(undefined, <net.Socket>sock, <CreateProxySockCb>triggerRetry)
  })
}

export const isRequestHttps = (options: http.RequestOptions) => {
  // WSS connections will not have an href, but you can tell protocol from the defaultAgent
  return _.get(options, '_defaultAgent.protocol') === 'https:' || options.protocol === 'https:' || (options.href || '').slice(0, 6) === 'https:'
}

export const isResponseStatusCode200 = (head: string) => {
  // read status code from proxy's response
  const matches = head.match(statusCodeRe)

  return _.get(matches, 1) === '200'
}

export const regenerateRequestHead = (req: http.ClientRequest) => {
  delete req._header
  req._implicitHeader()
}

// this function has to be sync via callback because it is called by the Agent.addRequest method, which expect a sync function
export const getFirstWorkingFamily = (
  { port, host }: Pick<http.RequestOptions, 'port' | 'host'>,
  familyCache: FamilyCache,
  cb: (family?: net.family) => void,
) => {
  // this is a workaround for localhost (and potentially others) having invalid
  // A records but valid AAAA records. here, we just cache the family of the first
  // returned A/AAAA record for a host that we can establish a connection to.
  // https://github.com/cypress-io/cypress/issues/112

  const isIP = net.isIP(host) as net.family | 0

  if (isIP) {
    // isIP conveniently returns the family of the address
    return cb(isIP)
  }

  if (process.env.HTTP_PROXY) {
    // can't make direct connections through the proxy, this won't work
    return cb()
  }

  const cacheKey = `${host}:${port}`

  if (familyCache[cacheKey]) {
    return cb(familyCache[cacheKey])
  }

  return getAddress(port, host)
  .then((firstWorkingAddress: net.Address) => {
    familyCache[cacheKey] = firstWorkingAddress.family

    return cb(firstWorkingAddress.family)
  })
  .catch(() => {
    return cb()
  })
}

export class CombinedAgent {
  httpAgent: HttpAgent
  httpsAgent: HttpsAgent
  familyCache: FamilyCache = {}

  constructor (httpOpts: http.AgentOptions = {}, httpsOpts: https.AgentOptions = {}) {
    this.httpAgent = new HttpAgent(httpOpts)
    this.httpsAgent = new HttpsAgent(httpsOpts)
  }

  // called by Node.js whenever a new request is made internally
  // NOTE: this function has to be sync via callback because it is called by the Agent.addRequest method, which expect a sync function
  addRequest (req: http.ClientRequest, options: http.RequestOptions) {
    _.merge(req, lenientOptions)

    const isHttps = isRequestHttps(options)

    // Ensure that HTTPS requests are using 443
    if (isHttps && options.port === 80) {
      options.port = 443
    }

    if (!options.href) {
      // options.path can contain query parameters, which url.format will not-so-kindly urlencode for us...
      // so just append it to the resultant URL string
      options.href = url.format({
        protocol: isHttps ? 'https:' : 'http:',
        slashes: true,
        hostname: options.host,
        port: options.port,
      }) + options.path
    }

    let uri: RequestUri

    try {
      uri = options.uri = options.uri ?? parseRequestUri(options.href)
    } catch (err) {
      // `href` is built from whatever host and path the caller gave, so one `URL` rejects,
      // such as a host ending in a number or an `OPTIONS *` path, fails this request
      // rather than throwing out of `http.request`
      failRequest(req, err)

      return
    }

    debug('addRequest called %o', { isHttps, ..._.pick(options, 'href') })

    return getFirstWorkingFamily(options, this.familyCache, (family?: net.family) => {
      options.family = family

      debug('got family %o', _.pick(options, 'family', 'href'))

      if (isHttps) {
        _.assign(options, clientCertificateStoreSingleton.getClientCertificateAgentOptionsForUrl(uri))

        return this.httpsAgent.addRequest(req, options)
      }

      return this.httpAgent.addRequest(req, options)
    })
  }
}

/**
 * Returns the proxy URL a request to `href` would go through, or an empty string if it
 * would be dialed directly. Use this instead of `getProxyForUrl` when you need the proxy
 * itself, since `getProxyForUrl` doesn't know about the `HTTP_PROXY_TARGET_FOR_ORIGIN_REQUESTS`
 * override below.
 */
export const getProxyOrTargetOverrideForUrl = (href: string): string => {
  // HTTP_PROXY_TARGET_FOR_ORIGIN_REQUESTS is used for Cypress in Cypress E2E testing and will
  // force the parent Cypress server to treat the child Cypress server like a proxy without
  // having HTTP_PROXY set and will force traffic ONLY bound to that origin to behave
  // like a proxy
  const targetHost = process.env.HTTP_PROXY_TARGET_FOR_ORIGIN_REQUESTS

  if (targetHost && href.includes(targetHost)) {
    return targetHost
  }

  return getProxyForUrl(href)
}

/**
 * Returns true if a request to `href` would actually be routed through a
 * configured proxy. This respects the `NO_PROXY` environment variable (which
 * Cypress populates with `localhost`, `127.0.0.1`, and `::1` by default), so
 * URLs excluded from the proxy return false even when `HTTP_PROXY` is set.
 */
export const shouldProxyForUrl = (href: string): boolean => {
  return Boolean(getProxyOrTargetOverrideForUrl(href))
}

class HttpAgent extends http.Agent {
  httpsAgent: https.Agent

  constructor (opts: http.AgentOptions = {}) {
    opts.keepAlive = true
    super(opts)
    // we will need this if they wish to make http requests over an https proxy
    this.httpsAgent = new https.Agent({ keepAlive: true })
  }

  addRequest (req: http.ClientRequest, options: http.RequestOptions) {
    if (process.env.HTTP_PROXY || process.env.HTTP_PROXY_TARGET_FOR_ORIGIN_REQUESTS) {
      const proxy = getProxyOrTargetOverrideForUrl(options.href)

      if (proxy) {
        options.proxy = proxy

        return this._addProxiedRequest(req, <RequestOptionsWithProxy>options)
      }
    }

    super.addRequest(req, options)
  }

  _addProxiedRequest (req: http.ClientRequest, options: RequestOptionsWithProxy) {
    debug(`Creating proxied request for ${options.href} through ${options.proxy}`)

    let proxy: ProxyUrl

    try {
      proxy = parseProxyUrl(options.proxy)
    } catch (err) {
      // the proxy comes straight from the environment, so a malformed one fails this
      // request rather than throwing out of `http.request`
      failRequest(req, err)

      return
    }

    // set req.path to the full path so the proxy can resolve it
    req.path = options.href

    delete req._header // so we can set headers again

    req.setHeader('host', `${options.host}:${options.port}`)
    if (proxy.auth) {
      req.setHeader('proxy-authorization', `basic ${Buffer.from(proxy.auth).toString('base64')}`)
    }

    // node has queued an HTTP message to be sent already, so we need to regenerate the
    // queued message with the new path and headers
    // https://github.com/TooTallNate/node-http-proxy-agent/blob/master/index.js#L93
    regenerateRequestHead(req)

    options.port = Number(proxy.port || (proxy.protocol === 'https:' ? 443 : 80))
    options.host = proxy.hostname || 'localhost'
    delete options.path // so the underlying net.connect doesn't default to IPC

    if (proxy.protocol === 'https:') {
      // gonna have to use the https module to reach the proxy, even though this is an http req
      req.agent = this.httpsAgent as any

      return this.httpsAgent.addRequest(req, options)
    }

    super.addRequest(req, options)
  }
}

class HttpsAgent extends https.Agent {
  constructor (opts: https.AgentOptions = {}) {
    opts.keepAlive = true
    super(opts)
  }

  async addRequest (req: http.ClientRequest, options: http.RequestOptions): Promise<void> {
    const opts = options as https.RequestOptions

    // Ensure we have a proper port defined otherwise node has assumed we are port 80
    // (https://github.com/nodejs/node/blob/master/lib/_http_client.js#L164) since we are a combined agent
    // rather than an http or https agent. This will cause issues with fetch requests (@cypress/request already handles it:
    // https://github.com/cypress-io/request/blob/master/request.js#L301-L303)
    if (!opts?.uri?.port && opts?.uri?.protocol === 'https:') {
      opts.uri = {
        ...opts.uri,
        port: String(443),
      }

      opts.port = 443
    }

    if (baseCaOptions) {
      super.addRequest(req, mergeCAOptions(opts, baseCaOptions) as http.RequestOptions)
    } else {
      await baseCaOptionsPromise.then((caOptions) => {
        super.addRequest(req, mergeCAOptions(opts, caOptions) as http.RequestOptions)
      })
    }
  }

  createConnection (options: HttpsRequestOptions, cb?: any): any {
    // Safe to set after the socket pool has keyed this request: `https.Agent.getName()`
    // ignores ALPNProtocols, and every connection advertises the same list. Making the
    // list conditional would need it folded into the key, or sockets would be reused
    // across differing negotiations.
    options.ALPNProtocols = [...ALPNProtocols]

    if (process.env.HTTPS_PROXY) {
      const proxy = getProxyForUrl(options.href)

      if (proxy) {
        options.proxy = <string>proxy

        // If no callback is provided, we can't handle the async proxy connection
        // Return the direct connection instead
        if (!cb) {
          return super.createConnection(options)
        }

        return this.createUpstreamProxyConnection(<HttpsRequestOptionsWithProxy>options, cb as any)
      }
    }

    cb?.(null, super.createConnection(options) as any)
  }

  createUpstreamProxyConnection (options: HttpsRequestOptionsWithProxy, cb: http.SocketCallback) {
    // heavily inspired by
    // https://github.com/mknj/node-keepalive-proxy-agent/blob/master/index.js
    debug(`Creating proxied socket for ${options.href} through ${options.proxy}`)

    let proxy: ProxyUrl

    try {
      proxy = parseProxyUrl(options.proxy)
    } catch (err) {
      return cb(toError(err), undefined)
    }

    const port = options.uri?.port || '443'
    const hostname = options.uri?.hostname || 'localhost'

    createProxySock({ proxy, shouldRetry: options.shouldRetry }, (originalErr?: Error, proxySocket?: net.Socket, triggerRetry?: (err: Error) => void) => {
      if (originalErr) {
        const err: any = new Error(`A connection to the upstream proxy could not be established: ${originalErr.message}`)

        err.originalErr = originalErr
        err.upstreamProxyConnect = true

        return cb(err, undefined)
      }

      const onClose = () => {
        triggerRetry?.(new Error('ERR_EMPTY_RESPONSE: The upstream proxy closed the socket after connecting but before sending a response.'))
      }

      const onError = (err: Error) => {
        triggerRetry?.(err)
        proxySocket?.destroy()
      }

      let buffer = ''

      const onData = (data: Buffer) => {
        debug(`Proxy socket for ${options.href} established`)

        buffer += data.toString()

        if (!_.includes(buffer, _.repeat(CRLF, 2))) {
          // haven't received end of headers yet, keep buffering
          proxySocket?.once('data', onData)

          return
        }

        // we've now gotten enough of a response not to retry
        // connecting to the proxy
        proxySocket?.removeListener('error', onError)
        proxySocket?.removeListener('close', onClose)

        if (!isResponseStatusCode200(buffer)) {
          return cb(new Error(`Error establishing proxy connection. Response from server was: ${buffer}`), undefined)
        }

        if (options._agentKey) {
          // https.Agent will upgrade and reuse this socket now
          options.socket = proxySocket

          // as of Node 12, a ServerName cannot be an IP address
          // https://github.com/cypress-io/cypress/issues/5729
          if (!net.isIP(hostname)) {
            options.servername = hostname
          }

          return cb(undefined, super.createConnection(options) as any)
        }

        cb(undefined, proxySocket)
      }

      proxySocket?.once('close', onClose)
      proxySocket?.once('error', onError)
      proxySocket?.once('data', onData)

      const connectReq = buildConnectReqHead(hostname, port, proxy)

      proxySocket?.setNoDelay(true)
      proxySocket?.write(connectReq)
    })
  }
}

// NODE_TLS_REJECT_UNAUTHORIZED is set to '0' in Cypress to cover
// all traffic to the user's app and `agent` honors this by default.
// Calls to the Cloud should use the `strictAgent` or `api/index`'s
// request promise implementation instead as they override
// this functionality to actually reject in unauthorized situations.
const agent = new CombinedAgent()

// This agent always rejects unauthorized certificates.
const strictAgent = new CombinedAgent({}, {
  rejectUnauthorized: true,
})

export default agent

export { strictAgent }
