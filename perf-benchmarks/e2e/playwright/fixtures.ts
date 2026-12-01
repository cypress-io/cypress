import { test as base, expect } from '@playwright/test'
import type { Cookie } from '@playwright/test'
import users from '../cypress/fixtures/users.json'
import { resetDb, ssoOriginFor } from '../shared/node-helpers'
import type { StateCounts } from '../shared/node-helpers'

export type Role = keyof typeof users

export interface CartLine {
  productId: number
  variantId: string
  qty: number
}

const APP_PORT = Number(process.env.FH_APP_PORT ?? 4400)
const CART_KEY = 'fh_cart'

interface TestFixtures {
  /** Signs in through the API, cached per worker and role and validated on every use (the twin of cy.login's cy.session). */
  loginAs: (role?: Role) => Promise<void>
  /** Restores the seed on this worker's backend. */
  resetDb: () => Promise<StateCounts>
  /** Puts lines in localStorage.fh_cart before the app loads. Call it before the first page.goto. */
  seedCart: (lines: CartLine[]) => Promise<void>
  /** FernID's origin for this worker's backend: http://127.0.0.1:<app port + 1>. */
  ssoOrigin: string
}

interface WorkerFixtures {
  authCache: Map<string, Cookie[]>
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  // Each worker talks to its own backend: worker 0 on FH_APP_PORT, worker 1 on
  // FH_APP_PORT + 2 (its FernID on + 3), and so on.
  baseURL: async ({}, use, testInfo) => {
    await use(`http://localhost:${APP_PORT + 2 * testInfo.parallelIndex}`)
  },

  authCache: [async ({}, use) => {
    await use(new Map())
  }, { scope: 'worker' }],

  // Does the same HTTP work as cy.login's cy.session (cacheAcrossSpecs: true):
  // the first use logs in through the API and then validates with
  // GET /api/auth/me; every later use restores the cached cookies and
  // validates again, logging in afresh if validation fails.
  loginAs: async ({ context, baseURL, authCache, playwright }, use) => {
    await use(async (role = 'customer') => {
      const user = users[role]
      const key = `${baseURL}|${role}`
      const validate = async () => {
        const res = await context.request.get('/api/auth/me')

        return res.ok() && (await res.json())?.user?.email === user.email
      }
      const cached = authCache.get(key)

      if (cached) {
        await context.addCookies(cached)
        if (await validate()) return
      }

      const api = await playwright.request.newContext({ baseURL })
      const res = await api.post('/api/auth/login', { data: { email: user.email, password: user.password, remember: true } })

      if (res.status() !== 200) throw new Error(`Login as ${role} failed with ${res.status()}: ${await res.text()}`)

      const cookies = (await api.storageState()).cookies

      await api.dispose()
      authCache.set(key, cookies)
      await context.addCookies(cookies)
      if (!(await validate())) throw new Error(`Session for ${role} did not validate after login`)
    })
  },

  resetDb: async ({ baseURL }, use) => {
    await use(() => resetDb(baseURL!))
  },

  // Runs before any page script, but only once per test so that later
  // navigations see the cart the app has written since.
  seedCart: async ({ context }, use) => {
    await use(async (lines) => {
      await context.addInitScript(({ key, value }) => {
        try {
          if (window.location.origin === 'null' || window.sessionStorage.getItem('__fh_cart_seeded')) return

          window.localStorage.setItem(key, value)
          window.sessionStorage.setItem('__fh_cart_seeded', '1')
        } catch {
          // about:blank and opaque origins have no storage.
        }
      }, { key: CART_KEY, value: JSON.stringify(lines) })
    })
  },

  ssoOrigin: async ({ baseURL }, use) => {
    await use(ssoOriginFor(baseURL!))
  },
})

export { expect }
