import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import path from 'path'

const fs = require('fs').promises
const { verifyMochaResults } = require('../verify-mocha-results')

describe('verify-mocha-results', () => {
  const reportsPath = '/tmp/cypress/junit'
  const reportPath = path.join(reportsPath, 'report.xml')
  let reportsPathExists: boolean
  let report: string | undefined

  beforeEach(() => {
    reportsPathExists = true
    report = undefined

    vi.spyOn(fs, 'readFile').mockImplementation(async (p) => p === reportPath ? report : undefined)
    vi.spyOn(fs, 'access').mockImplementation(async (p) => {
      if (p === reportsPath && !reportsPathExists) {
        throw new Error()
      }
    })

    vi.spyOn(fs, 'readdir').mockImplementation(async (p) => p === reportsPath ? ['report.xml'] : undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('exits normally when report directory does not exist', async () => {
    reportsPathExists = false

    await verifyMochaResults({ expectedResultCount: 0 })
  })

  it('does not fail with normal report', async () => {
    report = '<testsuites name="foo" time="1" tests="10" failures="0">'

    await verifyMochaResults({ expectedResultCount: 0 })
  })

  it('checks for non-passing tests and fails when found', async () => {
    report = '<testsuites name="foo" time="1" tests="10" failures="3">'

    await expect(verifyMochaResults({ expectedResultCount: 0 })).rejects.toThrow('Expected the number of failures to be equal to 0')
  })

  it('checks for 0 tests run and fails when found', async () => {
    report = '<testsuites name="foo" time="1" tests="0" failures="0">'

    await expect(verifyMochaResults({ expectedResultCount: 0 })).rejects.toThrow('Expected the total number of tests to be >0')
  })

  it('checks if the expectedResultCount matches and fails when different', async () => {
    report = '<testsuites name="foo" time="1" tests="10" failures="0">'

    await expect(verifyMochaResults({ expectedResultCount: 2 })).rejects.toThrow('Expected 2 reports, but found 1 instead. Verify that all tests ran as expected.')
  })
})
