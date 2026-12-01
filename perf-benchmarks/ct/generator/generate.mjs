#!/usr/bin/env node
// Deterministic generator for the component-testing benchmark's React 18 +
// TypeScript component library.
//
//   node ct/generator/generate.mjs --size S|M|L --out <projectDir>
//
// Writes <out>/src (replacing any previous one) and <out>/ct-manifest.json.
// The same size always produces byte-identical output.
//
// Layout of the generated src/:
//   theme/, hooks/, utils/, styles/   shared infrastructure (fixed, no components)
//   components/<area>/<Core>/         the area's hand-written core panel (fixed)
//   components/<area>/<area>.data.ts  the area's sample records (fixed)
//   components/<area>/<area>.context.tsx  the area's workspace context (fixed)
//   components/<area>/<Name>/         generated components; their number grows with size
//   features/FeatureNN.tsx            renders the area's core panel and overview
//
// A "component" is a <Name>/<Name>.tsx folder under src/components. Sizes fix
// the total number of components: S 40, M 160, L 480 (12 of them are the core
// panels). Every generated component belongs to exactly one area and is reached
// from that area's Feature through the <Area>Overview composite, so the twelve
// features import disjoint slices that together cover the whole library.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { AREAS, PEOPLE, QUALIFIERS } from './areas.mjs'

const GENERATOR_DIR = path.dirname(fileURLToPath(import.meta.url))
const STATIC_DIR = path.join(GENERATOR_DIR, 'static')
const KINDS_DIR = path.join(GENERATOR_DIR, 'kinds')

export const SIZE_COMPONENTS = { S: 40, M: 160, L: 480 }

const ACCENTS = ['#2f6b45', '#2d5f8a', '#8a4f2d', '#6b3f8a', '#8a2d5f', '#3f6b8a', '#5f6b2d', '#2d8a7a']
const STATUS_TINTS = ['#d9ebdf', '#dbeafe', '#fde68a', '#f8d7d7']

// ---------------------------------------------------------------- randomness

function mulberry32 (seed) {
  let a = seed >>> 0

  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a

    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function seedOf (text) {
  let h = 0x811c9dc5

  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }

  return h >>> 0
}

const rngFor = (...parts) => mulberry32(seedOf(parts.join('|')))
const pick = (rng, list) => list[Math.floor(rng() * list.length)]
const int = (rng, min, max) => min + Math.floor(rng() * (max - min + 1))

function shuffle (rng, list) {
  const copy = [...list]

  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))

    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }

  return copy
}

// ------------------------------------------------------------------- helpers

const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1)
const kebab = (s) => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
const quote = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
const asciiSlug = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '')

function fill (template, tokens) {
  return template.replace(/__([A-Za-z]+)__/g, (match, key) => {
    if (!(key in tokens)) throw new Error(`template token ${match} has no value`)

    return String(tokens[key])
  })
}

const templateCache = new Map()

function template (file) {
  if (!templateCache.has(file)) templateCache.set(file, fs.readFileSync(path.join(KINDS_DIR, file), 'utf8'))

  return templateCache.get(file)
}

function areaTokens (area) {
  const Entity = area.Entity

  return {
    area: area.key,
    Area: area.Area,
    Entity,
    entity: Entity.toLowerCase(),
    entities: area.entities,
    RecordType: `${Entity}Record`,
    StatusType: `${Entity}Status`,
    recordsVar: `${lower(Entity)}Records`,
    statusesVar: `${lower(Entity)}Statuses`,
    labelsVar: `${lower(Entity)}Labels`,
    useWorkspace: `use${area.Area}Workspace`,
    Provider: `${area.Area}WorkspaceProvider`,
    amountFormat: area.amountFormat,
  }
}

function statusClasses (area) {
  return area.statuses.map((status, i) => `.${status} {\n  background: ${STATUS_TINTS[i % STATUS_TINTS.length]};\n}`).join('\n\n')
}

// --------------------------------------------------------------------- kinds
//
// Leaf kinds render data from the area's records. Each returns the extra
// template tokens for one instance and the JSX a parent uses to render it.

const LEAF_KINDS = {
  StatTile: {
    suffix: 'Tile',
    tokens: (rng, c) => ({
      label: `${c.Qualifier} ${c.area.labels.amount.toLowerCase()}`,
      metric: rng() < 0.7 ? 'amount' : 'count',
      format: c.area.amountFormat,
      target: int(rng, 2, 9) * (c.area.amountRange[1] >= 10000 ? 10000 : 1000),
      sparkline: rng() < 0.6 ? 'true' : 'false',
    }),
    usage: (c, t) => `<${c.name} label=${quote(t.label)} />`,
  },
  StatusBreakdown: {
    suffix: 'Breakdown',
    tokens: (rng, c) => ({
      title: `${c.Qualifier} by ${c.area.labels.status.toLowerCase()}`,
      measure: rng() < 0.5 ? 'records' : 'amount',
    }),
    usage: (c, t) => `<${c.name} title=${quote(t.title)} />`,
  },
  RecordTable: {
    suffix: 'Table',
    tokens: (rng, c) => ({
      title: `${c.Qualifier} ${c.area.entities}`,
      pageSize: pick(rng, [4, 5, 6]),
      sortKey: pick(rng, ['name', 'date', 'amount']),
      sortDirection: pick(rng, ['ascending', 'descending']),
    }),
    usage: (c, t) => `<${c.name} title=${quote(t.title)} pageSize={${t.pageSize}} />`,
  },
  RecordList: {
    suffix: 'List',
    tokens: (rng, c) => ({ title: `${c.Qualifier} ${c.area.entities}`, limit: pick(rng, [5, 6, 8]) }),
    usage: (c, t) => `<${c.name} title=${quote(t.title)} />`,
  },
  RecordForm: {
    suffix: 'Form',
    tokens: (rng, c) => ({
      title: `New ${c.tokens.entity} · ${c.Qualifier.toLowerCase()}`,
      submitLabel: pick(rng, ['Save', 'Create', `Add ${c.tokens.entity}`]),
      defaultDate: `2026-11-${String(int(rng, 2, 27)).padStart(2, '0')}`,
      notify: rng() < 0.5 ? 'true' : 'false',
    }),
    usage: (c, t) => `<${c.name} title=${quote(t.title)} />`,
  },
  DetailsDialog: {
    suffix: 'Dialog',
    tokens: (rng, c) => ({ triggerLabel: `${c.Qualifier} details`, recordIndex: int(rng, 0, 11) }),
    usage: (c) => `<${c.name} />`,
  },
  ActivityFeed: {
    suffix: 'Feed',
    tokens: (rng, c) => ({
      title: `${c.Qualifier} activity`,
      initialCount: pick(rng, [3, 4, 5]),
      verbs: shuffle(rng, ['Updated', 'Reviewed', 'Approved', 'Flagged', 'Archived', 'Assigned', 'Commented on']).slice(0, 3).map(quote).join(', '),
    }),
    usage: (c, t) => `<${c.name} title=${quote(t.title)} />`,
  },
  MonthCalendar: {
    suffix: 'Calendar',
    tokens: (rng, c) => ({ title: `${c.Qualifier} calendar`, month: `2026-${String(int(rng, 5, 10)).padStart(2, '0')}-01` }),
    usage: (c) => `<${c.name} />`,
  },
  FilterBar: {
    suffix: 'Filters',
    tokens: (rng, c) => ({ title: `${c.Qualifier} filters`, sort: pick(rng, ['amount-desc', 'amount-asc', 'name']) }),
    usage: (c, t) => `<${c.name} title=${quote(t.title)} />`,
  },
  MilestoneTracker: {
    suffix: 'Milestones',
    tokens: (rng, c) => ({ title: `${c.Qualifier} milestones`, limit: pick(rng, [4, 5, 6]), offsetDays: int(rng, 0, 120) }),
    usage: (c, t) => `<${c.name} title=${quote(t.title)} />`,
  },
}

const LEAF_KIND_NAMES = Object.keys(LEAF_KINDS)
const SECTION_KINDS = { CollapsibleSection: 'Section', TabbedSection: 'Tabs' }

// ---------------------------------------------------------------- data files

function recordsFor (area) {
  const rng = rngFor('records', area.key)
  const names = shuffle(rng, area.names).slice(0, 12)
  const owners = area.owners ?? PEOPLE

  return names.map((name, i) => {
    const owner = pick(rng, owners)
    const isPerson = !area.owners
    const email = isPerson ? `${asciiSlug(owner)}@example.com` : `${asciiSlug(owner).replace(/\./g, '-')}@example.com`
    const [lo, hi] = area.amountRange
    const raw = lo + rng() * (hi - lo)
    const amount = area.amountFormat === 'currency' ? Math.round(raw * 100) / 100 : Math.round(raw)
    const month = int(rng, 1, 10)
    const day = int(rng, 1, 28)

    return {
      id: `${area.idPrefix}-${String(300 + i * 7 + int(rng, 0, 6))}`,
      name,
      owner,
      email,
      status: area.statuses[i % area.statuses.length],
      date: `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      amount,
      count: int(rng, area.countRange[0], area.countRange[1]),
    }
  })
}

function dataFile (area) {
  const t = areaTokens(area)
  const records = recordsFor(area).map((r) => `  { id: ${quote(r.id)}, name: ${quote(r.name)}, owner: ${quote(r.owner)}, email: ${quote(r.email)}, status: ${quote(r.status)}, date: ${quote(r.date)}, amount: ${r.amount}, count: ${r.count} },`)

  return fill(template('area.data.ts.tmpl'), {
    ...t,
    statusUnion: area.statuses.map(quote).join(' | '),
    statusList: area.statuses.map(quote).join(', '),
    labels: Object.entries(area.labels).map(([k, v]) => `  ${k}: ${quote(v)},`).join('\n'),
    records: records.join('\n'),
  })
}

// --------------------------------------------------------------- tree layout

// Splits `count` generated components (including the overview) into a tree:
// Overview -> sections -> nested sections -> leaves.
function planArea (area, count) {
  const rng = rngFor('plan', area.key, count)
  const qualifiers = shuffle(rng, QUALIFIERS)
  const kinds = shuffle(rng, LEAF_KIND_NAMES)
  const t = areaTokens(area)
  const overview = { name: `${area.Area}Overview`, kind: 'Overview', children: [], depth: 0 }
  const others = count - 1

  if (others > qualifiers.length) throw new Error(`area ${area.key} needs ${others} components; only ${qualifiers.length} qualifiers`)

  const sectionCount = others >= 4 ? Math.max(1, Math.round(others * 0.15)) : 0
  const topCount = sectionCount >= 4 ? Math.ceil(sectionCount / 2) : sectionCount
  const leafCount = others - sectionCount
  let q = 0

  const sections = Array.from({ length: sectionCount }, (_, i) => {
    const kind = rng() < 0.5 ? 'CollapsibleSection' : 'TabbedSection'
    const Qualifier = qualifiers[q++]

    return { name: `${area.Entity}${Qualifier}${SECTION_KINDS[kind]}`, kind, Qualifier, children: [], top: i < topCount }
  })

  const tops = sections.filter((s) => s.top)
  const nested = sections.filter((s) => !s.top)

  nested.forEach((section, i) => tops[i % tops.length].children.push(section))

  const containers = [overview, ...tops, ...nested]

  for (let i = 0; i < leafCount; i++) {
    const kind = kinds[i % kinds.length]
    const Qualifier = qualifiers[q++]
    const leaf = { name: `${area.Entity}${Qualifier}${LEAF_KINDS[kind].suffix}`, kind, Qualifier, children: [] }

    containers[i % containers.length].children.push(leaf)
  }

  overview.children.unshift(...tops)

  const all = []
  const walk = (node) => {
    all.push(node)
    node.children.forEach(walk)
  }

  walk(overview)

  return { overview, nodes: all, tokens: t }
}

// ------------------------------------------------------------ code emitters

function childImports (node) {
  return node.children.map((child) => `import { ${child.name} } from '../${child.name}/${child.name}'`).join('\n')
}

function emitLeaf (area, node, rng, tokens) {
  const kind = LEAF_KINDS[node.kind]
  const ctx = { area, name: node.name, Qualifier: node.Qualifier, tokens }
  const extra = kind.tokens(rng, ctx)

  node.usage = kind.usage(ctx, extra)

  const all = { ...tokens, ...extra, Name: node.name, accent: pick(rng, ACCENTS), statusClasses: statusClasses(area) }

  return { tsx: fill(template(`${node.kind}.tsx.tmpl`), all), css: fill(template(`${node.kind}.css.tmpl`), all) }
}

function emitComposite (area, node, rng, tokens) {
  const indent = (n) => ' '.repeat(n)
  const all = { ...tokens, Name: node.name, accent: pick(rng, ACCENTS), childImports: childImports(node) }

  if (node.kind === 'Overview') {
    all.children = node.children.map((child) => `${indent(10)}${child.usage}`).join('\n')
  } else if (node.kind === 'CollapsibleSection') {
    all.title = `${node.Qualifier} ${area.entities}`
    all.description = `${node.Qualifier} view of ${area.entities}, grouped for the ${pick(rng, ['weekly', 'monthly', 'quarterly'])} review.`
    all.childCount = node.children.length
    all.updatedAt = `2026-11-01T${String(int(rng, 6, 11)).padStart(2, '0')}:${String(int(rng, 0, 59)).padStart(2, '0')}:00`
    all.children = node.children.map((child) => `${indent(8)}${child.usage}`).join('\n')
    node.usage = `<${node.name} title=${quote(all.title)} />`
  } else {
    all.title = `${node.Qualifier} ${area.entities}`
    all.tabs = node.children.map((child) => `  { id: ${quote(kebab(child.name))}, label: ${quote(child.label)} },`).join('\n')
    all.panels = node.children.map((child) => [
      `${indent(6)}<div`,
      `${indent(8)}role="tabpanel"`,
      `${indent(8)}id={\`${node.name}-panel-${kebab(child.name)}\`}`,
      `${indent(8)}aria-labelledby={\`${node.name}-tab-${kebab(child.name)}\`}`,
      `${indent(8)}className={styles.panel}`,
      `${indent(8)}hidden={active !== ${quote(kebab(child.name))}}`,
      `${indent(6)}>`,
      `${indent(8)}${child.usage}`,
      `${indent(6)}</div>`,
    ].join('\n')).join('\n')
    node.usage = `<${node.name} title=${quote(all.title)} />`
  }

  return { tsx: fill(template(`${node.kind}.tsx.tmpl`), all), css: fill(template(`${node.kind}.css.tmpl`), all) }
}

function labelFor (node) {
  return node.name.replace(/^[A-Z][a-z]+/, '').replace(/([a-z])([A-Z])/g, '$1 $2')
}

function featureFile (area, index) {
  const nn = String(index + 1).padStart(2, '0')
  const core = area.core
  const overview = `${area.Area}Overview`

  return `import type { ComponentProps } from 'react'
import { ThemeProvider } from '../theme/ThemeContext'
import { ${core} } from '../components/${area.key}/${core}/${core}'
import { ${overview} } from '../components/${area.key}/${overview}/${overview}'
import * as styles from './FeaturePage.module.css'

export type Feature${nn}Props = ComponentProps<typeof ${core}>

export function Feature${nn} (props: Feature${nn}Props) {
  return (
    <ThemeProvider>
      <main className={styles.page} data-test="feature-${nn}">
        <header className={styles.header}>
          <p className={styles.eyebrow}>Fernhill Outfitters admin</p>
          <h1 className={styles.title}>${area.title}</h1>
        </header>
        <${core} {...props} />
        <${overview} />
      </main>
    </ThemeProvider>
  )
}
`
}

const FEATURE_CSS = `.page {
  display: grid;
  gap: 16px;
  max-width: 960px;
  margin: 0 auto;
  padding: 16px;
}

.header {
  display: grid;
  gap: 2px;
}

.eyebrow {
  margin: 0;
  color: #5b6a5f;
  font-size: 11px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.title {
  margin: 0;
  font-size: 22px;
}
`

// ------------------------------------------------------------------ writing

function write (file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

function copyStatic (fromDir, toDir) {
  for (const entry of fs.readdirSync(fromDir, { withFileTypes: true })) {
    const from = path.join(fromDir, entry.name)
    const to = path.join(toDir, entry.name)

    if (entry.isDirectory()) copyStatic(from, to)
    else write(to, fs.readFileSync(from))
  }
}

function countLines (file) {
  return fs.readFileSync(file, 'utf8').split('\n').filter((line) => line.trim() !== '').length
}

function walkFiles (dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)

    if (entry.isDirectory()) walkFiles(full, out)
    else out.push(full)
  }

  return out
}

// Follows relative imports from each Feature file and checks the contract the
// benchmark relies on: the features' component sets are disjoint and together
// cover every component. Records each feature's actual component count.
function checkSlices (srcDir, features, componentFiles) {
  const importsOf = (file) => [...fs.readFileSync(file, 'utf8').matchAll(/from '(\.[^']+)'/g)]
    .map((m) => path.resolve(path.dirname(file), m[1]))
    .map((base) => ['.tsx', '.ts', ''].map((ext) => base + ext).find((f) => fs.existsSync(f) && fs.statSync(f).isFile()))
    .filter(Boolean)
  const owner = new Map()

  for (const feature of features) {
    const seen = new Set()
    const stack = [path.join(srcDir, 'features', `${feature.feature}.tsx`)]

    while (stack.length) {
      const file = stack.pop()

      if (seen.has(file)) continue
      seen.add(file)
      stack.push(...importsOf(file))
    }

    const mine = componentFiles.filter((f) => seen.has(f))

    for (const f of mine) {
      if (owner.has(f)) throw new Error(`${path.relative(srcDir, f)} is imported by both ${owner.get(f)} and ${feature.feature}`)
      owner.set(f, feature.feature)
    }

    feature.components = mine.length
  }

  const orphans = componentFiles.filter((f) => !owner.has(f))

  if (orphans.length) throw new Error(`not reached from any feature: ${orphans.map((f) => path.relative(srcDir, f)).join(', ')}`)
}

// Component counts per area: the remainder goes to the first areas.
function perAreaCounts (size) {
  const total = SIZE_COMPONENTS[size]
  const generated = total - AREAS.length
  const base = Math.floor(generated / AREAS.length)
  const extra = generated % AREAS.length

  return AREAS.map((_, i) => base + (i < extra ? 1 : 0))
}

export function generate ({ size, out }) {
  if (!(size in SIZE_COMPONENTS)) throw new Error(`--size must be one of ${Object.keys(SIZE_COMPONENTS).join(', ')}`)
  if (!out) throw new Error('--out is required')

  const srcDir = path.join(out, 'src')

  fs.rmSync(srcDir, { recursive: true, force: true })
  copyStatic(path.join(STATIC_DIR, 'src'), srcDir)
  write(path.join(srcDir, 'features', 'FeaturePage.module.css'), FEATURE_CSS)

  const counts = perAreaCounts(size)
  const features = []

  AREAS.forEach((area, index) => {
    const areaDir = path.join(srcDir, 'components', area.key)
    const tokens = areaTokens(area)
    const plan = planArea(area, counts[index])
    const rng = rngFor('emit', area.key, size)

    write(path.join(areaDir, `${area.key}.data.ts`), dataFile(area))
    write(path.join(areaDir, `${area.key}.context.tsx`), fill(template('area.context.tsx.tmpl'), tokens))

    for (const node of plan.nodes) node.label = labelFor(node)

    // Children first, so each parent knows how its children are rendered.
    for (const node of [...plan.nodes].reverse()) {
      const emitted = node.kind in LEAF_KINDS ? emitLeaf(area, node, rng, tokens) : emitComposite(area, node, rng, tokens)

      write(path.join(areaDir, node.name, `${node.name}.tsx`), emitted.tsx)
      write(path.join(areaDir, node.name, `${node.name}.module.css`), emitted.css)
    }

    write(path.join(srcDir, 'features', `Feature${String(index + 1).padStart(2, '0')}.tsx`), featureFile(area, index))

    features.push({
      feature: `Feature${String(index + 1).padStart(2, '0')}`,
      area: area.key,
      core: area.core,
      overview: plan.overview.name,
      generated: plan.nodes.length,
      components: null,
      kinds: plan.nodes.reduce((acc, node) => ({ ...acc, [node.kind]: (acc[node.kind] || 0) + 1 }), {}),
    })
  })

  const files = walkFiles(srcDir)
  const isComponent = (f) => /\/components\/[^/]+\/([^/]+)\/\1\.tsx$/.test(f)
  const componentFiles = files.filter(isComponent)

  checkSlices(srcDir, features, componentFiles.filter(isComponent))

  const sum = (list) => list.reduce((n, f) => n + countLines(f), 0)
  const code = files.filter((f) => /\.(ts|tsx)$/.test(f))
  const css = files.filter((f) => f.endsWith('.css'))

  const manifest = {
    size,
    components: componentFiles.length,
    features: features.length,
    files: files.length,
    loc: {
      // Non-blank lines.
      componentTsx: sum(componentFiles),
      allTsTsx: sum(code),
      css: sum(css),
    },
    perFeature: features,
  }

  if (manifest.components !== SIZE_COMPONENTS[size]) {
    throw new Error(`generated ${manifest.components} components, expected ${SIZE_COMPONENTS[size]}`)
  }

  write(path.join(out, 'ct-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)

  return manifest
}

function main () {
  const args = process.argv.slice(2)
  const get = (flag) => {
    const i = args.indexOf(flag)

    return i >= 0 ? args[i + 1] : undefined
  }
  const manifest = generate({ size: get('--size'), out: get('--out') && path.resolve(get('--out')) })

  process.stdout.write(`${JSON.stringify({ size: manifest.size, components: manifest.components, files: manifest.files, loc: manifest.loc })}\n`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
