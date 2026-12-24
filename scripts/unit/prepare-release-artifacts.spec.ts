import { describe, it, expect } from 'vitest'
import shelljs from 'shelljs'

// Vitest's env sanitizer drops the YARN_WRAP_OUTPUT=false that an outer `yarn` run sets,
// which would add yarn's version header and timed "Done in" footer to the output
const env = { ...process.env, YARN_WRAP_OUTPUT: 'false' }

describe('prepare-release-artifacts', () => {
  it('runs expected commands', { timeout: 10_000 }, () => {
    const { stdout } = shelljs.exec('yarn prepare-release-artifacts --dry-run --sha 57d0a85108fad6f77b39db88b8a7d8a3bfdb51a2 --version 1.2.3', { env })

    expect(stdout).toMatchSnapshot()
  })

  it('looks up the npm package under --branch', { timeout: 10_000 }, () => {
    const { stdout } = shelljs.exec('yarn prepare-release-artifacts --dry-run --sha 57d0a85108fad6f77b39db88b8a7d8a3bfdb51a2 --version 1.2.3 --branch v15', { env })

    expect(stdout).toMatchSnapshot()
  })
})
