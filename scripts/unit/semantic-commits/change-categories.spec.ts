import { describe, it, expect } from 'vitest'

const { parserOpts, writerOpts } = require('../../semantic-commits/change-categories')

describe('semantic-commits/change-categories', () => {
  describe('parserOpts.notesPattern', () => {
    const notesRegex = parserOpts.notesPattern(parserOpts.noteKeywords.join('|'))

    it('matches an uppercase BREAKING CHANGE footer', () => {
      expect('BREAKING CHANGE: the minimum supported Node version is 22').toMatch(notesRegex)
    })

    it('does not match a wrapped sentence that starts with "breaking change"', () => {
      expect('breaking change is the ESLint 10 minimum; its `recommended` config is').not.toMatch(notesRegex)
    })
  })

  describe('writerOpts.transform', () => {
    const context = { host: 'https://github.com', owner: 'cypress-io', repository: 'cypress' }

    const commit = (type: string, subject: string, notes: { title: string, text: string }[] = []) => {
      return {
        type,
        scope: null,
        subject,
        notes,
        references: [],
        hash: '3f13bbecbbff3d8df1fc1e77c27e2028f9118e6c',
      }
    }

    it('keeps a dependency commit under its own section', async () => {
      const result = await writerOpts.transform(commit('dependency', 'update axios to 1.22.0 (#35714)'), context)

      expect(result).toMatchObject({
        type: 'Dependency Updates',
        shortHash: '3f13bbe',
        subject: 'update axios to 1.22.0 ([#35714](https://github.com/cypress-io/cypress/issues/35714))',
      })
    })

    it('keeps the angular title for a fix commit', async () => {
      const result = await writerOpts.transform(commit('fix', 'handle a missing tsconfig'), context)

      expect(result).toMatchObject({ type: 'Bug Fixes' })
    })

    it('drops a chore commit without notes', async () => {
      const result = await writerOpts.transform(commit('chore', 'upgrade to ESLint 10 (#35373)'), context)

      expect(result).toBeUndefined()
    })

    it('keeps a chore commit that carries a breaking change note', async () => {
      const result = await writerOpts.transform(commit('chore', 'drop support for React 17', [
        { title: 'BREAKING CHANGE', text: 'React 18 is now the minimum supported version.' },
      ]), context)

      expect(result).toMatchObject({
        type: 'chore',
        notes: [{ title: 'BREAKING CHANGES', text: 'React 18 is now the minimum supported version.' }],
      })
    })
  })
})
