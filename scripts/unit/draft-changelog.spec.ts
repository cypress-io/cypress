import { describe, it, expect } from 'vitest'
import { claudeEnv, commitSection, earlierReverts, findBranch, findReverts, formatReleaseDate, insertSection, isUserFacing, mapLimit, nestedEntries, parseCliResult, parseCommit, parseDraft, recentSections, removeSection, toDocsLinks, unaccountedFor } from '../draft-changelog.mts'

const changelog = `---
title: 'Changelog: Cypress App'
---

# Changelog

## 16.5.0

_Released Dec 1, 2026_

**Features:**

- Cypress now finds a \`cypress.config.mts\` or \`cypress.config.cts\` configuration file without \`--config-file\`. Addresses [#24962](https://github.com/cypress-io/cypress/issues/24962).

## 16.4.0

_Released Nov 25, 2026_

## 15.21.2

_Released Nov 20, 2026_

## 15.21.1

_Released Nov 10, 2026_
`

describe('draft-changelog', () => {
  it('reads the type and pull request from a squash-merge subject', () => {
    expect(parseCommit('7010446', 'dependency: remove black-hole-stream from the binary (#35598)')).toMatchObject({ type: 'dependency', breaking: false, pr: 35598 })
    expect(parseCommit('b5e0a1c', 'breaking(puppeteer): upgrade puppeteer-core to v25 (#35499)')).toMatchObject({ type: 'breaking', breaking: false, pr: 35499 })
    expect(parseCommit('21671d2', 'chore: release @cypress/webpack-dev-server-v6.2.2')).toBeNull()
  })

  it('picks out user-facing types', () => {
    expect(isUserFacing(parseCommit('a', 'fix: keep functions serialized into the browser out of the start bundle (#35555)')!)).toBe(true)
    expect(isUserFacing(parseCommit('b', 'chore: remove mocked-env dependency (#35591)')!)).toBe(false)
    expect(isUserFacing({ sha: 'c', type: 'constructor', breaking: false, pr: 35592, subject: 'constructor: not a real type (#35592)' })).toBe(false)
  })

  // No subject in the history uses the `!` marker yet, so these follow the Conventional Commits format.
  it('treats a `!` breaking marker on any type as user-facing', () => {
    expect(parseCommit('a', 'feat(server)!: drop Node 18 support (#35000)')).toMatchObject({ type: 'feat', breaking: true, pr: 35000 })
    expect(isUserFacing(parseCommit('b', 'refactor!: rename the plugins event (#35001)')!)).toBe(true)
  })

  it('pairs a revert with the pull request it reverts in the same range', () => {
    expect(findReverts([
      'revert: "fix: truncate long strings in chai inspect (#33512)" (#33611)',
      'chore: Update v8 snapshot cache - linux (#33554)',
      'fix: truncate long strings in chai inspect (#33512)',
      'chore: Revert "dependency: update mime from 3.0.0 to 4.1.0 (#32936)" (#32975)',
      'Revert "chore: updating v8 snapshot cache" (#30391)',
    ])).toEqual([{ reverted: 33512, by: 33611 }])
  })

  it('lists reverts of an earlier release\'s user-facing change', () => {
    expect(earlierReverts([
      'Revert "fix: ensure root el mounting exists, remove userland html webpack plugin (#15870)" (#15949)',
      'revert: "fix: truncate long strings in chai inspect (#33512)" (#33611)',
      'fix: truncate long strings in chai inspect (#33512)',
      'chore: Revert "dependency: update mime from 3.0.0 to 4.1.0 (#32936)" (#32975)',
      'Revert "chore: updating v8 snapshot cache" (#30391)',
    ])).toEqual([
      { reverted: 15870, by: 15949, type: 'fix' },
      { reverted: 32936, by: 32975, type: 'dependency' },
    ])
  })

  it('formats the release date the way the docs changelog does', () => {
    expect(formatReleaseDate(new Date('2026-12-01T23:30:00Z'))).toBe('Dec 1, 2026')
  })

  it('adds a current-major release at the top', () => {
    const updated = insertSection(changelog, '16.5.1', 'Dec 3, 2026', '**Bugfixes:**\n\n- Fixed it.\n')

    expect(updated).toContain('# Changelog\n\n## 16.5.1\n\n_Released Dec 3, 2026_\n\n**Bugfixes:**\n\n- Fixed it.\n\n## 16.5.0\n')
  })

  it('adds a previous-major release among that major', () => {
    const updated = insertSection(changelog, '15.21.3', 'Dec 3, 2026', '**Bugfixes:**\n\n- Fixed it.')

    expect(updated).toContain('_Released Nov 25, 2026_\n\n## 15.21.3\n\n_Released Dec 3, 2026_\n\n**Bugfixes:**\n\n- Fixed it.\n\n## 15.21.2\n')
  })

  it('refuses to add a release twice', () => {
    expect(() => insertSection(changelog, '16.5.0', 'Dec 3, 2026', '- Fixed it.')).toThrow('already has a 16.5.0 section')
  })

  it('rewrites short links host-relative and reports links it could not check', async () => {
    const redirects: Record<string, string> = {
      visit: 'https://docs.cypress.io/api/commands/visit',
      configuration: 'https://docs.cypress.io/app/references/configuration',
    }
    const text = [
      '- [`cy.visit()`](https://on.cypress.io/visit) and [`cy.visit()` options](https://on.cypress.io/visit#Arguments) now wait.',
      '- [`numTestsKeptInMemory`](https://on.cypress.io/configuration#Global) and [`cy.screenshot()`](https://docs.cypress.io/api/commands/screenshot) changed in [`cy.task()`](/api/commands/task).',
      '- [`cy.prompt()`](https://on.cypress.io/prompt-command) is new.',
    ].join('\n')

    const { text: rewritten, unresolved, unchecked } = await toDocsLinks(text, async (slug) => redirects[slug] ?? null)

    expect(rewritten).toBe([
      '- [`cy.visit()`](/api/commands/visit) and [`cy.visit()` options](/api/commands/visit#Arguments) now wait.',
      '- [`numTestsKeptInMemory`](/app/references/configuration#Global) and [`cy.screenshot()`](/api/commands/screenshot) changed in [`cy.task()`](/api/commands/task).',
      '- [`cy.prompt()`](https://on.cypress.io/prompt-command) is new.',
    ].join('\n'))

    expect(unresolved).toEqual(['prompt-command'])
    expect(unchecked).toEqual(['https://docs.cypress.io/api/commands/screenshot', '/api/commands/task'])
  })

  it('keeps the section a short link redirects to unless the draft names its own', async () => {
    const target = 'https://docs.cypress.io/app/references/error-messages#Cypress-detected-policy-settings-on-your-computer-that-may-cause-issues'
    const text = '- See [policy settings](https://on.cypress.io/bad-browser-policy) and [error messages](https://on.cypress.io/bad-browser-policy#Run-is-not-accepting-any-new-groups).'

    const { text: rewritten } = await toDocsLinks(text, async () => target)

    expect(rewritten).toBe('- See [policy settings](/app/references/error-messages#Cypress-detected-policy-settings-on-your-computer-that-may-cause-issues) and [error messages](/app/references/error-messages#Run-is-not-accepting-any-new-groups).')
  })

  it('runs at most the given number of requests at once and keeps their order', async () => {
    let running = 0
    let most = 0

    const results = await mapLimit([35555, 35561, 35566, 35591, 35598], 2, async (number) => {
      running++
      most = Math.max(most, running)
      await new Promise((resolve) => setTimeout(resolve, 5))
      running--

      return `#${number}`
    })

    expect(results).toEqual(['#35555', '#35561', '#35566', '#35591', '#35598'])
    expect(most).toBe(2)
  })

  it('keeps the draft when a short link cannot be checked', async () => {
    const text = '- [`cy.visit()`](https://on.cypress.io/visit) and [`cy.task()`](https://on.cypress.io/task) changed.'
    const resolve = async (slug: string) => {
      if (slug === 'task') {
        throw new TypeError('fetch failed')
      }

      return 'https://docs.cypress.io/api/commands/visit'
    }

    const { text: rewritten, unresolved, failed } = await toDocsLinks(text, resolve)

    expect(rewritten).toBe('- [`cy.visit()`](/api/commands/visit) and [`cy.task()`](https://on.cypress.io/task) changed.')
    expect(unresolved).toEqual([])
    expect(failed).toEqual([{ slug: 'task', reason: 'fetch failed' }])
  })

  it('reads the reply and model from claude -p JSON output', () => {
    const result = (fields: Record<string, unknown>) => {
      return JSON.stringify({
        type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', num_turns: 1,
        result: '<changelog>\n**Bugfixes:**\n\n- Fixed it.\n</changelog>',
        modelUsage: { 'claude-opus-5-5': { outputTokens: 2048 } },
        ...fields,
      })
    }

    expect(parseCliResult(result({}))).toEqual({ reply: '<changelog>\n**Bugfixes:**\n\n- Fixed it.\n</changelog>', model: 'claude-opus-5-5' })
    expect(() => parseCliResult(result({ is_error: true, result: 'Not logged in · Please run /login', stop_reason: 'stop_sequence' }))).toThrow('claude -p failed: Not logged in')
    expect(() => parseCliResult(result({ stop_reason: 'max_tokens' }))).toThrow('The draft stopped with max_tokens')
  })

  it('splits the reply into its parts', () => {
    const draft = parseDraft('<changelog>\n**Bugfixes:**\n\n- Fixed it.\n</changelog>\n<omitted>\n- #35595: removes a dependency nothing in the binary loaded\n</omitted>\n<review_notes>\n</review_notes>')

    expect(draft).toEqual({ changelog: '**Bugfixes:**\n\n- Fixed it.', omitted: '- #35595: removes a dependency nothing in the binary loaded', notes: '' })
    expect(() => parseDraft('I could not draft this release.')).toThrow('has no <changelog> section')
  })

  it('lists pull requests the draft neither links nor omits', () => {
    const draft = {
      changelog: '- Fixed a regression. Fixes [#35549](https://github.com/cypress-io/cypress/issues/35549).\n- Fixed it. Fixed in [#35561](https://github.com/cypress-io/cypress/pull/35561).\n- See [cypress-documentation#6120](https://github.com/cypress-io/cypress-documentation/issues/6120).',
      omitted: '- #35598: test-only',
    }

    expect(unaccountedFor(draft, [
      { number: 35555, issues: ['35549'] },
      { number: 35561, issues: [] },
      { number: 35598, issues: [] },
      { number: 35566, issues: [] },
      { number: 3556, issues: [] },
      { number: 35570, issues: ['6120'] },
    ])).toEqual([35566, 3556, 35570])
  })

  it('takes the newest sections as style examples', () => {
    expect(recentSections(changelog, 2)).toMatch(/^## 16\.5\.0[\s\S]*_Released Nov 25, 2026_$/)
  })

  it('reads the release branch only when it exists', async () => {
    const docs = async (url: string) => {
      if (url === 'git/ref/heads/release/16.6.0') {
        return { object: { sha: 'c41e07b2a9d3f58e6b1c0a7d4e92f3b8a5c6d1e0' } }
      }

      throw new Error(`GET ${url} returned 404: {"message":"Not Found"}`)
    }

    await expect(findBranch(docs, 'release/16.6.0')).resolves.toBe('c41e07b2a9d3f58e6b1c0a7d4e92f3b8a5c6d1e0')
    await expect(findBranch(docs, 'release/16.6.1')).resolves.toBeNull()
    await expect(findBranch(async () => {
      throw new Error('GET git/ref/heads/release/16.6.0 returned 401: {"message":"Bad credentials"}')
    }, 'release/16.6.0')).rejects.toThrow('401')
  })

  const recordCalls = () => {
    const calls: string[] = []
    const docs = async (url: string, init: RequestInit = {}) => {
      calls.push(`${init.method ?? 'GET'} ${url}${init.body ? ` ${init.body}` : ''}`)

      if (url.startsWith('git/commits/')) {
        return { tree: { sha: '7d2f9e4a1b6c3058e9d7a2f4b1c6e3d8a5f0b29c' } }
      }

      return { sha: url === 'git/commits' ? '9b3e5d1f7a2c4e6b8d0f1a3c5e7b9d2f4a6c8e01' : 'e5a1c9d3b7f2e6a0c4d8b2f6e1a5c9d3b7f2e6a0' }
    }

    return { calls, docs }
  }

  it('adds the section on top of an existing release branch without dropping its commits', async () => {
    const { calls, docs } = recordCalls()

    await commitSection(docs, { branch: 'release/16.6.0', parent: 'c41e07b2a9d3f58e6b1c0a7d4e92f3b8a5c6d1e0', branchExists: true, content: '# Changelog\n', message: 'docs: add the 16.6.0 changelog section' })

    expect(calls[0]).toBe('GET git/commits/c41e07b2a9d3f58e6b1c0a7d4e92f3b8a5c6d1e0')
    expect(calls[3]).toContain('"parents":["c41e07b2a9d3f58e6b1c0a7d4e92f3b8a5c6d1e0"]')
    expect(calls[4]).toBe('PATCH git/refs/heads/release/16.6.0 {"sha":"9b3e5d1f7a2c4e6b8d0f1a3c5e7b9d2f4a6c8e01","force":false}')
  })

  it('creates the release branch when there is none', async () => {
    const { calls, docs } = recordCalls()

    await commitSection(docs, { branch: 'release/16.6.0', parent: '2a8c4e6f0b1d3f5a7c9e1b3d5f7a9c0e2b4d6f81', branchExists: false, content: '# Changelog\n', message: 'docs: add the 16.6.0 changelog section' })

    expect(calls[4]).toBe('POST git/refs {"ref":"refs/heads/release/16.6.0","sha":"9b3e5d1f7a2c4e6b8d0f1a3c5e7b9d2f4a6c8e01"}')
  })

  it('runs claude on its login even when an API key is in the environment', () => {
    expect(claudeEnv({ HOME: '/Users/jane.doe', ANTHROPIC_API_KEY: 'sk-ant-api03-Xq7mR2vL9kP4wN8tY3bC6hJ1', ANTHROPIC_AUTH_TOKEN: 'sk-ant-oat01-Hd5sF8gK2nM7qT4vW9zB3cL6' }))
    .toEqual({ HOME: '/Users/jane.doe' })
  })
})

describe('removeSection', () => {
  const mdx = '# Changelog\n\n## 16.6.0\n\n_Released 12/15/2026_\n\n**Bugfixes:**\n\n- Fixed a hang.\n\n## 16.5.1\n\n_Released 12/8/2026_\n'

  it('removes the version\'s section up to the next one', () => {
    expect(removeSection(mdx, '16.6.0')).toBe('# Changelog\n\n## 16.5.1\n\n_Released 12/8/2026_\n')
  })

  it('removes the last section to the end of the file', () => {
    expect(removeSection(mdx, '16.5.1')).toBe('# Changelog\n\n## 16.6.0\n\n_Released 12/15/2026_\n\n**Bugfixes:**\n\n- Fixed a hang.\n\n')
  })

  it('leaves the file alone without that section', () => {
    expect(removeSection(mdx, '16.7.0')).toBe(mdx)
  })
})

describe('nestedEntries', () => {
  it('lists the lines nested under an entry', () => {
    const changelog = '**Dependency Updates:**\n\n- Upgraded `tough-cookie` from `4.1.3` to `5.1.2`.\n  - Domains added to the list since 2020, such as `vercel.app`: cookies can no longer be scoped to them.\n\n  Addressed in [#35642](https://github.com/cypress-io/cypress/pull/35642).\n- Upgraded `axios` from `1.20.0` to `1.22.0`.'

    expect(nestedEntries(changelog)).toEqual([
      '- Domains added to the list since 2020, such as `vercel.app`: cookies can no longer be scoped to them.',
      'Addressed in [#35642](https://github.com/cypress-io/cypress/pull/35642).',
    ])
  })

  it('finds nothing in flat entries', () => {
    expect(nestedEntries('**Bugfixes:**\n\n- Fixed a hang. Fixes [#35500](https://github.com/cypress-io/cypress/issues/35500).')).toEqual([])
  })
})
