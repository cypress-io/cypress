import { describe, it, expect } from 'vitest'
import { betaPackageUrl, dockerPrProblem, isOlderPin, needsFor, npmTags, packageProblems, pastCommit, releaseProblems, remainingSteps, rerunFrom, tagAndRelease, unfinishedWorkflows } from '../release.mts'
import type { DockerPr, GitHub } from '../release.mts'

const SHA = '2be67aa34c5bdbebadc6932ad8f2ab657cdbf663'

describe('release', () => {
  it('lists platform workflows that are missing or whose newest run did not pass', () => {
    expect(unfinishedWorkflows([
      { name: 'linux-x64', status: 'failed', created_at: '2026-12-10T02:00:00Z' },
      { name: 'linux-x64', status: 'success', created_at: '2026-12-10T05:00:00Z' },
      { name: 'linux-arm64', status: 'success', created_at: '2026-12-10T02:00:00Z' },
      { name: 'darwin-x64', status: 'success', created_at: '2026-12-10T02:00:00Z' },
      { name: 'darwin-arm64', status: 'running', created_at: '2026-12-10T02:00:00Z' },
      { name: 'setup-workflow', status: 'failed', created_at: '2026-12-10T02:00:00Z' },
    ])).toEqual(['darwin-arm64 (running)', 'windows (never ran)'])
  })

  it('stops paging pipelines once a page reaches back before the commit', () => {
    const page = [{ created_at: '2026-12-11T02:00:45.168Z' }, { created_at: '2026-12-11T00:28:09.767Z' }]

    expect(pastCommit(page, '2026-12-11T00:27:41Z')).toBe(false)
    expect(pastCommit(page, '2026-12-11T01:00:00Z')).toBe(true)
    expect(pastCommit([], '2026-12-11T01:00:00Z')).toBe(false)
  })

  it('points at the pre-release package built for the platform', () => {
    expect(betaPackageUrl({ version: '16.6.0', branch: 'develop', sha: SHA, platform: 'darwin-arm64' }))
    .toBe(`https://cdn.cypress.io/beta/npm/16.6.0/darwin-arm64/develop-${SHA}/cypress.tgz`)
  })

  it('treats only an older kitchensink pin as out of date', () => {
    expect(isOlderPin('7.0.5', '7.1.0')).toBe(true)
    expect(isOlderPin('7.0.5', '7.0.5')).toBe(false)
    expect(isOlderPin('7.1.0', '7.0.5')).toBe(false)
  })

  it('collects what the remaining steps need, once each', () => {
    expect(needsFor([{ needs: ['github'] }, {}, { needs: ['github', 'claude'] }, { needs: ['npm'] }])).toEqual(['github', 'claude', 'npm'])
  })

  it('accepts only the stable package built from this release', () => {
    const buildInfo = { stable: true, commitSha: SHA, commitDate: '2026-12-08T14:53:08.000Z', commitBranch: 'develop' }

    expect(packageProblems({ version: '16.6.0', buildInfo }, { version: '16.6.0', sha: SHA })).toEqual([])
    expect(packageProblems({ version: '16.5.1', buildInfo: { ...buildInfo, commitSha: '2e9803948def356ddc036e9014f9961924e37c95', stable: false } }, { version: '16.6.0', sha: SHA }))
    .toEqual(['is version 16.5.1, not 16.6.0', `was built from 2e9803948def356ddc036e9014f9961924e37c95, not ${SHA}`, 'is not marked stable'])
  })

  it('picks the npm tags for each release branch', () => {
    expect(npmTags('develop')).toEqual({ publish: 'dev', latest: 'latest' })
    expect(npmTags('v15')).toEqual({ publish: 'latest-v15', latest: 'latest-v15' })
    expect(() => npmTags('release/16.6.0')).toThrow('not release/16.6.0')
  })

  it('reports why a version cannot be released', () => {
    expect(releaseProblems({ version: '16.6.0', branch: 'develop', published: false, current: '16.5.1' })).toEqual([])
    expect(releaseProblems({ version: '16.5.1', branch: 'develop', published: true, current: '16.5.1' })).toEqual([
      'cypress@16.5.1 is already on npm',
      'cypress@16.5.1 is not newer than latest (16.5.1)',
    ])

    expect(releaseProblems({ version: '16.0.0', branch: 'v15', published: false, current: '15.21.2' })).toEqual(['16.0.0 is not a v15 release'])
  })

  it('skips steps already done and the develop-only steps for a previous major', () => {
    const steps = [{ id: 'check' }, { id: 'publish' }, { id: 'promote', developOnly: true }]

    expect(remainingSteps(steps, { branch: 'develop', done: ['check'] }).map(({ id }) => id)).toEqual(['publish', 'promote'])
    expect(remainingSteps(steps, { branch: 'v15', done: [] }).map(({ id }) => id)).toEqual(['check', 'publish'])
  })

  describe('tagAndRelease', () => {
    const fakeGitHub = (responses: Record<string, { status: number, data: any }>) => {
      const calls: string[] = []
      const github: GitHub = async (method, route, body) => {
        calls.push(`${method} ${route}${body ? ` ${JSON.stringify(body)}` : ''}`)

        return responses[`${method} ${route}`] ?? { status: 404, data: { message: 'Not Found' } }
      }

      return { github, calls }
    }

    it('creates the tag and a release that is not latest for a previous major', async () => {
      const { github, calls } = fakeGitHub({
        'POST repos/cypress-io/cypress/git/tags': { status: 201, data: { sha: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678' } },
        'POST repos/cypress-io/cypress/git/refs': { status: 201, data: {} },
        'POST repos/cypress-io/cypress/releases': { status: 201, data: { html_url: 'https://github.com/cypress-io/cypress/releases/tag/v15.21.3' } },
      })

      expect(await tagAndRelease(github, { version: '15.21.3', sha: SHA, branch: 'v15' })).toEqual({ url: 'https://github.com/cypress-io/cypress/releases/tag/v15.21.3', tagCreated: true, releaseCreated: true })
      expect(calls).toContain('POST repos/cypress-io/cypress/git/refs {"ref":"refs/tags/v15.21.3","sha":"a1b2c3d4e5f60718293a4b5c6d7e8f9012345678"}')
      expect(calls.at(-1)).toContain('"make_latest":"false"')
      expect(calls.at(-1)).toContain('changelog#15-21-3')
    })

    it('finishes a release whose annotated tag an earlier run created', async () => {
      const { github, calls } = fakeGitHub({
        'GET repos/cypress-io/cypress/git/ref/tags/v16.6.0': { status: 200, data: { object: { type: 'tag', sha: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678' } } },
        'GET repos/cypress-io/cypress/git/tags/a1b2c3d4e5f60718293a4b5c6d7e8f9012345678': { status: 200, data: { object: { type: 'commit', sha: SHA } } },
        'POST repos/cypress-io/cypress/releases': { status: 201, data: { html_url: 'https://github.com/cypress-io/cypress/releases/tag/v16.6.0' } },
      })

      expect(await tagAndRelease(github, { version: '16.6.0', sha: SHA, branch: 'develop' })).toMatchObject({ tagCreated: false, releaseCreated: true })
      expect(calls.filter((call) => call.includes('git/tags') && call.startsWith('POST'))).toEqual([])
      expect(calls.at(-1)).toContain('"make_latest":"true"')
    })

    it('refuses a tag that points at another commit', async () => {
      const { github } = fakeGitHub({
        'GET repos/cypress-io/cypress/git/ref/tags/v16.6.0': { status: 200, data: { object: { type: 'commit', sha: 'f91c47e621d5a3b0c8e7f6a5b4c3d2e1f0a9b8c7' } } },
      })

      await expect(tagAndRelease(github, { version: '16.6.0', sha: SHA, branch: 'develop' })).rejects.toThrow('points at f91c47e621d5a3b0c8e7f6a5b4c3d2e1f0a9b8c7')
    })
  })
})

describe('rerunFrom', () => {
  const all = [{ id: 'check' }, { id: 'pre-release' }, { id: 'release-data' }, { id: 'changelog' }]

  it('returns the finished steps from the given number on', () => {
    expect(rerunFrom(all, ['check', 'pre-release', 'release-data'], '2')).toEqual([{ id: 'pre-release' }, { id: 'release-data' }])
  })

  it('takes a step id', () => {
    expect(rerunFrom(all, ['check', 'pre-release', 'release-data'], 'release-data')).toEqual([{ id: 'release-data' }])
  })

  it('returns nothing when no step from there on is finished', () => {
    expect(rerunFrom(all, ['check'], '3')).toEqual([])
  })

  it('throws once cypress is on npm', () => {
    expect(() => rerunFrom([...all, { id: 'publish' }], ['check', 'pre-release', 'release-data', 'changelog', 'publish'], '3')).toThrow('--from can\'t run steps again once cypress is on npm')
  })

  it('throws for a step that does not exist', () => {
    expect(() => rerunFrom(all, [], '5')).toThrow('--from 5 isn\'t a step. Pass a step\'s number, 1 to 4, or its id: check, pre-release, release-data, changelog.')
    expect(() => rerunFrom(all, [], 'publish')).toThrow('--from publish isn\'t a step')
  })
})

describe('dockerPrProblem', () => {
  const pr: DockerPr = { url: 'https://github.com/cypress-io/cypress-docker-images/pull/1696', state: 'OPEN', checks: 'SUCCESS', approvals: 1, changesRequested: false }

  it('is ready when its checks passed and it is approved, or it is merged', () => {
    expect(dockerPrProblem(pr, '16.6.0')).toBeNull()
    expect(dockerPrProblem({ ...pr, state: 'MERGED', approvals: 0 }, '16.6.0')).toBeNull()
  })

  it('waits while its checks run', () => {
    expect(dockerPrProblem({ ...pr, checks: 'PENDING' }, '16.6.0')).toBe('wait')
    expect(dockerPrProblem({ ...pr, checks: null }, '16.6.0')).toBe('wait')
  })

  it('names what keeps it from being ready', () => {
    expect(dockerPrProblem(null, '16.6.0')).toBe('There\'s no cypress-docker-images PR from cypress-16.6.0-release-prep. Open it by hand from the guide\'s Docker step.')
    expect(dockerPrProblem({ ...pr, checks: 'FAILURE' }, '16.6.0')).toBe(`The cypress-docker-images PR's checks failed: ${pr.url}`)
    expect(dockerPrProblem({ ...pr, approvals: 0 }, '16.6.0')).toBe(`The cypress-docker-images PR needs an approving review: ${pr.url}`)
    expect(dockerPrProblem({ ...pr, changesRequested: true }, '16.6.0')).toBe(`The cypress-docker-images PR needs an approving review: ${pr.url}`)
    expect(dockerPrProblem({ ...pr, state: 'CLOSED' }, '16.6.0')).toBe(`The cypress-docker-images PR is closed: ${pr.url}`)
  })
})
