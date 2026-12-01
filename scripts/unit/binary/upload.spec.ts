import { describe, it, expect } from 'vitest'

describe('upload', () => {
  const upload = require('../../binary/upload')

  describe('getRemoteManifest', () => {
    it('returns object with download urls for each platform', () => {
      const folder = 'desktop'
      const version = '3.3.0'
      const manifest = upload.getRemoteManifest(folder, version)

      expect(manifest).toMatchSnapshot('test runner manifest')
    })
  })

  describe('getUploadVersionFolder', () => {
    it('returns folder', () => {
      const aws = {
        folder: 'desktop',
      }
      const folder = upload.getUploadVersionFolder(aws, '3.3.0')

      expect(folder).toBe('desktop/3.3.0')
    })
  })
})
