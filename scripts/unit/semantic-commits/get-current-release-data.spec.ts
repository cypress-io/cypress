import { describe, it, expect, vi, afterEach } from 'vitest'
import { readFileSync } from 'fs'
import path from 'path'

const childProcess = require('child_process')

const { getCurrentReleaseData } = require('../../semantic-commits/get-current-release-data')

// `npm view` output captured from the registry, keeping only the fields the script reads
// and the versions these tests use
const fixture = (name: string) => readFileSync(path.join(__dirname, '__fixtures__', name), 'utf8')

const npmViewCypress = fixture('npm-view-cypress.json')
const npmViewCypress15_21_2 = fixture('npm-view-cypress@15.21.2.json')
const npmViewCypress15_21_x = fixture('npm-view-cypress@15.21.x.json')

describe('semantic-commits/get-current-release-data', () => {
  const LATEST_SHA = '0bda3cd2805b548dc01e6128dbf4a633d865b3bb'

  const stubExec = ({ tag, latestIsAncestor = false, versionOutput = npmViewCypress15_21_2 }: { tag?: string, latestIsAncestor?: boolean, versionOutput?: string }) => {
    vi.spyOn(childProcess, 'execSync').mockImplementation((command) => {
      if (command === 'npm view cypress --json') {
        return npmViewCypress
      }

      if (command === 'npm view cypress@15.21.2 --json') {
        return versionOutput
      }

      return undefined
    })

    vi.spyOn(childProcess, 'execFileSync').mockImplementation((file, args) => {
      const argv = JSON.stringify([file, args])

      if (argv === JSON.stringify(['git', ['merge-base', '--is-ancestor', LATEST_SHA, 'HEAD']])) {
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
    stubExec({ tag: 'v16.7.0', latestIsAncestor: true })

    expect(getCurrentReleaseData(false)).toMatchObject({
      version: '16.7.0',
      isPreviousMajor: false,
      buildSha: LATEST_SHA,
      commitDate: '2026-12-21T21:26:23.000Z',
    })
  })

  it('uses the newest release of a previous major', () => {
    stubExec({ tag: 'v15.21.2' })

    expect(getCurrentReleaseData(false)).toMatchObject({
      version: '15.21.2',
      isPreviousMajor: true,
      buildSha: 'e0e8f963e23d845799c62bc1c74642b533ba3fd7',
      commitDate: '2026-11-12T22:33:48.000Z',
    })
  })

  // The script only passes exact versions, which npm answers with one object.
  // This feeds the array npm prints for `cypress@15.21.x` to that call instead.
  it('reads the newest entry when npm view prints an array of versions', () => {
    stubExec({ tag: 'v15.21.2', versionOutput: npmViewCypress15_21_x })

    expect(getCurrentReleaseData(false)).toMatchObject({
      version: '15.21.2',
      buildSha: 'e0e8f963e23d845799c62bc1c74642b533ba3fd7',
      commitDate: '2026-11-12T22:33:48.000Z',
    })
  })

  it('uses the npm latest release when it is in the branch history but not tagged yet', () => {
    stubExec({ tag: 'v15.21.2', latestIsAncestor: true })

    expect(getCurrentReleaseData(false)).toMatchObject({ version: '16.7.0', isPreviousMajor: false })
  })

  it('uses the npm latest release when no release tag is reachable', () => {
    stubExec({})

    expect(getCurrentReleaseData(false)).toMatchObject({ version: '16.7.0' })
  })
})
