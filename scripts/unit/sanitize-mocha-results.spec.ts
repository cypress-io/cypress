import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import path from 'path'

const fs = require('fs').promises
const { sanitizeMochaResults } = require('../sanitize-mocha-results')

describe('sanitize-mocha-results', () => {
  const cachedEnv = { ...process.env }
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
    process.env = cachedEnv
  })

  it('exits normally when report directory does not exist', async () => {
    reportsPathExists = false

    await sanitizeMochaResults()
  })

  it('checks for protected env and passes when not found', async () => {
    process.env = { somekey: 'someval' }

    report = '<testsuites name="foo" time="1" tests="10" failures="0">'

    await sanitizeMochaResults()
  })

  it('checks for protected env and removes results when found', async () => {
    process.env = { somekey: 'someval' }
    const spy = vi.spyOn(fs, 'rm').mockResolvedValue(undefined)

    report = '<testsuites name="foo" time="1" tests="10" failures="0">someval'

    await expect(sanitizeMochaResults()).rejects.toThrow('Report contained the value of somekey, which is a CI environment variable. This means that a failing test is exposing environment variables. Test reports will not be persisted for this job.')
    expect(spy).toHaveBeenCalledExactlyOnceWith(reportsPath, { recursive: true, force: true })
  })

  it('checks for allowlisted env and passes when found', async () => {
    process.env = { nodejs_version: 'someval' }

    report = '<testsuites name="foo" time="1" tests="10" failures="0">someval'

    await sanitizeMochaResults()
  })

  // The run header prints the Cypress version, which CI builds as the next release
  it('passes when the report contains the NEXT_VERSION a run header printed', async () => {
    process.env = { NEXT_VERSION: '16.6.0' }

    report = '<testsuites name="foo" time="1" tests="10" failures="0"><system-out>│ Cypress:    16.6.0</system-out>'

    await sanitizeMochaResults()
  })

  it('checks for protected env and passes when value is a boolean', async () => {
    process.env = { somekey: 'true' }

    report = '<testsuites name="foo" time="1" tests="10" failures="0">true'

    await sanitizeMochaResults()
  })

  it('checks for protected env and passes when value is less than four characters', async () => {
    process.env = { somekey: 'abc' }

    report = '<testsuites name="foo" time="1" tests="10" failures="0">abc'

    await sanitizeMochaResults()
  })
})
