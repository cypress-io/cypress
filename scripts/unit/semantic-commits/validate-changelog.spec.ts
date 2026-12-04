import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { MockInstance } from 'vitest'

const fs = require('fs')

const { validateChangelog, _validateEntry, _getResolvedMessage } = require('../../semantic-commits/validate-changelog')

describe('semantic-pull-request/validate-changelog', () => {
  describe('_getResolvedMessage', () => {
    it('returned pr link', () => {
      const { message, links } = _getResolvedMessage('feat', 52, [])

      expect(message).toBe('Addressed in')
      expect(links).toHaveLength(1)
      expect(links[0]).toBe('[#52](https://github.com/cypress-io/cypress/pull/52)')
    })

    it('returns linked issue', () => {
      const { message, links } = _getResolvedMessage('feat', 52, [39])

      expect(message).toBe('Addresses')
      expect(links).toHaveLength(1)
      expect(links[0]).toBe('[#39](https://github.com/cypress-io/cypress/issues/39)')
    })

    it('returns all linked issues', () => {
      const { message, links } = _getResolvedMessage('feat', 52, [39, 20])

      expect(message).toBe('Addresses')
      expect(links).toHaveLength(2)
      expect(links[0]).toBe('[#20](https://github.com/cypress-io/cypress/issues/20)')
      expect(links[1]).toBe('[#39](https://github.com/cypress-io/cypress/issues/39)')

      const resolveData = _getResolvedMessage('feat', 52, [39, 20, 30])

      expect(resolveData.message).toBe('Addresses')
      expect(resolveData.links).toHaveLength(3)
      expect(resolveData.links[0]).toBe('[#20](https://github.com/cypress-io/cypress/issues/20)')
      expect(resolveData.links[1]).toBe('[#30](https://github.com/cypress-io/cypress/issues/30)')
      expect(resolveData.links[2]).toBe('[#39](https://github.com/cypress-io/cypress/issues/39)')
    })
  })

  describe('_validateEntry', () => {
    it('verifies changelog entry has been included', () => {
      const errMessage = _validateEntry(
        { '**Performance:**': ['- Fixed in [#77](https://github.com/cypress-io/cypress/pull/77).'] },
        {
          commitMessage: 'perf: fix an issue (#77)',
          semanticType: 'perf',
          prNumber: 77,
          associatedIssues: [],
        },
      )

      expect(errMessage).toBeUndefined()
    })

    it('returns an error when entry does not correct change section', () => {
      const errMessage = _validateEntry(
        { '**Bugfixes:**': ['- Fixed in [#75](https://github.com/cypress-io/cypress/issues/75).'] },
        {
          commitMessage: 'perf: do something faster (#77)',
          semanticType: 'perf',
          prNumber: 77,
          associatedIssues: ['75'],
        },
      )

      expect(errMessage).toContain('The changelog does not include the **Performance:** section.')
    })

    it('returns an error when entry does not include associated issue links', () => {
      const errMessage = _validateEntry(
        { '**Performance:**': ['does another thing not related'] },
        {
          commitMessage: 'perf: do something faster (#77)',
          semanticType: 'perf',
          prNumber: 77,
          associatedIssues: ['75'],
        },
      )

      expect(errMessage).toContain('The changelog entry does not include the linked issues that this pull request resolves.')
    })

    it('returns an error when entry does not include pull request link', () => {
      const errMessage = _validateEntry(
        { '**Performance:**': ['does another thing not related'] },
        {
          commitMessage: 'perf: do something faster (#77)',
          semanticType: 'perf',
          prNumber: 77,
        },
      )

      expect(errMessage).toContain('The changelog entry does not include the pull request link.')
    })

    it('returns multiple error when entry does not correct section or include pull request link', () => {
      const errMessage = _validateEntry(
        { '**Features:**': ['does another cool'] },
        {
          commitMessage: 'perf: do something faster (#77)',
          semanticType: 'perf',
          prNumber: 77,
        },
      )

      expect(errMessage).toContain('The changelog does not include the **Performance:** section.')
    })
  })

  describe('validateChangelog', () => {
    let circleBranch
    let logSpy: MockInstance
    let readFileSyncStub: MockInstance

    beforeEach(function () {
      logSpy = vi.spyOn(console, 'log')
      readFileSyncStub = vi.spyOn(fs, 'readFileSync').mockImplementation(() => undefined)

      circleBranch = process.env.CIRCLE_BRANCH
      // delete this in case it's set in actual Circle env vars
      delete process.env.SKIP_RELEASE_CHANGELOG_VALIDATION_FOR_BRANCHES
    })

    afterEach(function () {
      vi.restoreAllMocks()

      process.env.CIRCLE_BRANCH = circleBranch
      // clean up after the test that sets and tests it
      delete process.env.SKIP_RELEASE_CHANGELOG_VALIDATION_FOR_BRANCHES
    })

    it('verifies changelog entry has been included', async () => {
      const changedFiles = [
        'packages/driver/lib/index.js',
        'cli/CHANGELOG.md',
      ]

      readFileSyncStub.mockReturnValue(`
## 120.2.0

**Performance:**

- Fixed in [#77](https://github.com/cypress-io/cypress/pull/77).`)

      await validateChangelog({
        changedFiles,
        commits: [{
          prNumber: 77,
          semanticType: 'perf',
        }],
      })

      expect(console.log).toHaveBeenCalledWith('It appears at a high-level your changelog entry is correct! The remaining validation is left to the pull request reviewers.')
    })

    it('verifies changelog entry has been included when the changelog is passed in', async () => {
      const changedFiles = [
        'packages/driver/lib/index.js',
        'cli/CHANGELOG.md',
      ]

      const changelogContent = `
## 120.2.0

**Performance:**

- Fixed in [#77](https://github.com/cypress-io/cypress/pull/77).`

      await validateChangelog({
        changelogContent,
        changedFiles,
        commits: [{
          prNumber: 77,
          semanticType: 'perf',
        }],
      })

      expect(console.log).toHaveBeenCalledWith('It appears at a high-level your changelog entry is correct! The remaining validation is left to the pull request reviewers.')
    })

    it('verifies changelog with shared entry', async () => {
      const changedFiles = [
        'packages/driver/lib/index.js',
        'cli/CHANGELOG.md',
      ]

      readFileSyncStub.mockReturnValue(`
## 120.2.0

**Misc:**

- Addresses [#77](https://github.com/cypress-io/cypress/issues/77) and [#88](https://github.com/cypress-io/cypress/issues/88).`)

      await validateChangelog({
        changedFiles,
        commits: [{
          prNumber: 74,
          semanticType: 'misc',
          associatedIssues: ['77'],
        }, {
          prNumber: 75,
          semanticType: 'misc',
          associatedIssues: ['88'],
        }],
      })

      expect(console.log).toHaveBeenCalledWith('It appears at a high-level your changelog entry is correct! The remaining validation is left to the pull request reviewers.')
    })

    describe('ignores validation', () => {
      it('when commit has cli or binary file changes that are not user facing', async () => {
        const changedFiles = [
          'packages/types/src/index.tsx',
        ]

        await validateChangelog({
          changedFiles,
          commits: [{
            prNumber: 77,
            semanticType: 'chore',
            associatedIssues: ['75'],
          }],
        })

        expect(console.log).toHaveBeenCalledWith('Does not contain any user-facing changes that impact the next Cypress release.')
      })

      it('when commit does not include cli or binary file changes', async () => {
        const changedFiles = [
          'npm/grep/lib/index.js',
        ]

        await validateChangelog({
          changedFiles,
          commits: [{
            prNumber: 77,
            semanticType: 'feat',
            associatedIssues: ['75'],
          }],
        })

        expect(console.log).toHaveBeenCalledWith('Does not contain changes that impact the next Cypress release.')
      })

      it('when changed files only mention cli or packages after the start of the path', async () => {
        await validateChangelog({
          changedFiles: [
            'npm/cli-helpers/index.js',
            'scripts/packages.js',
          ],
          commits: [{
            prNumber: 77,
            semanticType: 'feat',
            associatedIssues: ['75'],
          }],
        })

        expect(console.log).toHaveBeenCalledWith('Does not contain changes that impact the next Cypress release.')
      })

      it('when a user-facing commit was reverted within the same release (conventional revert: style)', async () => {
        const changedFiles = [
          'packages/driver/lib/index.js',
          'cli/CHANGELOG.md',
        ]

        readFileSyncStub.mockReturnValue(`
## 120.2.0

**Performance:**

- Fixed in [#77](https://github.com/cypress-io/cypress/pull/77).`)

        await validateChangelog({
          changedFiles,
          commits: [
            {
              commitMessage: 'perf: do something faster (#77)',
              prNumber: 77,
              semanticType: 'perf',
            },
            {
              commitMessage: 'fix: a bug (#88)',
              prNumber: 88,
              semanticType: 'fix',
            },
            {
              // conventional-commits lowercase revert style
              commitMessage: 'revert: "fix: a bug (#88)" (#99)',
              prNumber: 99,
              semanticType: 'revert',
            },
          ],
        })

        expect(console.log).toHaveBeenCalledWith('It appears at a high-level your changelog entry is correct! The remaining validation is left to the pull request reviewers.')
      })

      it('when a user-facing commit was reverted within the same release (GitHub Revert style)', async () => {
        const changedFiles = [
          'packages/driver/lib/index.js',
          'cli/CHANGELOG.md',
        ]

        readFileSyncStub.mockReturnValue(`
## 120.2.0

**Performance:**

- Fixed in [#77](https://github.com/cypress-io/cypress/pull/77).`)

        await validateChangelog({
          changedFiles,
          commits: [
            {
              commitMessage: 'perf: do something faster (#77)',
              prNumber: 77,
              semanticType: 'perf',
            },
            {
              commitMessage: 'fix: a bug (#88)',
              prNumber: '88',
              semanticType: 'fix',
            },
            {
              // GitHub UI uppercase Revert style; prNumber as string (from parser)
              commitMessage: 'Revert "fix: a bug (#88)" (#99)',
              prNumber: 99,
              semanticType: 'revert',
            },
          ],
        })

        expect(console.log).toHaveBeenCalledWith('It appears at a high-level your changelog entry is correct! The remaining validation is left to the pull request reviewers.')
      })

      it('when current branch is in SKIP_RELEASE_CHANGELOG_VALIDATION_FOR_BRANCHES env var', async () => {
        process.env.CIRCLE_BRANCH = 'this-branch'
        process.env.SKIP_RELEASE_CHANGELOG_VALIDATION_FOR_BRANCHES = 'this-branch,that-branch'

        const changedFiles = [
          'npm/grep/lib/index.js',
        ]

        await validateChangelog({
          changedFiles,
          commits: [{
            prNumber: 77,
            semanticType: 'feat',
            associatedIssues: ['75'],
          }],
        })

        expect(console.log).toHaveBeenCalledWith('Skipping changelog validation because branch (this-branch) is included in SKIP_RELEASE_CHANGELOG_VALIDATION_FOR_BRANCHES')
      })
    })

    describe('throws an error when', () => {
      it('entry is missing for a change under cli/', async () => {
        const err = await validateChangelog({
          changelogContent: `
## 120.2.0

`,
          changedFiles: ['cli/lib/exec/run.js'],
          commits: [{
            commitMessage: 'feat: do something new (#77)',
            prNumber: 77,
            semanticType: 'feat',
            associatedIssues: ['75'],
          }],
        }).catch((e) => e)

        expect(err).toBeInstanceOf(Error)
        expect(console.log).toHaveBeenCalledWith('A changelog entry was not found in cli/CHANGELOG.md.')
      })

      it('entry is missing', async () => {
        const changedFiles = [
          'packages/driver/lib/index.js',
        ]

        readFileSyncStub.mockReturnValue(`
## 120.2.0

`)

        return validateChangelog({
          changedFiles,
          commits: [{
            commitMessage: 'feat: do something new (#77)',
            prNumber: 77,
            semanticType: 'feat',
            associatedIssues: ['75'],
          }],
        }).catch((err) => {
          expect(console.log).toHaveBeenCalledWith('A changelog entry was not found in cli/CHANGELOG.md.')
          expect(err.message).toContain('There was one or more errors when validating the changelog. See above for details.')
        })
      })

      it('entry does not include correct change section', async () => {
        const changedFiles = [
          'packages/driver/lib/index.js',
          'cli/CHANGELOG.md',
        ]

        readFileSyncStub.mockReturnValue(`
## 120.2.0

**Features:**

- Addresses [#75](https://github.com/cypress-io/cypress/issues/75).`)

        return validateChangelog({
          changedFiles,
          commits: [{
            commitMessage: 'perf: do something faster (#77)',
            prNumber: 77,
            semanticType: 'perf',
            associatedIssues: ['75'],
          }],
        }).catch((err) => {
          expect(err.message).toContain('There was one or more errors when validating the changelog. See above for details.')
          expect(logSpy.mock.calls[0][0]).toContain('The changelog does not include the **Performance:** section.')
        })
      })

      it('entry added to wrong change section', async () => {
        const changedFiles = [
          'packages/driver/lib/index.js',
          'cli/CHANGELOG.md',
        ]

        readFileSyncStub.mockReturnValue(`
## 120.2.0

**Performance:**

- Some other update already added & vetted. Addresses [#32](https://github.com/cypress-io/cypress/issues/32).

**Features:**

- Fixes [#75](https://github.com/cypress-io/cypress/issues/75).`)

        return validateChangelog({
          changedFiles,
          commits: [{
            commitMessage: 'perf: do something faster (#77)',
            prNumber: 77,
            semanticType: 'perf',
            associatedIssues: ['75'],
          }],
        }).catch((err) => {
          expect(err.message).toContain('There was one or more errors when validating the changelog. See above for details.')
          expect(logSpy.mock.calls[0][0]).toContain('Found the changelog entry in the wrong section.')
        })
      })

      it('entry does not include associated issue links', async () => {
        const changedFiles = [
          'packages/driver/lib/index.js',
          'cli/CHANGELOG.md',
        ]

        readFileSyncStub.mockReturnValue(`
## 120.2.0

**Performance:**

- comment without link.`)

        return validateChangelog({
          changedFiles,
          commits: [{
            commitMessage: 'perf: do something faster (#77)',
            prNumber: 77,
            semanticType: 'perf',
            associatedIssues: ['75'],
          }],
        }).catch((err) => {
          expect(err.message).toContain('There was one or more errors when validating the changelog. See above for details.')
          expect(logSpy.mock.calls[0][0]).toContain('The changelog entry does not include the linked issues that this pull request resolves.')
        })
      })

      it('entry does not include pull request link', async () => {
        const changedFiles = [
          'packages/driver/lib/index.js',
          'cli/CHANGELOG.md',
        ]

        readFileSyncStub.mockReturnValue(`
## 120.2.0

**Performance:**

- comment without link.`)

        return validateChangelog({
          changedFiles,
          commits: [{
            commitMessage: 'perf: do something faster (#77)',
            prNumber: 77,
            semanticType: 'perf',
          }],
        })
        .catch((err) => {
          expect(err.message).toContain('There was one or more errors when validating the changelog. See above for details.')
          expect(logSpy.mock.calls[0][0]).toContain('The changelog entry does not include the pull request link.')
        })
      })
    })
  })
})
