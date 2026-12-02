import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'module'

const requireCjs = createRequire(import.meta.url)

describe('get-next-version', () => {
  const releasedVersion = '12.2.0'
  let getNextVersionForPath
  let getNextVersionForBinary
  let bumpStub
  let getCurrentReleaseDataStub

  const sutPath = requireCjs.resolve('../get-next-version')
  const fakeModules = {
    [requireCjs.resolve('conventional-recommended-bump', { paths: [sutPath] })]: () => bumpStub,
    [requireCjs.resolve('../semantic-commits/get-current-release-data')]: () => ({ getCurrentReleaseData: getCurrentReleaseDataStub }),
    [requireCjs.resolve('../../package.json')]: () => ({ version: releasedVersion }),
  }

  const clearCache = () => {
    for (const id of [sutPath, ...Object.keys(fakeModules)]) {
      delete requireCjs.cache[id]
    }
  }

  const expectToContainMembers = (actual, members) => {
    for (const member of members) {
      expect(actual).toContain(member)
    }
  }

  afterEach(() => {
    delete process.env.NEXT_VERSION
    clearCache()
  })

  beforeEach(() => {
    bumpStub = vi.fn()
    getCurrentReleaseDataStub = vi.fn().mockResolvedValue({
      version: releasedVersion,
    })

    clearCache()

    for (const [id, exports] of Object.entries(fakeModules)) {
      // Safe because require() only reads `exports` from a cache entry
      requireCjs.cache[id] = { id, filename: id, loaded: true, exports: exports() } as NodeModule
    }

    const npmRelease = requireCjs('../get-next-version')

    getNextVersionForPath = npmRelease.getNextVersionForPath
    getNextVersionForBinary = npmRelease.getNextVersionForBinary
  })

  describe('#getNextVersionForPath', () => {
    it('determines next version is patch', async () => {
      const semanticCommits = [
        { type: 'fix' },
      ]

      bumpStub.mockImplementation(async ({ whatBump, _path }, cb) => {
        const { level } = whatBump(semanticCommits)

        expect(level, 'semantic bump level').toBe(2)

        return cb(undefined, { releaseType: 'patch' })
      })

      const { nextVersion, commits } = await getNextVersionForPath('packages')

      expect(nextVersion).toBe('12.2.1')
      expectToContainMembers(commits, semanticCommits)
    })

    it('determines next version is minor', async () => {
      const semanticCommits = [
        { type: 'fix' },
        { type: 'feat' },
      ]

      bumpStub.mockImplementation(async ({ whatBump, _path }, cb) => {
        const { level } = whatBump(semanticCommits)

        expect(level, 'semantic bump level').toBe(1)

        return cb(undefined, { releaseType: 'minor' })
      })

      const { nextVersion, commits } = await getNextVersionForPath('packages')

      expect(nextVersion).toBe('12.3.0')
      expectToContainMembers(commits, semanticCommits)
    })

    it('determines next version is major', async () => {
      const semanticCommits = [
        { type: 'fix' },
        { type: 'feat' },
        { type: 'breaking' },
      ]

      bumpStub.mockImplementation(async ({ whatBump, _path }, cb) => {
        const { level } = whatBump(semanticCommits)

        expect(level, 'semantic bump level').toBe(0)

        return cb(undefined, { releaseType: 'major' })
      })

      const { nextVersion, commits } = await getNextVersionForPath('packages')

      expect(nextVersion).toBe('13.0.0')
      expectToContainMembers(commits, semanticCommits)
    })

    it('honors package.json version when its been bumped', async () => {
      const semanticCommits = [
        { type: 'fix' },
      ]

      bumpStub.mockImplementation(async ({ whatBump, _path }, cb) => {
        const { level } = whatBump(semanticCommits)

        expect(level, 'semantic bump level').toBe(2)

        return cb(undefined, { releaseType: 'patch' })
      })

      getCurrentReleaseDataStub.mockResolvedValue({
        // package version !== release version assumed check in version is correct
        version: '12.2.2',
      })

      const { nextVersion, commits } = await getNextVersionForPath('packages')

      expect(nextVersion).toBe('12.2.0')
      expectToContainMembers(commits, semanticCommits)
    })

    it('honors NEXT_VERSION env', async () => {
      process.env.NEXT_VERSION = '15.0.0'
      const semanticCommits = [
        { type: 'fix' },
      ]

      bumpStub.mockImplementation(async ({ whatBump, _path }, cb) => {
        const { level } = whatBump(semanticCommits)

        expect(level, 'semantic bump level').toBe(2)

        return cb(undefined, { releaseType: 'patch' })
      })

      const { nextVersion, commits } = await getNextVersionForPath('packages', '12.2.2')

      expect(nextVersion).toBe('15.0.0')
      expectToContainMembers(commits, semanticCommits)
    })
  })

  describe('on a previous-major branch', () => {
    beforeEach(() => {
      getCurrentReleaseDataStub.mockResolvedValue({ version: releasedVersion, isPreviousMajor: true })
    })

    it('allows a patch bump', async () => {
      bumpStub.mockImplementation(async (opts, cb) => cb(undefined, { releaseType: 'patch' }))

      const { nextVersion } = await getNextVersionForPath('packages')

      expect(nextVersion).toBe('12.2.1')
    })

    it('throws on a major bump', async () => {
      bumpStub.mockImplementation(async (opts, cb) => cb(undefined, { releaseType: 'major' }))

      await expect(getNextVersionForPath('packages')).rejects.toThrow('The next version 13.0.0 is outside the 12.x line this branch releases.')
    })

    it('throws when NEXT_VERSION is in a newer major', async () => {
      process.env.NEXT_VERSION = '13.0.1'
      bumpStub.mockImplementation(async (opts, cb) => cb(undefined, { releaseType: 'patch' }))

      await expect(getNextVersionForPath('packages')).rejects.toThrow('The next version 13.0.1 is outside the 12.x line this branch releases.')
    })
  })

  describe('#getNextVersionForBinary', () => {
    it('determines next version for all cli & packages changes', async () => {
      let calls = 0
      const cliSemanticCommits = [
        { type: 'fix', title: 'fix: cli' },
        { type: 'fix', title: 'fix: typescript' },
        { type: 'dependency', title: 'dependency: security update' },
      ]

      const packagesSemanticCommits = [
        { type: 'feat', title: 'feat: add new command' },
      ]

      bumpStub.mockImplementation(async ({ whatBump, _path }, cb) => {
        if (calls === 0) {
          const { level } = whatBump(packagesSemanticCommits)

          expect(level, 'semantic bump level').toBe(1)
          calls++

          return cb(undefined, { releaseType: 'minor' })
        }

        const { level } = whatBump(cliSemanticCommits)

        expect(level, 'semantic bump level').toBe(2)

        return cb(undefined, { releaseType: 'patch' })
      })

      const { nextVersion, commits } = await getNextVersionForBinary('packages', releasedVersion)

      expect(nextVersion).toBe('12.3.0')

      expectToContainMembers(commits, packagesSemanticCommits)
      expectToContainMembers(commits, cliSemanticCommits)
    })
  })
})
