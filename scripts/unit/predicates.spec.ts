import { hasExtension, isCommitId, isObject, isSemver, isUnemptyString, isWebUrl } from '../predicates'

const sha = '47e98fa1d0b18867a74da91a719d0f1ae73fcbc7'
const betaBinaryUrl = `https://cdn.cypress.io/beta/binary/3.3.0/darwin-x64/circle-develop-${sha}-101843/cypress.zip`

describe('predicates', () => {
  describe('isUnemptyString', () => {
    it('accepts any non-empty string', () => {
      expect(isUnemptyString('cypress.zip')).toBe(true)
      expect(isUnemptyString(' ')).toBe(true)
    })

    it('rejects empty strings and other types', () => {
      expect(isUnemptyString('')).toBe(false)
      expect(isUnemptyString(undefined)).toBe(false)
      expect(isUnemptyString(42)).toBe(false)
    })
  })

  describe('isWebUrl', () => {
    it('accepts http and https URLs', () => {
      expect(isWebUrl('https://cdn.cypress.io')).toBe(true)
      expect(isWebUrl(betaBinaryUrl)).toBe(true)
      expect(isWebUrl('http://localhost:4444/__launchpad/graphql')).toBe(true)
    })

    it('rejects other protocols, unparseable URLs and npm specifiers', () => {
      expect(isWebUrl('ftp://cdn.cypress.io/cypress.zip')).toBe(false)
      expect(isWebUrl('http://')).toBe(false)
      expect(isWebUrl('cypress@15.2.0')).toBe(false)
      expect(isWebUrl(undefined)).toBe(false)
    })
  })

  describe('isSemver', () => {
    it('accepts a plain major.minor.patch version', () => {
      expect(isSemver('15.2.0')).toBe(true)
      expect(isSemver('3.3.0')).toBe(true)
    })

    it('rejects prefixes, pre-releases, build metadata and partial versions', () => {
      expect(isSemver('v15.2.0')).toBe(false)
      expect(isSemver('=15.2.0')).toBe(false)
      expect(isSemver('15.2.0-beta.1')).toBe(false)
      expect(isSemver('15.2.0+build.7')).toBe(false)
      expect(isSemver('15.2')).toBe(false)
      expect(isSemver(' 15.2.0')).toBe(false)
      expect(isSemver(undefined)).toBe(false)
    })
  })

  describe('hasExtension', () => {
    it('matches the extension with or without its leading dot', () => {
      expect(hasExtension('zip', 'cypress.zip')).toBe(true)
      expect(hasExtension('.zip', 'build/cypress.zip')).toBe(true)
    })

    it('requires a literal dot and a name before the extension', () => {
      expect(hasExtension('zip', 'cypresszip')).toBe(false)
      expect(hasExtension('zip', '.zip')).toBe(false)
      expect(hasExtension('zip', 'cypress.zip.tmp')).toBe(false)
    })

    it('matches nothing for an empty extension', () => {
      expect(hasExtension('', 'build/cypress.')).toBe(false)
      expect(hasExtension('', 'build/cypress')).toBe(false)
    })

    it('rejects a missing filename', () => {
      expect(hasExtension('zip', '')).toBe(false)
      expect(hasExtension('zip', undefined)).toBe(false)
    })
  })

  describe('isCommitId', () => {
    it('accepts a full lowercase SHA-1', () => {
      expect(isCommitId(sha)).toBe(true)
    })

    it('rejects short, upper-case and non-string values', () => {
      expect(isCommitId(sha.slice(0, 7))).toBe(false)
      expect(isCommitId(sha.toUpperCase())).toBe(false)
      expect(isCommitId(undefined)).toBe(false)
    })
  })

  describe('isObject', () => {
    it('accepts plain objects', () => {
      expect(isObject({ sha })).toBe(true)
    })

    it('rejects arrays, null, dates and primitives', () => {
      expect(isObject([sha])).toBe(false)
      expect(isObject(null)).toBe(false)
      expect(isObject(new Date())).toBe(false)
      expect(isObject(sha)).toBe(false)
    })
  })
})
