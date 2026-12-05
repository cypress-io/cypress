import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CookieJar, automationCookieToToughCookie, toughCookieToAutomationCookie } from '../../../../lib/automation/cookie/jar'

describe('lib/automation/cookie/jar', () => {
  let jar: CookieJar

  const stored = () => jar.getAllCookies().map(({ key, domain, path }) => `${key} ${domain} ${path}`).sort()

  beforeEach(() => {
    jar = new CookieJar()
    jar.setCookie('foo=1; Path=/', 'https://www.foobar.com/fixtures/page.html', undefined)
    jar.setCookie('foo=2; Path=/fixtures', 'https://www.foobar.com/fixtures/page.html', undefined)
    jar.setCookie('bar=3; Path=/fixtures', 'https://www.foobar.com/fixtures/page.html', undefined)
    jar.setCookie('foo=4; Path=/fixtures', 'https://app.foobar.com/fixtures/page.html', undefined)
  })

  describe('removeCookie', () => {
    it('removes the cookie at the given path only', () => {
      jar.removeCookie({ name: 'foo', domain: 'www.foobar.com', path: '/fixtures' })

      expect(stored()).toEqual(['bar www.foobar.com /fixtures', 'foo app.foobar.com /fixtures', 'foo www.foobar.com /'])
    })

    it('removes a cookie for an IPv6 host given with its brackets', () => {
      jar.removeAllCookies()
      jar.setCookie('foo=1; Path=/', 'http://[::1]:3500/', undefined)

      jar.removeCookie({ name: 'foo', domain: '[::1]' })

      expect(stored()).toEqual([])
    })

    it('removes nothing for a domain that URL parsing rejects', () => {
      jar.removeCookie({ name: 'foo', domain: 'bü%cher.de' })

      expect(stored()).toHaveLength(4)
    })

    it('removes the cookie at every path when none is given', () => {
      jar.removeCookie({ name: 'foo', domain: 'www.foobar.com' })

      expect(stored()).toEqual(['bar www.foobar.com /fixtures', 'foo app.foobar.com /fixtures'])
    })
  })

  describe('getCookies', () => {
    const seenBy = (url: string, options?: { secure?: boolean }) => jar.getCookies(url, undefined, options).map(({ key, value }) => `${key}=${value}`)

    beforeEach(() => {
      jar.removeAllCookies()
    })

    // which hosts a cookie reaches depends on where the Public Suffix List puts the
    // registrable domain, so each kind of host gets a row
    it.each([
      ['a public suffix', 'https://www.example.co.uk/', 'sid=tok_7f3a; Domain=example.co.uk', 'example.co.uk', ['https://example.co.uk/', 'https://app.example.co.uk/'], ['https://other.co.uk/']],
      ['a private suffix', 'https://staging.myapp.herokuapp.com/', 'sid=tok_7f3a; Domain=myapp.herokuapp.com', 'myapp.herokuapp.com', ['https://myapp.herokuapp.com/', 'https://api.myapp.herokuapp.com/'], ['https://otherapp.herokuapp.com/']],
      ['a private suffix, host-only', 'https://cypress-io.github.io/', 'sid=tok_7f3a', 'cypress-io.github.io', ['https://cypress-io.github.io/'], ['https://docs.cypress-io.github.io/', 'https://octocat.github.io/']],
      ['an IPv4 address', 'http://127.0.0.1:8080/', 'sid=tok_7f3a', '127.0.0.1', ['http://127.0.0.1:3500/'], ['http://127.0.0.2:8080/']],
      ['an IPv6 address', 'http://[::1]:8080/', 'sid=tok_7f3a', '::1', ['http://[::1]:3500/'], ['http://127.0.0.1:8080/']],
      ['localhost', 'http://localhost:3500/', 'sid=tok_7f3a; Domain=localhost', 'localhost', ['http://localhost:8080/'], ['http://app.localhost:3500/']],
      ['a subdomain of localhost', 'http://app.localhost:3500/', 'sid=tok_7f3a; Domain=app.localhost', 'app.localhost', ['http://api.app.localhost:3500/'], ['http://localhost:3500/']],
      ['a TLD the list does not know', 'http://www.foobar.customtld/', 'sid=tok_7f3a; Domain=foobar.customtld', 'foobar.customtld', ['http://foobar.customtld/', 'http://app.foobar.customtld/'], ['http://other.customtld/']],
    ])('scopes a cookie on %s', (_kind, url, setCookie, domain, reaches, misses) => {
      jar.setCookie(setCookie, url, undefined)

      expect(stored()).toEqual([`sid ${domain} /`])
      reaches.forEach((other) => expect(seenBy(other), other).toEqual(['sid=tok_7f3a']))
      misses.forEach((other) => expect(seenBy(other), other).toEqual([]))
    })

    it('stores a cookie whose Domain is a public suffix, without sending it to the suffix\'s hosts', () => {
      jar.setCookie('sid=tok_7f3a; Domain=herokuapp.com', 'https://myapp.herokuapp.com/', undefined)
      jar.setCookie('sid=tok_9c1e; Domain=co.uk', 'https://www.example.co.uk/', undefined)

      expect(stored()).toEqual(['sid co.uk /', 'sid herokuapp.com /'])
      expect(seenBy('https://myapp.herokuapp.com/')).toEqual([])
      expect(seenBy('https://www.example.co.uk/')).toEqual([])
    })

    it('orders cookies with the longest path first, then the earliest set', () => {
      jar.setCookie('sid=1; Domain=app.foobar.com; Path=/', 'https://app.foobar.com/', undefined)
      jar.setCookie('sid=2; Domain=foobar.com; Path=/generic', 'https://app.foobar.com/', undefined)
      jar.setCookie('sid=3; Domain=foobar.com; Path=/', 'https://app.foobar.com/', undefined)
      jar.setCookie('sid=4; Path=/generic/specific', 'https://app.foobar.com/generic/specific', undefined)

      expect(seenBy('https://app.foobar.com/generic/specific')).toEqual(['sid=4', 'sid=2', 'sid=1', 'sid=3'])
    })

    it('stops sending a Max-Age cookie once it expires, however often it is read', () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-11-20T12:00:00Z'))

      try {
        jar.setCookie('sid=tok_7f3a; Max-Age=60', 'https://www.foobar.com/', undefined)

        vi.setSystemTime(new Date('2026-11-20T12:00:30Z'))
        expect(seenBy('https://www.foobar.com/')).toEqual(['sid=tok_7f3a'])

        vi.setSystemTime(new Date('2026-11-20T12:01:01Z'))
        expect(seenBy('https://www.foobar.com/')).toEqual([])
        expect(stored()).toEqual([])
      } finally {
        vi.useRealTimers()
      }
    })

    describe('when a response refreshes a Max-Age cookie', () => {
      beforeEach(() => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date('2026-11-20T12:00:00Z'))
        jar.setCookie('sid=tok_7f3a; Max-Age=60', 'https://www.foobar.com/', undefined)
        jar.setCookie('csrftoken=Zq8vR2mK4pLx; Max-Age=60', 'https://www.foobar.com/', undefined)
        vi.setSystemTime(new Date('2026-11-20T12:00:45Z'))
        jar.setCookie('sid=tok_9c1e; Max-Age=60', 'https://www.foobar.com/', undefined)
      })

      afterEach(() => {
        vi.useRealTimers()
      })

      it('keeps the refreshed cookie until Max-Age runs out from the refresh', () => {
        vi.setSystemTime(new Date('2026-11-20T12:01:10Z'))
        expect(seenBy('https://www.foobar.com/')).toEqual(['sid=tok_9c1e'])

        vi.setSystemTime(new Date('2026-11-20T12:01:46Z'))
        expect(seenBy('https://www.foobar.com/')).toEqual([])
      })

      it('still expires a cookie that was not refreshed on time', () => {
        vi.setSystemTime(new Date('2026-11-20T12:00:59Z'))
        expect(seenBy('https://www.foobar.com/')).toEqual(['sid=tok_9c1e', 'csrftoken=Zq8vR2mK4pLx'])

        vi.setSystemTime(new Date('2026-11-20T12:01:01Z'))
        expect(seenBy('https://www.foobar.com/')).toEqual(['sid=tok_9c1e'])
        expect(stored()).toEqual(['sid www.foobar.com /'])
      })
    })

    it('withholds a Secure cookie by the given `secure` rather than the url\'s scheme', () => {
      jar.setCookie('sid=tok_7f3a; Secure', 'https://www.foobar.com/', undefined)

      expect(seenBy('http://www.foobar.com/')).toEqual([])
      expect(seenBy('http://www.foobar.com/', { secure: true })).toEqual(['sid=tok_7f3a'])
      expect(seenBy('https://www.foobar.com/', { secure: false })).toEqual([])
    })
  })

  describe('toughCookieToAutomationCookie', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('reports a refreshed Max-Age cookie as expiring Max-Age after the refresh', () => {
      jar.removeAllCookies()
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-11-20T12:00:00Z'))
      jar.setCookie('sid=tok_7f3a; Max-Age=60', 'https://www.foobar.com/', undefined)
      vi.setSystemTime(new Date('2026-11-20T12:00:45Z'))
      jar.setCookie('sid=tok_9c1e; Max-Age=60', 'https://www.foobar.com/', undefined)

      expect(jar.getAllCookies().map((cookie) => toughCookieToAutomationCookie(cookie, 'www.foobar.com'))).toEqual([expect.objectContaining({
        name: 'sid',
        value: 'tok_9c1e',
        expiry: Date.parse('2026-11-20T12:01:45Z') / 1000,
        maxAge: 60,
      })])
    })
  })

  describe('automationCookieToToughCookie', () => {
    const url = 'https://www.foobar.com/fixtures/page.html'

    // the trip a cookie makes from the server-side jar to a page's document.cookie
    const roundTrip = (setCookie: string) => {
      const source = new CookieJar()

      source.setCookie(setCookie, url, undefined)

      return automationCookieToToughCookie(toughCookieToAutomationCookie(source.getAllCookies()[0], 'www.foobar.com'), 'www.foobar.com')
    }

    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-11-20T12:00:00Z'))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('keeps the expiry of a cookie set with Expires', () => {
      const cookie = roundTrip('sid=tok_d41c9b07aa; HttpOnly; Expires=Fri, 20 Nov 2026 12:01:00 GMT')

      expect(cookie.expiryTime()).toEqual(Date.parse('2026-11-20T12:01:00Z'))
    })

    it('counts Max-Age from when the cookie was set', () => {
      const source = new CookieJar()

      source.setCookie('sid=tok_d41c9b07aa; HttpOnly; Max-Age=60', url, undefined)
      vi.setSystemTime(new Date('2026-11-20T12:00:50Z'))

      const cookie = automationCookieToToughCookie(toughCookieToAutomationCookie(source.getAllCookies()[0], 'www.foobar.com'), 'www.foobar.com')

      expect(cookie.expiryTime()).toEqual(Date.parse('2026-11-20T12:01:00Z'))
    })

    it('never expires a session cookie', () => {
      expect(roundTrip('sid=tok_d41c9b07aa; HttpOnly').expiryTime()).toEqual(Infinity)
    })

    it('never expires a cookie the browser reports without an expiry', () => {
      const cookie = automationCookieToToughCookie({ name: 'sid', value: 'tok_d41c9b07aa', domain: 'www.foobar.com', path: '/', expiry: null, maxAge: null, httpOnly: true, secure: false, sameSite: 'lax' }, 'www.foobar.com')

      expect(cookie.expiryTime()).toEqual(Infinity)
      expect(toughCookieToAutomationCookie(cookie, 'www.foobar.com').expiry).toEqual('Infinity')
    })

    it('expires a cookie set with Max-Age=0', () => {
      expect(roundTrip('sid=; Max-Age=0').expiryTime()).toBeLessThan(Date.now())
    })
  })
})
