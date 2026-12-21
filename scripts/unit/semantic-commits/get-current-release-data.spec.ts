import { describe, it, expect, vi, afterEach } from 'vitest'

const childProcess = require('child_process')

const { getCurrentReleaseData } = require('../../semantic-commits/get-current-release-data')

describe('semantic-commits/get-current-release-data', () => {
  const SHA_16_2_0 = 'db52e1e7720c445afdffac740185bcf2b08a9b8c'

  const npmInfo = {
    'dist-tags': { latest: '16.2.0' },
    versions: ['15.21.0', '15.21.1', '16.0.0', '16.2.0'],
    buildInfo: { commitSha: SHA_16_2_0, commitDate: 'date-16.2.0' },
  }

  const npmInfo15_21_1 = { version: '15.21.1', buildInfo: { commitSha: 'sha-15.21.1', commitDate: 'date-15.21.1' } }

  const stubExec = ({ tag, latestIsAncestor = false, versionInfo = npmInfo15_21_1 }: { tag?: string, latestIsAncestor?: boolean, versionInfo?: object }) => {
    vi.spyOn(childProcess, 'execSync').mockImplementation((command) => {
      if (command === 'npm view cypress --json') {
        return JSON.stringify(npmInfo)
      }

      if (command === 'npm view cypress@15.21.1 --json') {
        return JSON.stringify(versionInfo)
      }

      return undefined
    })

    vi.spyOn(childProcess, 'execFileSync').mockImplementation((file, args) => {
      const argv = JSON.stringify([file, args])

      if (argv === JSON.stringify(['git', ['merge-base', '--is-ancestor', SHA_16_2_0, 'HEAD']])) {
        if (!latestIsAncestor) throw new Error('not an ancestor')

        return ''
      }

      if (argv === JSON.stringify(['git', ['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*']])) {
        if (!tag) throw new Error('No names found')

        return `${tag}\n`
      }

      return undefined
    })
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('uses the npm latest release on the current major', () => {
    stubExec({ tag: 'v16.2.0', latestIsAncestor: true })

    expect(getCurrentReleaseData(false)).toMatchObject({
      version: '16.2.0',
      isPreviousMajor: false,
      buildSha: SHA_16_2_0,
      commitDate: 'date-16.2.0',
    })
  })

  it('uses the newest release of a previous major', () => {
    stubExec({ tag: 'v15.21.1' })

    expect(getCurrentReleaseData(false)).toMatchObject({
      version: '15.21.1',
      isPreviousMajor: true,
      buildSha: 'sha-15.21.1',
      commitDate: 'date-15.21.1',
    })
  })

  it('reads the newest entry when npm view prints an array of versions', () => {
    stubExec({
      tag: 'v15.21.1',
      versionInfo: [
        { version: '15.21.0', buildInfo: { commitSha: 'sha-15.21.0', commitDate: 'date-15.21.0' } },
        npmInfo15_21_1,
      ],
    })

    expect(getCurrentReleaseData(false)).toMatchObject({
      version: '15.21.1',
      buildSha: 'sha-15.21.1',
      commitDate: 'date-15.21.1',
    })
  })

  it('uses the npm latest release when it is in the branch history but not tagged yet', () => {
    stubExec({ tag: 'v15.21.1', latestIsAncestor: true })

    expect(getCurrentReleaseData(false)).toMatchObject({ version: '16.2.0', isPreviousMajor: false })
  })

  it('uses the npm latest release when no release tag is reachable', () => {
    stubExec({})

    expect(getCurrentReleaseData(false)).toMatchObject({ version: '16.2.0' })
  })
})
