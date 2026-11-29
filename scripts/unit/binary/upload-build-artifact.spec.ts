import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const hasha = require('hasha')
const fs = require('fs')

const {
  getCDN,
  getUploadDirForPlatform,
  getUploadPath,
  uploadArtifactToS3,
} = require('../../binary/upload-build-artifact')
const upload = require('../../binary/upload')
const uploadUtils = require('../../binary/util/upload')
const { s3helpers } = require('../../binary/s3-api')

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

  describe('.uploadArtifactToS3', () => {
    let toS3
    let formHashFromEnvironment
    let getUploadNameByOsAndArch
    let saveUrl

    beforeEach(function () {
      vi.spyOn(hasha, 'fromFileSync').mockReturnValue('checksum')
      vi.spyOn(fs, 'statSync').mockReturnValue('size')
      vi.spyOn(s3helpers, 'makeS3').mockReturnValue('size')
      vi.spyOn(s3helpers, 'setUserMetadata').mockReturnValue(undefined)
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

      const args = ['--file', 'my.zip', '--type', 'binary', '--version', '1.0.0']

      const uploaded = uploadArtifactToS3(args)

      expect(formHashFromEnvironment).toHaveBeenCalledOnce()
      expect(getUploadNameByOsAndArch).toHaveBeenCalledOnce()

      expect(toS3).toHaveBeenCalledOnce()
      expect(toS3.mock.lastCall).toHaveLength(1)
      expect(toS3.mock.lastCall[0]).toHaveProperty('file', 'my.zip')
      expect(toS3.mock.lastCall[0]).toHaveProperty('uploadPath', 'beta/binary/1.0.0/darwin-x64/hash/cypress.zip')

      expect(saveUrl).toHaveBeenCalledOnce()
      expect(saveUrl.mock.lastCall).toHaveLength(1)
      expect(saveUrl.mock.lastCall[0]).toBe('binary-url.json')

      // lets the upload chain finish before afterEach restores the stubs it calls
      await uploaded
    })

    it('uploads npm-package to s3 and saves url to json', async () => {
      formHashFromEnvironment.mockReturnValue('hash')
      getUploadNameByOsAndArch.mockReturnValue('darwin-x64')
      toS3.mockResolvedValue(true)

      const args = ['--file', 'my.zip', '--type', 'npm-package', '--version', '1.0.0']

      const uploaded = uploadArtifactToS3(args)

      expect(formHashFromEnvironment).toHaveBeenCalledOnce()
      expect(getUploadNameByOsAndArch).toHaveBeenCalledOnce()

      expect(toS3).toHaveBeenCalledOnce()
      expect(toS3.mock.lastCall).toHaveLength(1)
      expect(toS3.mock.lastCall[0]).toHaveProperty('file', 'my.zip')
      expect(toS3.mock.lastCall[0]).toHaveProperty('uploadPath', 'beta/npm/1.0.0/darwin-x64/hash/cypress.tgz')

      expect(saveUrl).toHaveBeenCalledOnce()
      expect(saveUrl.mock.lastCall).toHaveLength(1)
      expect(saveUrl.mock.lastCall[0]).toBe('npm-package-url.json')

      await uploaded
    })
  })
})
