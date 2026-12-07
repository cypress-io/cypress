import { describe, it, expect } from 'vitest'
import { findReverts, fitDiffs, formatReleaseDate, insertSection, isUserFacing, parseCommit, parseDraft, recentSections, toDocsLinks, unaccountedFor } from '../draft-changelog.mts'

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

  it('splits the reply into its parts', () => {
    const draft = parseDraft('<changelog>\n**Bugfixes:**\n\n- Fixed it.\n</changelog>\n<omitted>\n- #35595: removes a dependency nothing in the binary loaded\n</omitted>\n<review_notes>\n</review_notes>')

    expect(draft).toEqual({ changelog: '**Bugfixes:**\n\n- Fixed it.', omitted: '- #35595: removes a dependency nothing in the binary loaded', notes: '' })
    expect(() => parseDraft('I could not draft this release.')).toThrow('has no <changelog> section')
  })

  it('lists pull requests the draft neither links nor omits', () => {
    const draft = {
      changelog: '- Fixed a regression. Fixes [#35549](https://github.com/cypress-io/cypress/issues/35549).\n- Fixed it. Fixed in [#35561](https://github.com/cypress-io/cypress/pull/35561).',
      omitted: '- #35598: test-only',
    }

    expect(unaccountedFor(draft, [
      { number: 35555, issues: ['35549'] },
      { number: 35561, issues: [] },
      { number: 35598, issues: [] },
      { number: 35566, issues: [] },
      { number: 3556, issues: [] },
    ])).toEqual([35566, 3556])
  })

  it('caps each diff and splits what the small ones leave among the large ones', () => {
    expect(fitDiffs(['a'.repeat(10), 'b'.repeat(100), 'c'.repeat(100)], 70, 50)).toEqual([
      { diff: 'a'.repeat(10), truncated: false },
      { diff: 'b'.repeat(30), truncated: true },
      { diff: 'c'.repeat(30), truncated: true },
    ])

    expect(fitDiffs(['a'.repeat(10), 'b'.repeat(100)], 1000, 50)).toEqual([
      { diff: 'a'.repeat(10), truncated: false },
      { diff: 'b'.repeat(50), truncated: true },
    ])
  })

  it('takes the newest sections as style examples', () => {
    expect(recentSections(changelog, 2)).toMatch(/^## 16\.5\.0[\s\S]*_Released Nov 25, 2026_$/)
  })
})
