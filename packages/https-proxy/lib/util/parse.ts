// `[::1]` becomes `::1`. `URL` keeps the brackets of an IPv6 host, but certificates,
// `net.isIP` and `url.format` take the bare address.
const unbracket = (hostname: string) => (hostname.startsWith('[') ? hostname.slice(1, -1) : hostname)

// `http://other.com:80/` (or `:080`) keeps port `80` and `http://other.com/` has none. `URL`
// reads both as port `''`, but `_onRequest` rewrites the url to https, so an explicit 80 has
// to survive or the request moves to 443. Like `/`, a `\` ends the authority of an http url.
const explicitDefaultHttpPort = /^http:\/\/[^/?#\\]*:0*80(?:[/?#\\]|$)/

// Request and header values come off the wire, so a value `URL` can't parse gives null
// rather than throwing out of the request handler.
function parseHttpUrl (httpUrl: string) {
  if (!URL.canParse(httpUrl)) {
    return null
  }

  const parsed = new URL(httpUrl)

  return {
    host: unbracket(parsed.hostname),
    port: parsed.port || (explicitDefaultHttpPort.test(httpUrl) ? '80' : null),
  }
}

function parseHost (hostString: string, defaultPort: number) {
  const m = hostString.match(/^http:\/\/.*/)

  if (m) {
    return parseHttpUrl(hostString) ?? { host: '', port: null }
  }

  const hostPort = hostString.split(':')
  const host = hostPort[0]
  const port = hostPort.length === 2 ? +hostPort[1] : defaultPort

  return {
    host,
    port,
  }
}

export function hostAndPort (reqUrl: string, headers: any, defaultPort: number) {
  const {
    host,
  } = headers

  let hostPort: { host: string, port: number | string | null } = parseHost(host, defaultPort)

  // this handles paths which include the full url. This could happen if it's a proxy
  const m = reqUrl.match(/^http:\/\/[^/]*(?:\/.*)?$/)

  if (m) {
    hostPort = parseHttpUrl(reqUrl) ?? hostPort
  }

  return hostPort
}

/**
 * Reads the hostname from a CONNECT request's target: `example.com:443` gives `example.com`
 * and `[::1]:443` gives `::1`. A target with no usable host, such as `%20:443`, gives an
 * empty string.
 */
export function hostnameFromConnectTarget (target: string | undefined): string {
  // No host name or IP literal contains `%`. `URL` would decode a target such as
  // `%7Balgolia_application_id%7D-dsn.algolia.net:443` and mint a certificate for a host
  // the browser never named.
  if (!target || target.includes('%')) {
    return ''
  }

  const targetUrl = `https://${target}`

  return URL.canParse(targetUrl) ? unbracket(new URL(targetUrl).hostname) : ''
}
