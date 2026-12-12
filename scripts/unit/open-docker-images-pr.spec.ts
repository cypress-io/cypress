import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { envFileFor, getEnvValue, isNewer, latestEdgeFromPackages, planUpdates, pointBranchAt, prBody, setEnvValue } from '../open-docker-images-pr.mts'

const fixture = (name: string) => readFileSync(path.join(__dirname, '__fixtures__', name), 'utf8')

// factory/.env from cypress-docker-images master, as of the Cypress 16.5.0 release.
const factoryEnv = fixture('docker-images-factory.env')

describe('open-docker-images-pr', () => {
  it('picks the env file for the release branch', () => {
    expect(envFileFor('develop')).toBe('factory/.env')
    expect(envFileFor('v15')).toBe('factory/maintenance/15.env')
    expect(() => envFileFor('release/16.6.0')).toThrow('Releases come from develop or vN, not release/16.6.0')
  })

  it('reads and replaces quoted values without touching the rest of the file', () => {
    expect(getEnvValue(factoryEnv, 'CHROME_VERSION')).toBe('158.0.8127.88-1')
    expect(getEnvValue(factoryEnv, 'NODE_VERSION')).toBe('${FACTORY_DEFAULT_NODE_VERSION}')

    const updated = setEnvValue(factoryEnv, 'CYPRESS_VERSION', '16.5.1')

    expect(getEnvValue(updated, 'CYPRESS_VERSION')).toBe('16.5.1')
    expect(updated.replace('CYPRESS_VERSION=\'16.5.1\'', 'CYPRESS_VERSION=\'16.5.0\'')).toBe(factoryEnv)
    expect(() => setEnvValue(factoryEnv, 'SAFARI_VERSION', '26.0')).toThrow('SAFARI_VERSION is not set in the env file')
  })

  it('compares versions segment by segment, including Debian revisions', () => {
    expect(isNewer('158.0.8127.107-1', '158.0.8127.88-1')).toBe(true)
    expect(isNewer('161.0.1', '161.0')).toBe(true)
    expect(isNewer('161.0', '161.0')).toBe(false)
    expect(isNewer('158.0.4370.45-1', '158.0.4370.61-1')).toBe(false)
  })

  it('finds the newest stable Edge in an unsorted apt index', () => {
    // A trimmed copy of packages.microsoft.com's Edge index, which also lists beta, dev and canary.
    expect(latestEdgeFromPackages(fixture('edge-Packages'))).toBe('158.0.4370.61-1')
  })

  it('bumps only pins that a newer download exists for', () => {
    const { updates, unchanged } = planUpdates(factoryEnv, '16.5.1', [
      { key: 'CHROME_VERSION', version: '158.0.8127.107-1' },
      { key: 'FIREFOX_VERSION', version: null, note: '161.0.1 has no Linux build yet' },
      { key: 'EDGE_VERSION', version: '158.0.4370.45-1' },
      { key: 'GECKODRIVER_VERSION', version: '0.36.0' },
    ])

    expect(updates).toEqual([
      { key: 'CYPRESS_VERSION', from: '16.5.0', to: '16.5.1' },
      { key: 'CHROME_VERSION', from: '158.0.8127.88-1', to: '158.0.8127.107-1' },
    ])

    expect(unchanged).toEqual([
      { key: 'FIREFOX_VERSION', pinned: '161.0', note: '161.0.1 has no Linux build yet' },
      { key: 'EDGE_VERSION', pinned: '158.0.4370.45-1', note: undefined },
      { key: 'GECKODRIVER_VERSION', pinned: '0.37.1', note: undefined },
    ])
  })

  it('has nothing to do when the release is already pinned', () => {
    expect(planUpdates(factoryEnv, '16.5.0', []).updates).toEqual([])
  })

  it('describes a maintenance PR without the browser tables', () => {
    const body = prBody('factory/maintenance/15.env', '15.21.3', [{ key: 'CYPRESS_VERSION', from: '15.21.2', to: '15.21.3' }], [])

    expect(body).toContain('| `CYPRESS_VERSION` | 15.21.2 | 15.21.3 |')
    expect(body).toContain('`factory/maintenance/15.env` pins the browsers this major was released with')
    expect(body).not.toContain('FACTORY_VERSION')
  })

  it('moves a branch an earlier run left behind instead of failing', async () => {
    const calls: string[] = []
    const github = async (path: string, init?: RequestInit) => {
      calls.push(`${init?.method} ${path} ${init?.body}`)

      if (init?.method === 'POST') {
        throw new Error('POST git/refs returned 422: {"message":"Reference already exists","status":"422"}')
      }
    }

    await pointBranchAt(github, 'cypress-16.5.1-release-prep', '3f8a2c1d9e7b6a5f4e3d2c1b0a9f8e7d6c5b4a39')

    expect(calls).toEqual([
      'POST git/refs {"ref":"refs/heads/cypress-16.5.1-release-prep","sha":"3f8a2c1d9e7b6a5f4e3d2c1b0a9f8e7d6c5b4a39"}',
      'PATCH git/refs/heads/cypress-16.5.1-release-prep {"sha":"3f8a2c1d9e7b6a5f4e3d2c1b0a9f8e7d6c5b4a39","force":true}',
    ])

    await expect(pointBranchAt(async () => {
      throw new Error('POST git/refs returned 403: {"message":"Resource not accessible by integration"}')
    }, 'cypress-16.5.1-release-prep', '3f8a2c1d9e7b6a5f4e3d2c1b0a9f8e7d6c5b4a39')).rejects.toThrow('403')
  })
})
