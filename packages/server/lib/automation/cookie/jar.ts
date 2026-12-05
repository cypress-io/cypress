import { Cookie, CookieJar as ToughCookieJar, canonicalDomain, domainMatch, getPublicSuffix } from 'tough-cookie'
import type { AutomationCookie } from './automation'

interface SerializableAutomationCookie extends Omit<AutomationCookie, 'expiry' | 'sameSite'> {
  expiry: 'Infinity' | '-Infinity' | number | null
  maxAge: 'Infinity' | '-Infinity' | number | null
  sameSite: string | undefined
}

export { SerializableAutomationCookie, Cookie }

interface CookieData {
  name: string
  domain: string
  path?: string
}

export type SameSiteContext = 'strict' | 'lax' | 'none' | undefined

// Max-Age counts from the cookie's creation, which a replacement keeps from the cookie
// it replaces, and a session cookie never expires. tough-cookie's own expiryTime()
// counts Max-Age from the last read, which every getCookies() moves to now, and
// returns undefined for a cookie whose expires has been cleared and that has no maxAge
export const expiryTime = (cookie: Pick<Cookie, 'expiryTime' | 'creation'>) => {
  return cookie.expiryTime(cookie.creation instanceof Date ? cookie.creation : undefined) ?? Infinity
}

// a domain that URL parsing rejects, such as `bü%cher.de`, canonicalizes to undefined
// and matches nothing, where tough-cookie's canonicalDomain() and domainMatch() throw
export const tryCanonicalDomain = (domain: string | null | undefined) => {
  try {
    return canonicalDomain(domain)
  } catch {
    return undefined
  }
}

export const tryDomainMatch = (domain: string | null | undefined, cookieDomain: string | null | undefined) => {
  try {
    return !!domainMatch(domain, cookieDomain)
  } catch {
    return false
  }
}

const isIpAddress = (domain: string) => domain.includes(':') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(domain)

// false for an IP address, a single label such as `localhost`, or a public suffix such as
// `co.uk` or `herokuapp.com`. true for a TLD the list does not know, such as `foobar.customtld`
export const hasRegistrableDomain = (domain: string) => {
  if (!domain.includes('.') || isIpAddress(domain)) return false

  try {
    return getPublicSuffix(domain) !== undefined
  } catch {
    // tough-cookie throws for special-use TLDs such as .test and .localhost, which are not public suffixes
    return true
  }
}

/**
 * `Domain=herokuapp.com` from `https://myapp.herokuapp.com/` becomes undefined, which a
 * caller drops, and from `https://herokuapp.com/` becomes a host-only cookie. A Domain
 * with a registrable part is kept as it is. This is the rule browsers apply to a Domain
 * with no registrable part (RFC 6265 section 5.3, step 5), which tough-cookie's own
 * public suffix check gets wrong for IPv4 hosts and doesn't apply to the request host.
 */
const applyDomainAttributeRule = (cookie: Cookie, hostname: string): Cookie | undefined => {
  if (!cookie.domain) return cookie

  const domain = tryCanonicalDomain(cookie.domain)

  if (domain === undefined || hasRegistrableDomain(domain)) return cookie

  if (domain !== tryCanonicalDomain(hostname)) return

  // tough-cookie stores a cookie without a domain as host-only for the request host
  cookie.domain = null

  return cookie
}

export const toughCookieToAutomationCookie = (toughCookie: Cookie, defaultDomain: string): SerializableAutomationCookie => {
  // expiryTime() accounts for both Max-Age and Expires, so expiry carries either
  const expiry = expiryTime(toughCookie)

  return {
    domain: toughCookie.domain || defaultDomain,
    // cast Infinity/-Infinity to a string to make sure the data is serialized through the automation client.
    // cookie normalization in the automation client will cast this back to Infinity/-Infinity
    expiry: (expiry === Infinity || expiry === -Infinity) ? expiry.toString() as '-Infinity' | 'Infinity' : expiry / 1000,
    httpOnly: toughCookie.httpOnly,
    // we want to make sure the hostOnly property is respected when syncing with CDP/extension to prevent duplicates
    hostOnly: toughCookie.hostOnly || false,
    maxAge: toughCookie.maxAge,
    name: toughCookie.key,
    path: toughCookie.path,
    sameSite: toughCookie.sameSite === 'none' ? 'no_restriction' : toughCookie.sameSite,
    secure: toughCookie.secure,
    value: toughCookie.value,
  }
}

export const automationCookieToToughCookie = (automationCookie: SerializableAutomationCookie, defaultDomain: string): Cookie => {
  let expiry: Date | undefined = undefined

  if (automationCookie.expiry != null) {
    if (isFinite(automationCookie.expiry as number)) {
      expiry = new Date(automationCookie.expiry as number * 1000)
    } else if (automationCookie.expiry === '-Infinity' || automationCookie.expiry === -Infinity) {
      // if negative Infinity, the cookie is Date(0), has expired and is slated to be removed
      expiry = new Date(0)
    }
    // if Infinity is set on the automation client, the expiry doesn't get set, meaning the no-op
    // accomplishes an Infinite expire time
  }

  const maxAge = automationCookie.maxAge || 'Infinity'

  return new Cookie({
    domain: automationCookie.domain || defaultDomain,
    // maxAge takes precedence over expires and counts from when this cookie is made, and
    // the expiry already counts it from when the original was. tough-cookie also reads a
    // maxAge of 'Infinity' as already expired, so a cookie that never expires leaves
    // maxAge unset and keeps the default expires of 'Infinity'
    ...(expiry ? { expires: expiry } : maxAge === 'Infinity' ? {} : { maxAge }),
    httpOnly: automationCookie.httpOnly,
    // we want to make sure the hostOnly property is respected when syncing with CDP/extension to prevent duplicates
    hostOnly: automationCookie.hostOnly || false,
    key: automationCookie.name,
    path: automationCookie.path || undefined,
    sameSite: automationCookie.sameSite === 'no_restriction' ? 'none' : automationCookie.sameSite,
    secure: automationCookie.secure,
    value: automationCookie.value,
  })
}

/**
 * An adapter for tough-cookie's CookieJar
 * Holds onto cookies captured via the proxy, so they can be applied to
 * requests as needed for the sake of cross-origin testing
 */
export class CookieJar {
  _cookieJar: ToughCookieJar
  // how many times the jar has been emptied
  generation = 0

  static parse (cookie: string) {
    const toughCookie = Cookie.parse(cookie)

    if (!toughCookie) return

    // not all browsers currently default to lax, but they're heading in that
    // direction since it's now the standard, so this is more future-proof
    if (toughCookie.sameSite === undefined) {
      toughCookie.sameSite = 'lax'
    }

    return toughCookie
  }

  constructor () {
    // setCookie() applies applyDomainAttributeRule() in place of tough-cookie's public
    // suffix check, which would reject `Domain=127.0.0.1` on that IP host
    this._cookieJar = new ToughCookieJar(undefined, { allowSpecialUseDomain: true, rejectPublicSuffixes: false })
  }

  // `secure` defaults to whether the url is https
  getCookies (url: string, sameSiteContext: SameSiteContext = undefined, { http = true, secure }: { http?: boolean, secure?: boolean } = {}) {
    // `secure: true` turns `http://www.foobar.com/` into `https://www.foobar.com/`, and
    // `secure: false` the reverse. tough-cookie only takes whether the request is secure
    // from the url's scheme
    const requestUrl = secure === undefined ? url : url.replace(/^[a-z][a-z\d+.-]*:/i, secure ? 'https:' : 'http:')

    // tough-cookie orders the cookies for the Cookie header, longest path first, only
    // when `sort` is among the options. expired cookies are dropped here by
    // `expiryTime` rather than by tough-cookie's own check
    return this._cookieJar.getCookiesSync(requestUrl, { sameSiteContext, http, sort: true, expire: false })
    .filter((cookie) => {
      if (expiryTime(cookie) > Date.now()) return true

      this._cookieJar.store.removeCookie(cookie.domain, cookie.path, cookie.key, () => {})

      return false
    })
  }

  getAllCookies () {
    let cookies: Cookie[] = []

    // the store takes a callback, which MemoryCookieStore calls before returning
    this._cookieJar.store.getAllCookies((_err, _cookies) => {
      cookies = _cookies
    })

    return cookies
  }

  // returns undefined, storing nothing, for a cookie whose Domain a browser would ignore
  setCookie (cookie: string | Cookie, url: string, sameSiteContext: SameSiteContext, { http = true }: { http?: boolean } = {}) {
    // a string tough-cookie can't parse is left to setCookieSync, which throws for it
    const parsed = typeof cookie === 'string' ? Cookie.parse(cookie) : cookie
    const toStore = parsed ? applyDomainAttributeRule(parsed, new URL(url).hostname) : cookie

    if (!toStore) return

    return this._cookieJar.setCookieSync(toStore, url, { sameSiteContext, http })
  }

  // without a path, removes the cookie at every path
  removeCookie ({ name, domain: givenDomain, path }: CookieData) {
    // the jar stores an IPv6 host without its brackets
    const domain = tryCanonicalDomain(givenDomain)

    if (domain === undefined) return

    const paths = path ? [path] : this.getAllCookies()
    .filter((cookie) => cookie.key === name && cookie.domain === domain)
    .map((cookie) => cookie.path)

    paths.forEach((cookiePath) => {
      this._cookieJar.store.removeCookie(domain, cookiePath, name, () => {})
    })
  }

  removeAllCookies () {
    this.generation++
    this._cookieJar.removeAllCookiesSync()
  }
}

export const cookieJar = new CookieJar()

// set:cookie payloads whose cookie the sender has already written to the jar
export const writtenToJar = new WeakSet<SerializableAutomationCookie>()
