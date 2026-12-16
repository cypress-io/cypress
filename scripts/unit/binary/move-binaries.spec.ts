import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const uploadUtils = require('../../binary/util/upload')
const s3helpers = require('../../binary/s3-api').s3helpers

describe('move-binaries', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const moveBinaries = require('../../binary/move-binaries')

  describe('parseBuildPath', () => {
    const parseBuildPath = moveBinaries.parseBuildPath

    it('parses into SHA and build', () => {
      const path =
        'beta/binary/3.3.0/darwin-x64/circle-develop-47e98fa1d0b18867a74da91a719d0f1ae73fcbc7-101843/'
      const parsed = parseBuildPath(path)

      expect(parsed.commit).toMatch(/^[0-9a-f]{40}$/)
      expect(parsed.build).toBeTypeOf('number')
      expect(parsed.build).toBeGreaterThan(0)

      expect({
        path,
        parsed,
      }).toMatchSnapshot()
    })
  })

  describe('findBuildByCommit', () => {
    const findBuildByCommit = moveBinaries.findBuildByCommit
    const sha = '47e98fa1d0b18867a74da91a719d0f1ae73fcbc7'

    it('is a function', () => {
      expect(findBuildByCommit).toBeTypeOf('function')
    })

    it('finds single matching path', () => {
      const paths = [
        'beta/binary/3.3.0/darwin-x64/circle-develop-47e98fa1d0b18867a74da91a719d0f1ae73fcbc7-101843/',
      ]
      const found = findBuildByCommit(sha, paths)

      expect(found).toBe(paths[0])
    })

    it('finds single matching path among several', () => {
      const paths = [
        'beta/binary/3.3.0/darwin-x64/circle-develop-47e98fa1d0b18867a74da91a719d0f1ae73fcbc7-101843/',
        // these are not matching
        'beta/binary/3.3.0/darwin-x64/circle-develop-ffff8fa1d0b18867a74da91a719d0f1ae73fcbc7-101843/',
        'beta/binary/3.3.0/darwin-x64/circle-develop-aaaa8fa1d0b18867a74da91a719d0f1ae73fcbc7-101843/',
      ]
      const found = findBuildByCommit(sha, paths)

      expect(found).toBe(paths[0])
    })

    it('finds last matching build', () => {
      const paths = [
        // matching, but not the last one
        'beta/binary/3.3.0/darwin-x64/circle-develop-47e98fa1d0b18867a74da91a719d0f1ae73fcbc7-50/',
        // this is both matching and is the latest build (100)
        'beta/binary/3.3.0/darwin-x64/circle-develop-47e98fa1d0b18867a74da91a719d0f1ae73fcbc7-100/',
        // these are not matching
        'beta/binary/3.3.0/darwin-x64/circle-develop-ffff8fa1d0b18867a74da91a719d0f1ae73fcbc7-101843/',
        'beta/binary/3.3.0/darwin-x64/circle-develop-aaaa8fa1d0b18867a74da91a719d0f1ae73fcbc7-101843/',
        // this one is matching, but not the latest one
        'beta/binary/3.3.0/darwin-x64/circle-develop-47e98fa1d0b18867a74da91a719d0f1ae73fcbc7-2/',
      ]
      const found = findBuildByCommit(sha, paths)

      expect(found).toBe(paths[1])
    })
  })

  describe('moveBinaries', () => {
    const move = moveBinaries.moveBinaries

    beforeEach(() => {
      vi.spyOn(uploadUtils, 'purgeDesktopAppAllPlatforms').mockResolvedValue(undefined)
      vi.spyOn(s3helpers, 'findUserMetadata').mockResolvedValue(null)
    })

    it('is a function', () => {
      expect(move).toBeTypeOf('function')
    })

    it('finds and copies latest build for each platform', () => {
      // realistic end-to-end test
      // stubs S3 method calls
      // and lets our "moveBinaries" function collect builds
      // find latest build for each platform (for the same commit)
      // then call S3 to copy the desktop zip file to the final destination folder

      const sha = '455046b928c861d4457b2ec5426a51de1fda74fd'
      const version = '3.3.0'

      // limit ourselves to single platform
      vi.spyOn(uploadUtils, 'getValidPlatformArchs').mockReturnValue(['darwin-x64'])

      // Mac builds for several commits in the beta folder
      // below is the latest build matching the commit
      const latestMacBuild =
        'beta/binary/3.3.0/darwin-x64/circle-develop-455046b928c861d4457b2ec5426a51de1fda74fd-102457/'
      const darwinBuilds = [
        'beta/binary/3.3.0/darwin-x64/circle-develop-167934f0e45a07f03f6b1c5ddd6d8f201b5bb708-102287/',
        'beta/binary/3.3.0/darwin-x64/circle-develop-455046b928c861d4457b2ec5426a51de1fda74fd-102212/',
        'beta/binary/3.3.0/darwin-x64/circle-develop-47e98fa1d0b18867a74da91a719d0f1ae73fcbc7-101843/',
        latestMacBuild,
        'beta/binary/3.3.0/darwin-x64/circle-develop-5015cbbe876687deca571c221dfbc90715ad6d00-101982/',
        'beta/binary/3.3.0/darwin-x64/circle-develop-9372bc3f67a6a83bd5ec8a69d7350f5a9b52ddf9-102246/',
        'beta/binary/3.3.0/darwin-x64/circle-develop-455046b928c861d4457b2ec5426a51de1fda74fd-102359/',
        'beta/binary/3.3.0/darwin-x64/circle-develop-ec36bf013224942f6198bf831d62af64b9b16cf5-102729/',
        'beta/binary/3.3.0/darwin-x64/circle-issue-3996-6d539513e709ddd5aad866f6bf653280db6622cd-98450/',
      ]

      // fake AWS config
      const aws = {
        bucket: 'cdn.cypress.io',
        folder: 'desktop', // destination for test runner downloads
      }

      vi.spyOn(uploadUtils, 'getS3Credentials').mockReturnValue(aws)

      // fake S3 api
      const s3 = {}

      vi.spyOn(s3helpers, 'makeS3').mockReturnValue(s3)
      vi.spyOn(s3helpers, 'listS3Objects').mockImplementation((prefix, bucket) => {
        if (prefix === 'beta/binary/3.3.0/darwin-x64' && bucket === aws.bucket) {
          return Promise.resolve(darwinBuilds)
        }
      })

      vi.spyOn(s3helpers, 'verifyZipFileExists').mockImplementation((zipFile, bucket) => {
        if (zipFile === `${latestMacBuild}cypress.zip` && bucket === aws.bucket) {
          return Promise.resolve()
        }
      })

      // our method will ask user to confirm copying
      vi.spyOn(moveBinaries.prompts, 'shouldCopy').mockResolvedValue(undefined)

      vi.spyOn(s3helpers, 'copyS3').mockImplementation((sourceKey, destinationKey, bucket) => {
        if (
          sourceKey === `${latestMacBuild}cypress.zip` &&
          destinationKey === 'desktop/3.3.0/darwin-x64/cypress.zip' &&
          bucket === aws.bucket
        ) {
          return Promise.resolve()
        }
      })

      // first two arguments are sliced anyway
      const nodeName = null
      const scriptName = null
      const args = [nodeName, scriptName, '--sha', sha, '--version', version]

      return move(args).then((result) => {
        expect(result).toBeTypeOf('object')
        expect(result).not.toBeNull()

        expect(uploadUtils.purgeDesktopAppAllPlatforms).toHaveBeenCalledWith(version, 'cypress.zip')

        expect(result).toMatchSnapshot('collected builds and copied desktop')
      })
    })

    it('records the commit on each copy', async () => {
      const sha = '455046b928c861d4457b2ec5426a51de1fda74fd'
      const build = `beta/binary/3.3.0/darwin-x64/circle-develop-${sha}-102457/`

      vi.spyOn(uploadUtils, 'getValidPlatformArchs').mockReturnValue(['darwin-x64'])
      vi.spyOn(uploadUtils, 'getS3Credentials').mockReturnValue({})
      vi.spyOn(s3helpers, 'makeS3').mockReturnValue({})
      vi.spyOn(s3helpers, 'listS3Objects').mockResolvedValue([build])
      vi.spyOn(s3helpers, 'verifyZipFileExists').mockResolvedValue(undefined)
      vi.spyOn(moveBinaries.prompts, 'shouldCopy').mockResolvedValue(undefined)
      const copyS3 = vi.spyOn(s3helpers, 'copyS3').mockResolvedValue(undefined)

      await move([null, null, '--sha', sha, '--version', '3.3.0'])

      expect(copyS3).toHaveBeenCalledWith(`${build}cypress.zip`, 'desktop/3.3.0/darwin-x64/cypress.zip', 'cdn.cypress.io', 'application/zip', 'public-read', {}, { commit: sha })
    })

    it('fails without copying when copying is declined', async () => {
      const sha = '455046b928c861d4457b2ec5426a51de1fda74fd'

      vi.spyOn(uploadUtils, 'getValidPlatformArchs').mockReturnValue(['darwin-x64'])
      vi.spyOn(uploadUtils, 'getS3Credentials').mockReturnValue({})
      vi.spyOn(s3helpers, 'makeS3').mockReturnValue({})
      vi.spyOn(s3helpers, 'listS3Objects').mockResolvedValue([`beta/binary/3.3.0/darwin-x64/circle-develop-${sha}-102457/`])
      vi.spyOn(s3helpers, 'verifyZipFileExists').mockResolvedValue(undefined)
      vi.spyOn(moveBinaries.prompts, 'shouldCopy').mockRejectedValue(new Error('Copying canceled'))
      const copyS3 = vi.spyOn(s3helpers, 'copyS3').mockResolvedValue(undefined)

      await expect(move([null, null, '--sha', sha, '--version', '3.3.0'])).rejects.toThrow('Copying has been canceled')
      expect(copyS3).not.toHaveBeenCalled()
    })

    describe('when the version already has binaries', () => {
      const sha = '455046b928c861d4457b2ec5426a51de1fda74fd'
      const otherSha = 'ec36bf013224942f6198bf831d62af64b9b16cf5'
      let copyS3

      beforeEach(() => {
        vi.spyOn(uploadUtils, 'getValidPlatformArchs').mockReturnValue(['darwin-x64', 'linux-x64'])
        vi.spyOn(uploadUtils, 'getS3Credentials').mockReturnValue({})
        vi.spyOn(s3helpers, 'makeS3').mockReturnValue({})
        vi.spyOn(s3helpers, 'listS3Objects').mockImplementation(async (prefix) => [`${prefix}/circle-develop-${sha}-102457/`])
        vi.spyOn(s3helpers, 'verifyZipFileExists').mockResolvedValue(undefined)
        vi.spyOn(moveBinaries.prompts, 'shouldCopy').mockResolvedValue(undefined)
        copyS3 = vi.spyOn(s3helpers, 'copyS3').mockResolvedValue(undefined)
      })

      const existingOnLinux = (metadata) => {
        vi.spyOn(s3helpers, 'findUserMetadata').mockImplementation(async (bucket, key) => (key === 'desktop/3.3.0/linux-x64/cypress.zip' ? metadata : null))
      }

      it('copies nothing when one is from another commit', async () => {
        existingOnLinux({ commit: otherSha })

        await expect(move([null, null, '--sha', sha, '--version', '3.3.0'])).rejects.toThrow(`desktop/3.3.0/linux-x64/cypress.zip is from commit ${otherSha}`)
        expect(copyS3).not.toHaveBeenCalled()
        expect(uploadUtils.purgeDesktopAppAllPlatforms).not.toHaveBeenCalled()
      })

      it('copies nothing when one has no recorded commit', async () => {
        existingOnLinux({ checksum: 'a3f1c9e2', size: '209402916' })

        await expect(move([null, null, '--sha', sha, '--version', '3.3.0'])).rejects.toThrow('desktop/3.3.0/linux-x64/cypress.zip is from an unknown commit')
        expect(copyS3).not.toHaveBeenCalled()
      })

      it('copies again when they are from the same commit', async () => {
        existingOnLinux({ commit: sha })

        await move([null, null, '--sha', sha, '--version', '3.3.0'])

        expect(copyS3).toHaveBeenCalledTimes(2)
      })

      it('overwrites another commit\'s binaries with --replace', async () => {
        existingOnLinux({ commit: otherSha })

        await move([null, null, '--sha', sha, '--version', '3.3.0', '--replace'])

        expect(copyS3).toHaveBeenCalledTimes(2)
        expect(copyS3).toHaveBeenCalledWith(`beta/binary/3.3.0/linux-x64/circle-develop-${sha}-102457/cypress.zip`, 'desktop/3.3.0/linux-x64/cypress.zip', 'cdn.cypress.io', 'application/zip', 'public-read', {}, expect.objectContaining({ commit: sha }))
      })
    })
  })
})
