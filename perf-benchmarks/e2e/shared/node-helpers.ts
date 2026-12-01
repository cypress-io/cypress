// Node-side helpers shared by the Cypress tasks (cypress.config.ts) and the
// Playwright tests, so both tools do the same work outside the browser.
import fs from 'fs'
import path from 'path'

export const DEFAULT_BASE_URL = 'http://localhost:4400'

export interface StateCounts {
  users: number
  products: number
  orders: number
  reviews: number
  posts: number
  addresses: number
  notifications: number
  outbox: number
  contacts: number
  newsletter: number
  featured: number[]
  lockedAccounts: string[]
}

export interface OutboxEmail {
  id: number
  to: string
  subject: string
  text: string
  links: string[]
  sentAt: string
}

export interface SeedCounts {
  orders?: number
  products?: number
}

export interface SeedResult {
  added: { orders: number[], products: number[] }
  state: StateCounts
}

async function call<T> (baseUrl: string, method: string, route: string, body?: unknown): Promise<T> {
  const res = await fetch(new URL(route, baseUrl), {
    method,
    headers: body === undefined ? { accept: 'application/json' } : { accept: 'application/json', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

  if (!res.ok) {
    throw new Error(`${method} ${route} on ${baseUrl} failed with ${res.status}: ${await res.text()}`)
  }

  return res.json() as Promise<T>
}

/** POST /api/test/reset: restores the exact seed. Resolves with the new counts. */
export async function resetDb (baseUrl: string): Promise<StateCounts> {
  const { state } = await call<{ ok: boolean, state: StateCounts }>(baseUrl, 'POST', '/api/test/reset')

  return state
}

/** POST /api/test/seed: adds deterministic extra orders and products. */
export function seedDb (baseUrl: string, counts: SeedCounts): Promise<SeedResult> {
  return call<SeedResult>(baseUrl, 'POST', '/api/test/seed', counts)
}

/** GET /api/test/state */
export function dbState (baseUrl: string): Promise<StateCounts> {
  return call<StateCounts>(baseUrl, 'GET', '/api/test/state')
}

/** Every email sent to `to`, newest first. */
export async function outbox (baseUrl: string, to: string): Promise<OutboxEmail[]> {
  const { items } = await call<{ items: OutboxEmail[] }>(baseUrl, 'GET', `/api/test/outbox?to=${encodeURIComponent(to)}`)

  return items
}

/** The newest email sent to `to`, or null when there is none. */
export async function latestEmail (baseUrl: string, to: string): Promise<OutboxEmail | null> {
  return (await outbox(baseUrl, to))[0] ?? null
}

/** FernID runs on the app port + 1 and is always reached as 127.0.0.1. */
export function ssoOriginFor (baseUrl: string): string {
  const url = new URL(baseUrl)
  const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80))

  return `http://127.0.0.1:${port + 1}`
}

/** RFC 4180 CSV parser: quoted fields, doubled quotes, CRLF or LF. */
export function parseCsv (text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const src = text.replace(/^﻿/, '')

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]

    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') {
        quoted = false
      } else {
        cell += ch
      }
    } else if (ch === '"' && cell === '') {
      quoted = true
    } else if (ch === ',') {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++

      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else {
      cell += ch
    }
  }

  if (cell !== '' || row.length) {
    row.push(cell)
    rows.push(row)
  }

  return rows
}

/** Parses CSV text with a header row into one object per data row. */
export function csvRecords (text: string): Array<Record<string, string>> {
  const [header = [], ...rows] = parseCsv(text)

  return rows
    .filter((r) => r.some((c) => c !== ''))
    .map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])))
}

/** Reads and parses a CSV file. Relative paths resolve against `root`. */
export function readCsvFile (file: string, root = process.cwd()): Array<Record<string, string>> {
  return csvRecords(fs.readFileSync(path.resolve(root, file), 'utf8'))
}

/** Deletes every file in `dir` (used for the downloads folder). */
export function clearDir (dir: string): null {
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })

  return null
}

/** Lists the file names in `dir`, sorted; an empty list when it doesn't exist. */
export function listDir (dir: string): string[] {
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []
}
