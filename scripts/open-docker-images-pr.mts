import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const REPO = 'cypress-io/cypress-docker-images'
const BASE = 'master'

type Update = { key: string, from: string, to: string }
type Latest = { key: string, version: string | null, note?: string }

export const envFileFor = (branch: string) => {
  if (branch === 'develop') {
    return 'factory/.env'
  }

  const major = branch.match(/^v(\d+)$/)?.[1]

  if (!major) {
    throw new Error(`Releases come from develop or vN, not ${branch}`)
  }

  return `factory/maintenance/${major}.env`
}

// Finds a `KEY='value'` or `KEY="value"` line.
const findQuoted = (text: string, key: string) => {
  const lines = text.split('\n')
  const index = lines.findIndex((entry) => entry.startsWith(`${key}=`))
  const raw = index === -1 ? '' : lines[index].slice(key.length + 1)
  const quote = raw[0]
  const value = raw.slice(1, -1)

  if ((quote !== `'` && quote !== '"') || raw.length < 2 || !raw.endsWith(quote) || value.includes(`'`) || value.includes('"')) {
    return undefined
  }

  return { lines, index, quote, value }
}

export const getEnvValue = (text: string, key: string) => findQuoted(text, key)?.value

export const setEnvValue = (text: string, key: string, value: string) => {
  const found = findQuoted(text, key)

  if (!found) {
    throw new Error(`${key} is not set in the env file`)
  }

  found.lines[found.index] = `${key}=${found.quote}${value}${found.quote}`

  return found.lines.join('\n')
}

const parts = (version: string) => version.split(/[.-]/).map(Number)

export const isNewer = (candidate: string, current: string) => {
  const a = parts(candidate)
  const b = parts(current)

  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) {
      return (a[i] ?? 0) > (b[i] ?? 0)
    }
  }

  return false
}

export const latestEdgeFromPackages = (packages: string) => {
  const versions = packages.split('\n\n')
  .filter((entry) => /^Package: microsoft-edge-stable$/m.test(entry))
  .map((entry) => entry.match(/^Version: (.+)$/m)?.[1])
  .filter((version): version is string => !!version)

  return versions.reduce<string | null>((latest, version) => (!latest || isNewer(version, latest) ? version : latest), null)
}

// Never moves a pin backwards, so a feed that lags the pin leaves it alone.
export const planUpdates = (text: string, cypressVersion: string, latest: Latest[]) => {
  const updates: Update[] = []
  const unchanged: { key: string, pinned: string, note?: string }[] = []
  const pinnedCypress = getEnvValue(text, 'CYPRESS_VERSION')

  if (pinnedCypress === undefined) {
    throw new Error('CYPRESS_VERSION is not set in the env file')
  }

  if (pinnedCypress !== cypressVersion) {
    updates.push({ key: 'CYPRESS_VERSION', from: pinnedCypress, to: cypressVersion })
  }

  for (const { key, version, note } of latest) {
    const pinned = getEnvValue(text, key)

    if (pinned === undefined) {
      throw new Error(`${key} is not set in the env file`)
    }

    if (version && isNewer(version, pinned)) {
      updates.push({ key, from: pinned, to: version })
    } else {
      unchanged.push({ key, pinned, note })
    }
  }

  return { updates, unchanged }
}

export const prBody = (file: string, version: string, updates: Update[], unchanged: { key: string, pinned: string, note?: string }[]) => {
  const rows = (items: string[][]) => items.map((cells) => `| ${cells.join(' | ')} |`).join('\n')
  const sections = [
    `Prepares the \`cypress/included\` image for the Cypress ${version} release.`,
    `| Variable | Before | After |\n| --- | --- | --- |\n${rows(updates.map((u) => [`\`${u.key}\``, u.from, u.to]))}`,
  ]

  if (file === 'factory/.env') {
    if (unchanged.length) {
      sections.push(`Already on the latest stable version, checked when this PR was opened:\n\n| Variable | Pinned | Note |\n| --- | --- | --- |\n${rows(unchanged.map((u) => [`\`${u.key}\``, u.pinned, u.note ?? '']))}`)
    }

    sections.push('`FACTORY_VERSION` is not bumped and there is no changelog entry, since this touches none of `BASE_IMAGE`, `FACTORY_DEFAULT_NODE_VERSION`, `YARN_VERSION`, `factory.Dockerfile`, or `installScripts`.')
  } else {
    sections.push(`Only \`CYPRESS_VERSION\` changes: \`${file}\` pins the browsers this major was released with.`)
  }

  sections.push(`Opened by the Cypress release workflow after \`cypress@${version}\` was published to npm.`)

  return sections.join('\n\n')
}

// An earlier run that failed after creating the branch, or whose PR was closed,
// leaves the branch behind, so a rerun moves it instead of failing.
export const pointBranchAt = async (github: (path: string, init?: RequestInit) => Promise<any>, branch: string, sha: string) => {
  try {
    await github('git/refs', { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${branch}`, sha }) })
  } catch (err) {
    if (!String(err).includes('Reference already exists')) {
      throw err
    }

    await github(`git/refs/heads/${branch}`, { method: 'PATCH', body: JSON.stringify({ sha, force: true }) })
  }
}

const ok = async (url: string) => (await fetch(url, { method: 'HEAD' })).ok

const json = async (url: string, init?: RequestInit) => {
  const res = await fetch(url, init)

  if (!res.ok) {
    throw new Error(`${init?.method ?? 'GET'} ${url} returned ${res.status}: ${await res.text()}`)
  }

  return res.json()
}

// Each lookup checks the same download URLs factory/installScripts use, for
// amd64 and, where the image supports it, arm64.
const lookups: Record<string, () => Promise<Latest>> = {
  CHROME_VERSION: async () => {
    const { versions } = await json('https://versionhistory.googleapis.com/v1/chrome/platforms/linux/channels/stable/versions?pageSize=1')
    const version = `${versions[0].version}-1`
    const pool = 'https://dl.google.com/linux/chrome/deb/pool/main/g/google-chrome-stable'
    const downloadable = await ok(`${pool}/google-chrome-stable_${version}_amd64.deb`) && await ok(`${pool}/google-chrome-stable_${version}_arm64.deb`)

    return downloadable ? { key: 'CHROME_VERSION', version } : { key: 'CHROME_VERSION', version: null, note: `${version} has no .deb yet` }
  },
  CHROME_FOR_TESTING_VERSION: async () => {
    const { channels } = await json('https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions.json')

    return { key: 'CHROME_FOR_TESTING_VERSION', version: channels.Stable.version }
  },
  FIREFOX_VERSION: async () => {
    const { LATEST_FIREFOX_VERSION: version } = await json('https://product-details.mozilla.org/1.0/firefox_versions.json')
    const releases = `https://download-installer.cdn.mozilla.net/pub/firefox/releases/${version}`
    const downloadable = await ok(`${releases}/linux-x86_64/en-US/firefox-${version}.tar.xz`) && await ok(`${releases}/linux-aarch64/en-US/firefox-${version}.tar.xz`)

    return downloadable ? { key: 'FIREFOX_VERSION', version } : { key: 'FIREFOX_VERSION', version: null, note: `${version} has no Linux build yet` }
  },
  EDGE_VERSION: async () => {
    const res = await fetch('https://packages.microsoft.com/repos/edge/dists/stable/main/binary-amd64/Packages')

    if (!res.ok) {
      throw new Error(`GET ${res.url} returned ${res.status}`)
    }

    const version = latestEdgeFromPackages(await res.text())

    return version ? { key: 'EDGE_VERSION', version } : { key: 'EDGE_VERSION', version: null, note: 'the stable index lists no microsoft-edge-stable package' }
  },
  GECKODRIVER_VERSION: async () => {
    const token = process.env.RELEASE_GITHUB_TOKEN
    // Shared CI IPs often exhaust GitHub's unauthenticated rate limit.
    const { tag_name: tag } = await json('https://api.github.com/repos/mozilla/geckodriver/releases/latest', token ? { headers: { Authorization: `Bearer ${token}` } } : undefined)

    return { key: 'GECKODRIVER_VERSION', version: tag.replace(/^v/, '') }
  },
}

const main = async () => {
  const { values: { version, branch, 'dry-run': dryRun } } = parseArgs({
    options: { 'version': { type: 'string' }, 'branch': { type: 'string' }, 'dry-run': { type: 'boolean', default: false } },
  })
  const token = process.env.RELEASE_GITHUB_TOKEN

  if (!version || !branch || (!token && !dryRun)) {
    throw new Error('Usage: RELEASE_GITHUB_TOKEN=… node scripts/open-docker-images-pr.mts --version X.Y.Z --branch develop|vN [--dry-run]')
  }

  const github = (path: string, init: RequestInit = {}) => {
    return json(`https://api.github.com/repos/${REPO}/${path}`, {
      ...init,
      headers: { Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    })
  }

  const file = envFileFor(branch)
  const head = `cypress-${version}-release-prep`
  const open = await github(`pulls?state=open&head=cypress-io:${head}`)

  if (open.length && !dryRun) {
    process.stdout.write(`${open[0].html_url} is already open\n`)

    return
  }

  const current = await github(`contents/${file}?ref=${BASE}`)
  const text = Buffer.from(current.content, 'base64').toString('utf8')
  const latest = file === 'factory/.env' ? await Promise.all(Object.values(lookups).map((lookup) => lookup())) : []
  const { updates, unchanged } = planUpdates(text, version, latest)

  if (!updates.length) {
    process.stdout.write(`${file} on ${BASE} already pins Cypress ${version} and the latest browsers\n`)

    return
  }

  const updated = updates.reduce((acc, { key, to }) => setEnvValue(acc, key, to), text)
  const body = prBody(file, version, updates, unchanged)

  if (dryRun) {
    process.stdout.write(`Would open a PR from ${head} changing ${file}:\n\n${body}\n`)

    return
  }

  const baseSha = (await github(`git/ref/heads/${BASE}`)).object.sha
  const title = file === 'factory/.env' ? `chore(factory): prepare Cypress ${version} release` : `chore(factory): update ${file.replace('factory/', '')} Cypress version`

  await pointBranchAt(github, head, baseSha)
  await github(`contents/${file}`, {
    method: 'PUT',
    body: JSON.stringify({ message: title, content: Buffer.from(updated).toString('base64'), sha: current.sha, branch: head }),
  })

  const pr = await github('pulls', {
    method: 'POST',
    body: JSON.stringify({ title, head, base: BASE, body }),
  })

  process.stdout.write(`Opened ${pr.html_url}\n`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main()
}
