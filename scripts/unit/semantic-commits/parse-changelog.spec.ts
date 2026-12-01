import { describe, it, expect } from 'vitest'

const { parseChangelog } = require('../../semantic-commits/parse-changelog')

const changelog = (...lines: string[]) => ['<!-- comment -->', ...lines].join('\n')

describe('semantic-pull-request/parse-changelog', () => {
  it('collects the entries of each section', async () => {
    const sections = await parseChangelog({
      changelogContent: changelog(
        '## 16.0.1',
        '',
        '**Performance:**',
        '',
        '- made it faster',
        '',
        '**Bugfixes:**',
        '',
        '- fixed a thing',
      ),
    })

    expect(sections['version']).toBe('## 16.0.1')
    expect(sections['**Performance:**']).toContain('- made it faster')
    expect(sections['**Bugfixes:**']).toContain('- fixed a thing')
  })

  it('stops parsing at the previous release', async () => {
    const sections = await parseChangelog({
      changelogContent: changelog(
        '## 16.0.1',
        '',
        '**Misc:**',
        '',
        '- current release',
        '',
        '## 16.0.0',
        '',
        '**Misc:**',
        '',
        '- previous release',
      ),
    })

    expect(sections['**Misc:**']).toContain('- current release')
    expect(sections['**Misc:**']).not.toContain('- previous release')
  })

  it('throws when the version heading is not on the second line', async () => {
    await expect(parseChangelog({
      changelogContent: '## 16.0.1\n\n**Misc:**\n\n- a',
    })).rejects.toThrow('Expected line number 2 to include "## x.x.x"')
  })

  it('throws when a section header is not a known change section', async () => {
    await expect(parseChangelog({
      changelogContent: changelog('## 16.0.1', '', '**Summary:**', '', '- a'),
    })).rejects.toThrow('Expected line number 4 to be a valid section header')
  })

  it('throws when a section header repeats immediately after its own block', async () => {
    await expect(parseChangelog({
      changelogContent: changelog(
        '## 16.0.1',
        '',
        '**Misc:**',
        '',
        '- first',
        '',
        '**Misc:**',
        '',
        '- second',
      ),
    })).rejects.toThrow('Duplicate section header of "**Misc:**" on line number 8')
  })

  it('throws when a section header repeats after an intervening section', async () => {
    await expect(parseChangelog({
      changelogContent: changelog(
        '## 16.0.1',
        '',
        '**Misc:**',
        '',
        '- first',
        '',
        '**Bugfixes:**',
        '',
        '- a fix',
        '',
        '**Misc:**',
        '',
        '- second',
      ),
    })).rejects.toThrow('Duplicate section header of "**Misc:**" on line number 12')
  })
})
