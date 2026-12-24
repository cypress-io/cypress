import { describe, it, expect } from 'vitest'

describe('getJustVersion', () => {
  const { getJustVersion } = require('../utils')

  it('returns semver if passed', () => {
    expect(getJustVersion('0.20.1')).toMatchSnapshot()
  })

  it('returns semver with tag if passed', () => {
    expect(getJustVersion('1.0.0-dev')).toMatchSnapshot()
  })

  it('returns name if starts with cypress', () => {
    expect(getJustVersion('cypress@dev')).toMatchSnapshot()
    expect(getJustVersion('cypress@alpha')).toMatchSnapshot()
    expect(getJustVersion('cypress@0.20.3')).toMatchSnapshot()
  })

  it('returns name if matches cypress', () => {
    expect(getJustVersion('cypress')).toMatchSnapshot()
  })

  it('extracts version from url', () => {
    const url = 'https://foo.com/npm/0.20.3/develop-sha-13992/cypress.tgz'
    const version = getJustVersion(url)

    expect({ url, version }).toMatchSnapshot()
  })

  it('extracts version with dev from url', () => {
    const url = 'https://foo.com/npm/0.20.3-dev/develop-sha-13992/cypress.tgz'
    const version = getJustVersion(url)

    expect({ url, version }).toMatchSnapshot()
  })

  it('for anything else returns the input', () => {
    const url = 'babababa'
    const version = getJustVersion(url)

    expect({ url, version }).toMatchSnapshot()
  })
})
