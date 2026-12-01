import { describe, it, expect } from 'vitest'

describe('upload util', () => {
  const upload = require('../../../binary/util/upload')

  describe('isValidPlatformArch', () => {
    const { isValidPlatformArch } = upload

    it('checks given strings', () => {
      const valid = upload.validPlatformArchs
      const invalid = ['darwin', 'win32', 'windows', 'linux', 'linux64']

      expect({
        name: isValidPlatformArch.name,
        behavior: [...valid, ...invalid].map((given) => ({ given, expect: isValidPlatformArch(given) })),
      }).toMatchSnapshot()
    })
  })
})
