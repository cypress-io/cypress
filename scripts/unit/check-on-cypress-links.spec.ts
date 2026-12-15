import { describe, it, expect } from 'vitest'
import { findSlugs, isShipped } from '../check-on-cypress-links.mts'

describe('check-on-cypress-links', () => {
  it('skips files that are not shipped', () => {
    expect(isShipped('packages/errors/src/errors.ts')).toBe(true)
    expect(isShipped('cli/types/cypress.d.ts')).toBe(true)

    expect(isShipped('packages/server/test/unit/gui/links.spec.ts')).toBe(false)
    expect(isShipped('packages/app/src/studio/StudioErrorPanel.vue.cy.tsx')).toBe(false)
    expect(isShipped('packages/driver/cypress/e2e/cypress/error_utils.cy.ts')).toBe(false)
    expect(isShipped('packages/errors/test/__snapshots__/CLOUD_AUTO_CANCEL_MISMATCH.ansi')).toBe(false)
    expect(isShipped('system-tests/__snapshots__/plugins_spec.js')).toBe(false)
    expect(isShipped('cli/CHANGELOG.md')).toBe(false)
    expect(isShipped('scripts/draft-changelog.mts')).toBe(false)
  })

  // No .mdx file is checked in yet, so this path only follows the naming pattern.
  it('skips MDX like Markdown', () => {
    expect(isShipped('npm/react/docs/mount.mdx')).toBe(false)
  })

  it('records each slug once, with the first file that uses it', () => {
    const slugs = findSlugs({
      'packages/errors/src/errors.ts': 'Learn more at https://on.cypress.io/writing-a-plugin#config and https://on.cypress.io/auto-cancellation-mismatch',
      'cli/types/cypress.d.ts': '[here](https://on.cypress.io/web-security) and https://on.cypress.io/writing-a-plugin',
    })

    expect([...slugs]).toEqual([
      ['writing-a-plugin', 'packages/errors/src/errors.ts'],
      ['auto-cancellation-mismatch', 'packages/errors/src/errors.ts'],
      ['web-security', 'cli/types/cypress.d.ts'],
    ])
  })
})
