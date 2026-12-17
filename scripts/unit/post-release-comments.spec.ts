import { describe, it, expect } from 'vitest'
import { closeOutThread, releaseComment, threadNumbers } from '../post-release-comments.mts'

const fakeGitHub = ({ labels = [] as string[], locked = false, comments = [] as string[][] } = {}) => {
  const calls: string[] = []
  const request = async (route: string, params: Record<string, any> = {}) => {
    calls.push(route.startsWith('GET') ? `${route} page ${params.page ?? 1}` : route)

    if (route === 'GET /repos/{owner}/{repo}/issues/{issue_number}') {
      return { data: { labels: labels.map((name) => ({ name })), locked } }
    }

    if (route === 'GET /repos/{owner}/{repo}/issues/{issue_number}/comments') {
      return { data: (comments[params.page - 1] ?? []).map((body) => ({ body })) }
    }

    return { data: {} }
  }

  return { calls, request }
}

describe('post-release-comments', () => {
  it('collects each issue and pull request once', () => {
    expect(threadNumbers({
      nextVersion: '16.5.1',
      issuesInRelease: [
        'https://github.com/cypress-io/cypress/issues/34637',
        'https://github.com/cypress-io/cypress/issues/35276',
        'https://github.com/cypress-io/cypress/issues/34637',
      ],
      prsInRelease: ['https://github.com/cypress-io/cypress/pull/35352'],
    })).toEqual([34637, 35276, 35352])
  })

  it('refuses a link outside cypress-io/cypress', () => {
    expect(() => threadNumbers({ nextVersion: '16.5.1', issuesInRelease: ['https://github.com/cypress-io/cypress-documentation/issues/6120'], prsInRelease: [] }))
    .toThrow('https://github.com/cypress-io/cypress-documentation/issues/6120 is not an issue or pull request in cypress-io/cypress')
  })

  it('links the changelog section for the version', () => {
    expect(releaseComment('16.5.1')).toContain('Released in [`16.5.1`](https://on.cypress.io/changelog#16-5-1).')
  })

  it('comments, removes stage labels and locks', async () => {
    const { calls, request } = fakeGitHub({ labels: ['type: bug', 'stage: pending release'] })

    expect(await closeOutThread(request, 34637, '16.5.1')).toEqual(['commented', 'removed "stage: pending release"', 'locked'])
    expect(calls).toEqual([
      'GET /repos/{owner}/{repo}/issues/{issue_number} page 1',
      'GET /repos/{owner}/{repo}/issues/{issue_number}/comments page 1',
      'POST /repos/{owner}/{repo}/issues/{issue_number}/comments',
      'DELETE /repos/{owner}/{repo}/issues/{issue_number}/labels/{name}',
      'PUT /repos/{owner}/{repo}/issues/{issue_number}/lock',
    ])
  })

  it('finishes a thread a previous run commented on without commenting again', async () => {
    const firstPage = Array.from({ length: 100 }, (_, i) => `Still seeing this in 16.4.${i}`)
    const { calls, request } = fakeGitHub({ comments: [firstPage, [releaseComment('16.5.1')]] })

    expect(await closeOutThread(request, 34637, '16.5.1')).toEqual(['locked'])
    expect(calls).toContain('GET /repos/{owner}/{repo}/issues/{issue_number}/comments page 2')
    expect(calls).not.toContain('POST /repos/{owner}/{repo}/issues/{issue_number}/comments')
  })

  it('does nothing to a finished thread', async () => {
    const { request } = fakeGitHub({ locked: true, comments: [[releaseComment('16.5.1')]] })

    expect(await closeOutThread(request, 34637, '16.5.1')).toEqual([])
  })
})
