import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const fs = require('fs')
const path = require('path')

const {
  getCDN,
  getUploadDirForPlatform,
  getUploadPath,
  setChecksum,
  uploadArtifactToS3,
} = require('../../binary/upload-build-artifact')
const upload = require('../../binary/upload')
const uploadUtils = require('../../binary/util/upload')
const { s3helpers } = require('../../binary/s3-api')

const artifactPath = path.join(__dirname, 'fixtures', 'build-artifact.txt')

describe('upload-release-artifact', () => {
  describe('.getCDN', () => {
    it('returns CDN s3 url', () => {
      const uploadUrl = 'dir/path/file'
      const result = getCDN(uploadUrl)

      expect(result).toBe('https://cdn.cypress.io/dir/path/file')
    })
  })

  describe('.getUploadDirForPlatform', () => {
    it('returns folder for given version and platform', () => {
      const options = {
        uploadFolder: 'binary',
        platformArch: 'darwin-x64',
        version: '3.3.0',
      }
      const result = getUploadDirForPlatform(options)

      expect(result).toBe('beta/binary/3.3.0/darwin-x64')
    })
  })

  describe('.getUploadPath', () => {
    it('returns s3 upload path', () => {
      const options = {
        uploadFolder: 'binary',
        platformArch: 'darwin-x64',
        version: '3.3.0',
        hash: 'hash',
        uploadFileName: 'file',
      }
      const result = getUploadPath(options)

      expect(result).toBe('beta/binary/3.3.0/darwin-x64/hash/file')
    })
  })

  describe('.setChecksum', () => {
    const s3Client = { config: { region: 'us-east-1' } }
    let setUserMetadata

    beforeEach(function () {
      vi.spyOn(uploadUtils, 'getS3Credentials').mockReturnValue({ bucket: 'beta' })
      vi.spyOn(s3helpers, 'makeS3').mockReturnValue(s3Client)
      setUserMetadata = vi.spyOn(s3helpers, 'setUserMetadata').mockReturnValue(undefined)
    })

    afterEach(function () {
      vi.restoreAllMocks()
    })

    it('stores the lowercase hex SHA-512 digest and size of the file as S3 metadata', async () => {
      await setChecksum(artifactPath, 'beta/binary/1.0.0/linux-x64/hash/cypress.zip')

      expect(setUserMetadata).toHaveBeenCalledOnce()
      expect(setUserMetadata).toHaveBeenCalledWith(
        'cdn.cypress.io',
        'beta/binary/1.0.0/linux-x64/hash/cypress.zip',
        {
          checksum: '12e267f0f9508f626f8b808bf57e9a4a6c98f3466ec36c9cd0e331781525b5966f8e237f62d0050c2be5a507efbf71b22288079e1d2ccab62a267ae810330fb0',
          size: '40',
        },
        'application/zip',
        'public-read',
        s3Client,
      )
    })
  })

  describe('.uploadArtifactToS3', () => {
    let toS3
    let formHashFromEnvironment
    let getUploadNameByOsAndArch
    let saveUrl
    let setUserMetadata

    beforeEach(function () {
      vi.spyOn(fs, 'statSync').mockReturnValue('size')
      vi.spyOn(s3helpers, 'makeS3').mockReturnValue('size')
      setUserMetadata = vi.spyOn(s3helpers, 'setUserMetadata').mockReturnValue(undefined)
      toS3 = vi.spyOn(upload, 'toS3').mockReturnValue(undefined)
      formHashFromEnvironment = vi.spyOn(uploadUtils, 'formHashFromEnvironment').mockReturnValue(undefined)
      vi.spyOn(uploadUtils, 'getS3Credentials').mockReturnValue({ bucket: 'beta' })
      getUploadNameByOsAndArch = vi.spyOn(uploadUtils, 'getUploadNameByOsAndArch').mockReturnValue(undefined)
      saveUrl = vi.spyOn(uploadUtils, 'saveUrl').mockReturnValue(undefined)
    })

    afterEach(function () {
      vi.restoreAllMocks()
    })

    it('throws error if type argument is missing', () => {
      expect(() => uploadArtifactToS3()).toThrow(/specify which upload type you'd like to upload/)
    })

    it('throws error if type argument is not binary or npm-package', () => {
      expect(() => uploadArtifactToS3(['--type', 'npm'])).toThrow(/specify which upload type you'd like to upload/)
    })

    it('throws error if version argument is missing', () => {
      expect(() => uploadArtifactToS3(['--type', 'binary'])).toThrow(/invalid version/)
    })

    it('throws error if version argument is not a semver', () => {
      expect(() => uploadArtifactToS3(['--type', 'npm-package', '--version', '.1'])).toThrow(/invalid version/)
    })

    it('throws error if not ran in CircleCI to generate unique hash', () => {
      formHashFromEnvironment.mockImplementation(() => {
        throw new Error()
      })

      expect(() => uploadArtifactToS3(['--type', 'npm-package', '--version', '1.0.0'])).toThrow()
    })

    it('does not call s3 methods and returns url when --dry-run is passed', async () => {
      formHashFromEnvironment.mockReturnValue('hash')
      getUploadNameByOsAndArch.mockReturnValue('darwin-x64')

      const binaryArgs = ['--file', 'my.zip', '--type', 'binary', '--version', '1.0.0', '--dry-run', 'true']

      const binaryUrl = await uploadArtifactToS3(binaryArgs)

      expect(formHashFromEnvironment).toHaveBeenCalledOnce()
      expect(getUploadNameByOsAndArch).toHaveBeenCalledOnce()
      expect(toS3).not.toHaveBeenCalled()
      expect(binaryUrl).toBe('https://cdn.cypress.io/beta/binary/1.0.0/darwin-x64/hash/cypress.zip')

      const packageArgs = ['--file', 'cypress.tgz', '--type', 'npm-package', '--version', '1.0.0', '--dry-run', 'true']

      const packageUrl = await uploadArtifactToS3(packageArgs)

      expect(formHashFromEnvironment).toHaveBeenCalledTimes(2)
      expect(getUploadNameByOsAndArch).toHaveBeenCalledTimes(2)
      expect(toS3).not.toHaveBeenCalled()
      expect(packageUrl).toBe('https://cdn.cypress.io/beta/npm/1.0.0/darwin-x64/hash/cypress.tgz')
    })

    it('uploads binary to s3 and saves url to json', async () => {
      formHashFromEnvironment.mockReturnValue('hash')
      getUploadNameByOsAndArch.mockReturnValue('darwin-x64')
      toS3.mockResolvedValue(true)

      const args = ['--file', artifactPath, '--type', 'binary', '--version', '1.0.0']

      await uploadArtifactToS3(args)

      expect(formHashFromEnvironment).toHaveBeenCalledOnce()
      expect(getUploadNameByOsAndArch).toHaveBeenCalledOnce()

      expect(toS3).toHaveBeenCalledOnce()
      expect(toS3.mock.lastCall).toHaveLength(1)
      expect(toS3.mock.lastCall[0]).toHaveProperty('file', artifactPath)
      expect(toS3.mock.lastCall[0]).toHaveProperty('uploadPath', 'beta/binary/1.0.0/darwin-x64/hash/cypress.zip')

      expect(setUserMetadata).toHaveBeenCalledOnce()
      expect(setUserMetadata.mock.lastCall.slice(0, 2)).toStrictEqual(['cdn.cypress.io', 'beta/binary/1.0.0/darwin-x64/hash/cypress.zip'])

      expect(saveUrl).toHaveBeenCalledOnce()
      expect(saveUrl.mock.lastCall).toHaveLength(1)
      expect(saveUrl.mock.lastCall[0]).toBe('binary-url.json')
    })

    it('uploads npm-package to s3 and saves url to json', async () => {
      formHashFromEnvironment.mockReturnValue('hash')
      getUploadNameByOsAndArch.mockReturnValue('darwin-x64')
      toS3.mockResolvedValue(true)

      const args = ['--file', artifactPath, '--type', 'npm-package', '--version', '1.0.0']

      await uploadArtifactToS3(args)

      expect(formHashFromEnvironment).toHaveBeenCalledOnce()
      expect(getUploadNameByOsAndArch).toHaveBeenCalledOnce()

      expect(toS3).toHaveBeenCalledOnce()
      expect(toS3.mock.lastCall).toHaveLength(1)
      expect(toS3.mock.lastCall[0]).toHaveProperty('file', artifactPath)
      expect(toS3.mock.lastCall[0]).toHaveProperty('uploadPath', 'beta/npm/1.0.0/darwin-x64/hash/cypress.tgz')

      expect(setUserMetadata).toHaveBeenCalledOnce()
      expect(setUserMetadata.mock.lastCall.slice(0, 2)).toStrictEqual(['cdn.cypress.io', 'beta/npm/1.0.0/darwin-x64/hash/cypress.tgz'])

      expect(saveUrl).toHaveBeenCalledOnce()
      expect(saveUrl.mock.lastCall).toHaveLength(1)
      expect(saveUrl.mock.lastCall[0]).toBe('npm-package-url.json')
    })
  })
})
