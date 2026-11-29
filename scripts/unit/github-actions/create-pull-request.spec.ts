import { describe, it, expect, vi } from 'vitest'

const {
  createPullRequest,
} = require('../../github-actions/create-pull-request')

describe('pull requests', () => {
  describe('.createPullRequest', () => {
    it('creates pull request with correct properties', async () => {
      const github = {
        rest: {
          pulls: {
            create: vi.fn(() => Promise.resolve({ data: { number: 123 } })),
          },
        },
      }

      const context = {
        repo: {
          owner: 'cypress-io',
          repo: 'cypress',
        },
      }

      await createPullRequest({
        context,
        github,
        baseBranch: 'develop',
        branchName: 'some-branch-name',
        description: 'Update Chrome',
        body: 'This PR was auto-generated to update the version(s) of Chrome for driver tests',
      })

      expect(github.rest.pulls.create).toHaveBeenCalledWith({
        owner: 'cypress-io',
        repo: 'cypress',
        base: 'develop',
        head: 'some-branch-name',
        title: 'chore: Update Chrome',
        body: 'This PR was auto-generated to update the version(s) of Chrome for driver tests',
        maintainer_can_modify: true,
      })
    })

    it('creates pull request with correct properties including reviewers', async () => {
      const github = {
        rest: {
          pulls: {
            create: vi.fn(() => Promise.resolve({ data: { number: 123 } })),
            requestReviewers: vi.fn(() => Promise.resolve()),
          },
        },
      }

      const context = {
        repo: {
          owner: 'cypress-io',
          repo: 'cypress',
        },
      }

      await createPullRequest({
        context,
        github,
        baseBranch: 'develop',
        branchName: 'some-branch-name',
        description: 'Update Chrome',
        body: 'This PR was auto-generated to update the version(s) of Chrome for driver tests',
        reviewers: ['ryanthemanuel'],
      })

      expect(github.rest.pulls.create).toHaveBeenCalledWith({
        owner: 'cypress-io',
        repo: 'cypress',
        base: 'develop',
        head: 'some-branch-name',
        title: 'chore: Update Chrome',
        body: 'This PR was auto-generated to update the version(s) of Chrome for driver tests',
        maintainer_can_modify: true,
      })

      expect(github.rest.pulls.requestReviewers).toHaveBeenCalledWith({
        owner: 'cypress-io',
        repo: 'cypress',
        pull_number: 123,
        reviewers: ['ryanthemanuel'],
      })
    })

    it('creates pull request with team reviewers using team slug', async () => {
      const github = {
        rest: {
          pulls: {
            create: vi.fn(() => Promise.resolve({ data: { number: 123 } })),
            requestReviewers: vi.fn(() => Promise.resolve()),
          },
        },
      }

      const context = {
        repo: {
          owner: 'cypress-io',
          repo: 'cypress',
        },
      }

      await createPullRequest({
        context,
        github,
        baseBranch: 'develop',
        branchName: 'some-branch-name',
        description: 'Update Chrome',
        body: 'This PR was auto-generated to update the version(s) of Chrome for driver tests',
        team_reviewers: ['app'],
      })

      expect(github.rest.pulls.requestReviewers).toHaveBeenCalledWith({
        owner: 'cypress-io',
        repo: 'cypress',
        pull_number: 123,
        team_reviewers: ['app'],
      })
    })

    it('does not fail when requesting reviewers errors', async () => {
      const github = {
        rest: {
          pulls: {
            create: vi.fn(() => Promise.resolve({ data: { number: 123 } })),
            requestReviewers: vi.fn(() => Promise.reject(new Error('Validation Failed: "Could not resolve to a node with the global id of \'MDQ6VGVhbTMxMTc0NDg=\'."'))),
          },
        },
      }

      const context = {
        repo: {
          owner: 'cypress-io',
          repo: 'cypress',
        },
      }

      await createPullRequest({
        context,
        github,
        baseBranch: 'develop',
        branchName: 'some-branch-name',
        description: 'Update Chrome',
        body: 'This PR was auto-generated to update the version(s) of Chrome for driver tests',
        team_reviewers: ['app'],
      })

      expect(github.rest.pulls.requestReviewers).toHaveBeenCalledWith({
        owner: 'cypress-io',
        repo: 'cypress',
        pull_number: 123,
        team_reviewers: ['app'],
      })
    })
  })
})
