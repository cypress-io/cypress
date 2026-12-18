interface ExistingCookie {
  name: string
  value: string
  httpOnly?: boolean
  secure?: boolean
}

interface WriteCase {
  // `{site}` is replaced with the registrable domain of the page
  write: string
  title?: string
  https?: boolean
  existing?: ExistingCookie
  // a path the page moves to with history.pushState() before the write
  pushState?: string
  // the page that makes the write, /fixtures/secondary-origin.html unless set
  page?: string
  // Firefox handles the write differently from the cookie spec, which the patch follows
  notFirefox?: boolean
  // the first Firefox version known to handle the write the way Chrome does
  firefoxFrom?: number
}

interface RecordArgs {
  site: string
  url: string
  write: string
  existing?: ExistingCookie
  pushState?: string
}

type WriteArgs = Pick<RecordArgs, 'write' | 'pushState'>

// Runs in the page, sent as source, so it can't close over anything. Chained off cy.tab(), its
// arguments come after the tab's elements; as a parent command, they come first.
const writeCookie = (elementsOrArgs: unknown[] | WriteArgs, chainedArgs?: WriteArgs) => {
  const args = Array.isArray(elementsOrArgs) ? chainedArgs : elementsOrArgs

  if (!args) throw new Error('writeCookie() needs the write to make')

  const { write, pushState } = args

  if (pushState) window.history.pushState({}, '', pushState)

  document.cookie = write
  document.cookie = 'written=1; Path=/'
}

// What the write did: the page's document.cookie and the browser's cookies, read once the write reached the browser.
// `readDocumentCookie` reads document.cookie in the page that made the write.
const recorded = (site: string, readDocumentCookie: () => Cypress.Chainable<string>) => {
  // cross-origin writes reach the browser asynchronously and in order
  const waitForWrite = (attempts: number) => {
    cy.getCookie('written', { domain: `www.${site}`, log: false }).then((cookie) => {
      if (cookie) return

      if (attempts === 200) throw new Error('the document.cookie write never reached the browser')

      waitForWrite(attempts + 1)
    })
  }

  waitForWrite(0)

  return readDocumentCookie().then((documentCookie) => {
    return cy.getAllCookies().then((cookies) => {
      const now = Date.now() / 1000

      return {
        documentCookie: documentCookie.split('; ').filter((pair) => pair !== 'written=1').sort(),
        cookies: cookies
        .filter((cookie) => cookie.domain.endsWith(site) && cookie.name !== 'written')
        .map((cookie) => {
          return {
            name: cookie.name,
            value: cookie.value,
            domain: cookie.domain.replace(site, '{site}'),
            path: cookie.path,
            secure: cookie.secure,
            httpOnly: cookie.httpOnly,
            hostOnly: !!cookie.hostOnly,
            // Cypress stores a cookie without a SameSite attribute as lax; browsers
            // report it as missing (Chromium) or 'unspecified' (Firefox)
            sameSite: `${cookie.sameSite || 'lax'}`.replace('unspecified', 'lax'),
            expiresInHours: cookie.expiry ? Math.round((cookie.expiry - now) / 3600) : null,
          }
        })
        .sort((a, b) => `${a.name} ${a.domain} ${a.path}`.localeCompare(`${b.name} ${b.domain} ${b.path}`)),
      }
    })
  })
}

const setExisting = ({ site, existing }: RecordArgs) => {
  if (existing) {
    cy.setCookie(existing.name, existing.value, {
      domain: `www.${site}`,
      hostOnly: true,
      path: '/',
      httpOnly: !!existing.httpOnly,
      secure: !!existing.secure,
    })
  }
}

// Every AUT off baseUrl's site has its document.cookie patched, so the browser's own handling is
// recorded in a tab the AUT opens, where the page is top-level, as the runner is in legacy's primary origin.
const recordNative = (args: RecordArgs) => {
  const host = `www.${args.site}`

  cy.visit('/fixtures/generic.html')
  cy.evaluate({ args: { url: args.url } }, ({ url }) => {
    const link = document.createElement('a')

    link.id = 'native-tab'
    link.href = url
    link.target = '_blank'
    link.textContent = 'native'
    document.body.append(link)
  })

  cy.get('#native-tab').click()
  cy.tab(host).find('body')

  setExisting(args)
  cy.tab(host).evaluate({ args: { write: args.write, pushState: args.pushState } }, writeCookie)

  return recorded(args.site, () => cy.tab(host).evaluate(() => document.cookie))
}

const recordPatched = (args: RecordArgs) => {
  cy.visit(args.url)

  setExisting(args)
  cy.evaluate({ args: { write: args.write, pushState: args.pushState } }, writeCookie)

  return recorded(args.site, () => cy.evaluate(() => document.cookie))
}

const cases: WriteCase[] = [
  // path
  { write: 'foo=bar; Path=/' },
  { write: 'foo=bar' },
  { write: 'foo=bar; Path=/fixtures/auth' },
  { write: 'foo=bar; Path=fixtures' },
  { write: 'foo=bar; Path=/a; Path=/' },
  { write: 'foo=bar', title: 'foo=bar after pushState to another directory', pushState: '/account/settings/profile' },
  { write: 'foo=bar; Path=/account', title: 'foo=bar; Path=/account after pushState into it', pushState: '/account/settings/profile' },

  // domain
  { write: 'foo=bar; Domain={site}; Path=/' },
  { write: 'foo=bar; Domain=.{site}; Path=/' },
  { write: 'foo=bar; Domain=www.{site}; Path=/' },
  { write: 'foo=bar; Domain=WWW.{site}; Path=/' },
  { write: 'foo=bar; Domain=app.{site}; Path=/' },
  { write: 'foo=bar; Domain=app.www.{site}; Path=/' },
  { write: 'foo=bar; Domain=com; Path=/' },
  { write: 'foo=bar; Domain=other.example; Path=/' },
  { write: 'foo=bar; Domain=; Path=/' },

  // lifetime
  { write: 'foo=bar; Max-Age=7200; Path=/' },
  { write: 'foo=bar; Max-Age=99999999999; Path=/' },
  { write: 'foo=bar; Expires=Thu, 01 Jan 1970 00:00:01 GMT; Path=/' },
  { write: 'foo=bar; Expires=Thu, 01 Jan 1970 00:00:01 GMT; Max-Age=7200; Path=/' },
  { write: 'foo=; Max-Age=0; Path=/', existing: { name: 'foo', value: 'bar' } },
  { write: 'foo=baz; Path=/', existing: { name: 'foo', value: 'bar' } },

  // HttpOnly
  { write: 'foo=bar; HttpOnly; Path=/' },
  { write: 'foo=baz; Path=/', title: 'foo=baz; Path=/ over an HttpOnly cookie', existing: { name: 'foo', value: 'bar', httpOnly: true } },
  { write: 'foo=baz', title: 'foo=baz under an HttpOnly cookie', existing: { name: 'foo', value: 'bar', httpOnly: true } },
  { write: 'foo=; Max-Age=0; Path=/', title: 'foo=; Max-Age=0; Path=/ over an HttpOnly cookie', existing: { name: 'foo', value: 'bar', httpOnly: true } },

  // Secure
  { write: 'foo=bar; Secure; Path=/' },
  { write: 'foo=bar; Secure; Path=/', https: true },
  { write: 'foo=baz; Path=/', title: 'foo=baz; Path=/ over a Secure cookie', existing: { name: 'foo', value: 'bar', secure: true } },
  { write: 'foo=baz; Path=/fixtures', title: 'foo=baz; Path=/fixtures under a Secure cookie', existing: { name: 'foo', value: 'bar', secure: true }, notFirefox: true },
  { write: 'foo=baz; Path=/', title: 'foo=baz; Path=/ over a Secure cookie', https: true, existing: { name: 'foo', value: 'bar', secure: true } },

  // SameSite
  { write: 'foo=bar; SameSite=Strict; Path=/' },
  { write: 'foo=bar; SameSite=Lax; Path=/' },
  { write: 'foo=bar; SameSite=None; Path=/' },
  { write: 'foo=bar; SameSite=None; Path=/', https: true },
  { write: 'foo=bar; SameSite=None; Secure; Path=/', https: true },
  { write: 'foo=bar; SameSite=bogus; Path=/' },

  // prefixes
  { write: '__Secure-foo=bar; Path=/', https: true },
  { write: '__secure-foo=bar; Path=/', https: true },
  { write: '__Secure-foo=bar; Secure; Path=/', https: true },
  { write: '__Secure-foo=bar; Secure; Path=/' },
  { write: '__Host-foo=bar; Secure; Path=/', https: true },
  { write: '__Host-foo=bar; Secure', https: true },
  { write: '__Host-foo=bar; Secure; Path=/fixtures', https: true },
  { write: '__Host-foo=bar; Secure; Path=/; Domain=www.{site}', https: true },
  { write: '__host-foo=bar; Path=/', https: true },
  // Firefox 154 stores this cookie at the page's default path
  { write: '__Host-foo=bar; Secure', title: '__Host-foo=bar; Secure from a page at /', https: true, page: '/', firefoxFrom: 159 },
  { write: '__Host-foo=bar; Secure; Path=/', title: '__Host-foo=bar; Secure; Path=/ from a page at /', https: true, page: '/' },
  { write: '__Http-foo=bar; Secure; Path=/', https: true },
  { write: '__Host-Http-foo=bar; Secure; Path=/', https: true },

  // names and values
  { write: 'foo', notFirefox: true },
  { write: '=foo', notFirefox: true },
  { write: 'foo=' },
  { write: '=' },
  { write: '=__Host-foo=bar; Secure; Path=/', https: true },
  { write: 'foo=bar=baz; Path=/' },
  { write: ' foo = bar ; Path=/' },
  { write: 'foo="bar"; Path=/' },
  { write: 'foo=bar baz; Path=/' },
  { write: 'foo=b\u0001ar; Path=/', title: 'foo=b\\u0001ar; Path=/' },
  { write: 'foo=bar\nbaz=qux; Path=/', title: 'foo=bar\\nbaz=qux; Path=/' },
  { write: '=foo\nbar; Path=/', title: '=foo\\nbar; Path=/' },
  { write: 'foo=bar; Path=/; Other=\u0001', title: 'foo=bar; Path=/; Other=\\u0001' },
  { write: `foo=${'a'.repeat(5000)}; Path=/`, title: 'a name and value over 4096 bytes' },
  { write: `foo=bar; Path=/${'a'.repeat(1100)}`, title: 'an attribute value over 1024 bytes' },
]

// Compares what a document.cookie write does in a top-level page, where the
// browser handles it, with what the same write does in a cross-origin AUT.
describe('experimental driver: document.cookie writes in a cross-origin AUT match the browser', { browser: ['!webkit', '!electron'] }, () => {
  cases.forEach(({ write, title, https, existing, pushState, page, notFirefox, firefoxFrom }) => {
    it(`${title || write} (${https ? 'https' : 'http'})`, { browser: notFirefox ? '!firefox' : undefined }, function () {
      if (firefoxFrom && Cypress.isBrowser('firefox') && Number(Cypress.browser.majorVersion) < firefoxFrom) return this.skip()

      const args = (site: string): RecordArgs => {
        const origin = https ? `https://www.${site}:3502` : `http://www.${site}:3500`

        return { site, url: `${origin}${page || '/fixtures/secondary-origin.html'}`, write: write.replace('{site}', site), existing, pushState }
      }

      recordNative(args('foobar.com')).then((native) => {
        recordPatched(args('barbaz.com')).then((patched) => {
          expect(patched, `the cross-origin AUT gave ${JSON.stringify(patched)}, the browser gave ${JSON.stringify(native)}`).to.deep.equal(native)
        })
      })
    })
  })
})

// eslint-disable-next-line mocha/no-exports -- exports nothing: it makes TypeScript and webpack treat this spec as a module
export {}
