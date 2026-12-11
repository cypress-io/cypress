import { describe, it, expect, beforeEach, afterEach } from 'vitest'

const { _checkCanaries } = require('../circle-env.mts')

describe('circle-env', () => {
  const cachedEnv = { ...process.env }

  afterEach(() => {
    process.env = cachedEnv
  })

  beforeEach(() => {
    process.env = { CI: 'true' }
  })

  describe('with missing canaries', () => {
    describe('internal PR', () => {
      it('fails when neither canary is set', () => {
        expect(() => _checkCanaries({ isContributorPR: false })).toThrow('Missing MAIN_CANARY')
      })

      it('fails when only MAIN_CANARY is set', () => {
        process.env.MAIN_CANARY = 'true'

        expect(() => _checkCanaries({ isContributorPR: false })).toThrow('Missing CONTEXT_CANARY')
      })

      it('fails when only CONTEXT_CANARY is set', () => {
        process.env.CONTEXT_CANARY = 'true'

        expect(() => _checkCanaries({ isContributorPR: false })).toThrow('Missing MAIN_CANARY')
      })
    })

    describe('contributor PR', () => {
      it('fails when MAIN_CANARY is set', () => {
        process.env.MAIN_CANARY = 'true'

        expect(() => _checkCanaries({ isContributorPR: true })).toThrow('MAIN_CANARY should not be present in a contributor PR.')
      })

      it('fails when CONTEXT_CANARY is set', () => {
        process.env.CONTEXT_CANARY = 'true'

        expect(() => _checkCanaries({ isContributorPR: true })).toThrow('CONTEXT_CANARY should not be present in a contributor PR.')
      })
    })
  })

  it('passes with canaries', () => {
    process.env.MAIN_CANARY = 'true'
    process.env.CONTEXT_CANARY = 'true'

    _checkCanaries({ isContributorPR: false })
  })

  it('passes for contributor PR', () => {
    _checkCanaries({ isContributorPR: true })
  })
})
