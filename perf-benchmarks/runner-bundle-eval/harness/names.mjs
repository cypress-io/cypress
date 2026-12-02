#!/usr/bin/env node
// Names the modules of a shipped (path-less) runner bundle by matching each
// module's source against a fresh build whose ids are named in webpack stats.
//   node names.mjs <shipped.js> <built.js> <stats.json> <out.json>
// Sources are normalized by replacing numeric module ids, so identical
// modules match even when their ids differ between the builds.
import crypto from 'node:crypto'
import fs from 'node:fs'

const [shipped, built, statsPath, out] = process.argv.slice(2)

function modules (file) {
  const lines = fs.readFileSync(file, 'utf8').split('\n')
  const mods = new Map()
  let cur = null

  for (const l of lines) {
    const m = l.match(/^\/\* (\d+) \*\/$/)

    if (m) {
      cur = Number(m[1])
      mods.set(cur, [])
      continue
    }

    if (cur != null) mods.get(cur).push(l)
  }

  return new Map([...mods].map(([id, ls]) => [id, ls.join('\n')]))
}

const norm = (s) => s.replace(/__webpack_require__\(\d+\)/g, 'R()').replace(/_WEBPACK_IMPORTED_MODULE_\d+__/g, 'M').replace(/\/\*\*\*\/ \}\),?\s*$/, '').replace(/\s+/g, ' ').trim()
const hash = (s) => crypto.createHash('sha1').update(s).digest('hex')

const stats = JSON.parse(fs.readFileSync(statsPath, 'utf8'))
const named = new Map()
const walk = (s) => {
  for (const m of s.modules ?? []) {
    if (m.id != null && m.name && /cypress_runner/.test(JSON.stringify(m.chunks ?? '')) === false && !named.has(m.id)) named.set(m.id, m.name)
    for (const c of m.modules ?? []) if (c.id != null && !named.has(c.id)) named.set(c.id, c.name)
  }
  for (const c of s.children ?? []) if ((c.outputPath ?? '').endsWith('dist') && (c.entrypoints?.cypress_runner || Object.keys(c.namedChunkGroups ?? {}).includes('cypress_runner'))) walk(c)
}

walk(stats)
const builtMods = modules(built)
const byHash = new Map()
const byPrefix = new Map()

for (const [id, src] of builtMods) {
  const n = norm(src)

  byHash.set(hash(n), id)
  byPrefix.set(n.slice(0, 300), id)
}

const pkgOf = (name) => {
  if (!name) return '(unknown)'
  const nm = name.match(/node_modules\/((?:@[^/]+\/)?[^/]+)/g)

  if (nm) return nm.at(-1).replace('node_modules/', '')

  const p = name.match(/(?:\.\.\/|\.\/)?(?:\.\.\/)*(?:packages\/)?([a-z-]+)\/(src|lib|cypress)/)

  return p ? `@packages/${p[1]}` : name
}

const result = {}
let exact = 0
let prefix = 0

for (const [id, src] of modules(shipped)) {
  const n = norm(src)
  let bid = byHash.get(hash(n))

  if (bid != null) exact++
  else if ((bid = byPrefix.get(n.slice(0, 300))) != null) prefix++

  const name = bid != null ? named.get(bid) ?? null : null

  result[id] = { name: name ? name.replace(/^\.\/|^(\.\.\/)+/g, '') : null, pkg: pkgOf(name), match: bid == null ? 'none' : (bid === byHash.get(hash(n)) ? 'exact' : 'prefix') }
}

fs.writeFileSync(out, JSON.stringify(result, null, 1))
console.log(`modules ${Object.keys(result).length}, exact ${exact}, prefix ${prefix}, named ${Object.values(result).filter((r) => r.name).length}, stats names ${named.size}`)
