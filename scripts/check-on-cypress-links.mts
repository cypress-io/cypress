import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const LINK = /https?:\/\/on\.cypress\.io\/([\w-]+)/g

// Tests point at made-up slugs on purpose, and Markdown keeps links for old releases.
const NOT_SHIPPED = [
  /^(system-tests|\.github|guides|scripts)\//,
  /(^|\/)(test|tests|__snapshots__|__fixtures__|fixtures)\//,
  /^(packages|npm)\/[^/]+\/cypress\//,
  /\.(cy|spec)\.[a-z]+$/,
  /_spec\.[a-z]+$/,
  /\.mdx?$/,
]

export const isShipped = (file: string) => !NOT_SHIPPED.some((pattern) => pattern.test(file))

export const findSlugs = (files: Record<string, string>) => {
  const firstUse = new Map<string, string>()

  for (const [file, text] of Object.entries(files)) {
    for (const [, slug] of text.matchAll(LINK)) {
      if (!firstUse.has(slug)) {
        firstUse.set(slug, file)
      }
    }
  }

  return firstUse
}

const status = async (slug: string) => {
  try {
    return (await fetch(`https://on.cypress.io/${slug}`, { signal: AbortSignal.timeout(15_000) })).status
  } catch (err) {
    return String(err)
  }
}

const main = async () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
  const tracked = execFileSync('git', ['grep', '-l', 'on.cypress.io/'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean)
  const files = Object.fromEntries(tracked.filter(isShipped).map((file) => [file, readFileSync(path.join(root, file), 'utf8')]))
  const slugs = [...findSlugs(files)]
  const broken: string[] = []

  // Bounded so a few hundred slugs don't open a few hundred sockets at once.
  for (let i = 0; i < slugs.length; i += 16) {
    await Promise.all(slugs.slice(i, i + 16).map(async ([slug, file]) => {
      const result = await status(slug)

      if (result !== 200) {
        broken.push(`https://on.cypress.io/${slug} (${result}), used in ${file}`)
      }
    }))
  }

  if (broken.length) {
    process.stdout.write(`${broken.length} of ${slugs.length} on.cypress.io links don't resolve to a docs page:\n${broken.sort().join('\n')}\n`)
    process.exitCode = 1

    return
  }

  process.stdout.write(`All ${slugs.length} on.cypress.io links resolve.\n`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main()
}
