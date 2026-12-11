import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import _ from 'lodash'
import path from 'path'

const semanticReleasePullRequest = `
[semantic-release] › ℹ  Running semantic-release version 17.1.1
[semantic-release] › ✔  Loaded plugin "verifyConditions" from "@semantic-release/changelog"
[semantic-release] › ✔  Loaded plugin "verifyConditions" from "@semantic-release/git"
[semantic-release] › ✔  Loaded plugin "verifyConditions" from "@semantic-release/npm"
[semantic-release] › ✔  Loaded plugin "prepare" from "@semantic-release/changelog"
[semantic-release] › ✔  Loaded plugin "prepare" from "@semantic-release/git"
[semantic-release] › ✔  Loaded plugin "prepare" from "@semantic-release/npm"
[semantic-release] › ✔  Loaded plugin "publish" from "@semantic-release/npm"
[semantic-release] › ✔  Loaded plugin "addChannel" from "@semantic-release/npm"
[semantic-release] › ℹ  This run was triggered by a pull request and therefore a new version won't be published.
`

const semanticReleaseNoUpdate = (version) => {
  return `
[semantic-release] › ℹ  Running semantic-release version 17.1.1
[semantic-release] › ✔  Loaded plugin "verifyConditions" from "@semantic-release/npm"
[semantic-release] › ✔  Loaded plugin "prepare" from "@semantic-release/npm"
[semantic-release] › ✔  Loaded plugin "publish" from "@semantic-release/npm"
[semantic-release] › ✔  Loaded plugin "addChannel" from "@semantic-release/npm"
[semantic-release] › ⚠  Run automated release from branch develop on repository https://github.com/cypress-io/cypress.git in dry-run mode
[semantic-release] › ✔  Allowed to push to the Git repository
[semantic-release] › ℹ  Start step "verifyConditions" of plugin "@semantic-release/npm"
[semantic-release] [@semantic-release/npm] › ℹ  Verify authentication for registry https://registry.npmjs.org/
[semantic-release] [@semantic-release/npm] › ℹ  Reading npm config from /cypress/npm/package/.npmrc
[semantic-release] › ✔  Completed step "verifyConditions" of plugin "@semantic-release/npm"
[semantic-release] › ℹ  Found git tag @cypress/package-v${version} associated with version ${version} on branch develop
[semantic-release] › ℹ  Found 1 commits since last release
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] [[Function: semantic-release-monorepo]] › ℹ  Found 0 commits for package @cypress/package since last release
[semantic-release] [[Function: semantic-release-monorepo]] › ℹ  Analysis of 0 commits complete: no release
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  There are no relevant changes, so no new version is released.
`
}

const semanticReleaseUpdate = (oldVersion, newVersion) => {
  return `
[semantic-release] › ℹ  Running semantic-release version 17.1.1
[semantic-release] › ✔  Loaded plugin "verifyConditions" from "@semantic-release/npm"
[semantic-release] › ✔  Loaded plugin "prepare" from "@semantic-release/npm"
[semantic-release] › ✔  Loaded plugin "publish" from "@semantic-release/npm"
[semantic-release] › ✔  Loaded plugin "addChannel" from "@semantic-release/npm"
[semantic-release] › ⚠  Run automated release from branch develop on repository https://github.com/cypress-io/cypress.git in dry-run mode
[semantic-release] › ✔  Allowed to push to the Git repository
[semantic-release] › ℹ  Start step "verifyConditions" of plugin "@semantic-release/npm"
[semantic-release] [@semantic-release/npm] › ℹ  Verify authentication for registry https://registry.npmjs.org/
[semantic-release] [@semantic-release/npm] › ℹ  Reading npm config from /cypress/npm/package/.npmrc
[semantic-release] › ✔  Completed step "verifyConditions" of plugin "@semantic-release/npm"
[semantic-release] › ℹ  Found git tag @cypress/package-v${oldVersion} associated with version ${oldVersion} on branch develop
[semantic-release] › ℹ  Found 2 commits since last release
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] [[Function: semantic-release-monorepo]] › ℹ  Found 1 commits for package @cypress/package since last release
[semantic-release] [[Function: semantic-release-monorepo]] › ℹ  Analyzing commit: fix: bug
[semantic-release] [[Function: semantic-release-monorepo]] › ℹ  The release type for the commit is patch
[semantic-release] [[Function: semantic-release-monorepo]] › ℹ  Analysis of 1 commits complete: patch release
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  The next release version is ${newVersion}
[semantic-release] › ℹ  Start step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] [[Function: semantic-release-monorepo]] › ℹ  Found 1 commits for package @cypress/package since last release
[semantic-release] › ✔  Completed step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ⚠  Skip step "prepare" of plugin "@semantic-release/npm" in dry-run mode
[semantic-release] › ⚠  Skip @cypress/package-v${newVersion} tag creation in dry-run mode
[semantic-release] › ⚠  Skip step "publish" of plugin "@semantic-release/npm" in dry-run mode
[semantic-release] › ⚠  Skip step "success" of plugin "[Function: semantic-release-monorepo]" in dry-run mode
[semantic-release] › ⚠  Skip step "success" of plugin "[Function: semantic-release-monorepo]" in dry-run mode
[semantic-release] › ⚠  Skip step "success" of plugin "[Function: semantic-release-monorepo]" in dry-run mode
[semantic-release] › ⚠  Skip step "success" of plugin "[Function: semantic-release-monorepo]" in dry-run mode
[semantic-release] › ⚠  Skip step "success" of plugin "[Function: semantic-release-monorepo]" in dry-run mode
[semantic-release] › ⚠  Skip step "success" of plugin "[Function: semantic-release-monorepo]" in dry-run mode
[semantic-release] › ⚠  Skip step "success" of plugin "[Function: semantic-release-monorepo]" in dry-run mode
[semantic-release] › ⚠  Skip step "success" of plugin "[Function: semantic-release-monorepo]" in dry-run mode
[semantic-release] › ⚠  Skip step "success" of plugin "[Function: semantic-release-monorepo]" in dry-run mode
[semantic-release] › ⚠  Skip step "success" of plugin "[Function: semantic-release-monorepo]" in dry-run mode
[semantic-release] › ✔  Published release ${newVersion} on default channel
[semantic-release] › ℹ  Release note for version ${newVersion}:
# @cypress/package-v${newVersion} (https://github.com/cypress-io/cypress/compare/@cypress/package-v${oldVersion}...@cypress/package-v${newVersion}) (2020-01-01)

### Bug Fixes

    * bug (abcdef1 (https://github.com/cypress-io/cypress/commit/...))
`
}

const semanticReleaseNew = () => {
  return `
[semantic-release] › ℹ  Running semantic-release version 17.1.1
[semantic-release] › ✔  Loaded plugin "verifyConditions" from "@semantic-release/npm"
[semantic-release] › ✔  Loaded plugin "prepare" from "@semantic-release/npm"
[semantic-release] › ✔  Loaded plugin "publish" from "@semantic-release/npm"
[semantic-release] › ✔  Loaded plugin "addChannel" from "@semantic-release/npm"
[semantic-release] › ⚠  Run automated release from branch develop on repository https://github.com/cypress-io/cypress.git in dry-run mode
[semantic-release] › ✔  Allowed to push to the Git repository
[semantic-release] › ℹ  Start step "verifyConditions" of plugin "@semantic-release/npm"
[semantic-release] [@semantic-release/npm] › ℹ  Verify authentication for registry https://registry.npmjs.org/
[semantic-release] [@semantic-release/npm] › ℹ  Reading npm config from /cypress/npm/package/.npmrc
[semantic-release] › ✔  Completed step "verifyConditions" of plugin "@semantic-release/npm"
[semantic-release] › ℹ  No git tag version found on branch develop
[semantic-release] › ℹ  No previous release found, retrieving all commits
[semantic-release] › ℹ  Found 100 commits since last release
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] [[Function: semantic-release-monorepo]] › ℹ  Found 1 commits for package @cypress/package since last release
[semantic-release] [[Function: semantic-release-monorepo]] › ℹ  Analyzing commit: feat: new
[semantic-release] [[Function: semantic-release-monorepo]] › ℹ  The release type for the commit is minor
[semantic-release] [[Function: semantic-release-monorepo]] › ℹ  Analysis of 1 commits complete: minor release
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "analyzeCommits" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  There is no previous release, the next release version is 1.0.0
[semantic-release] › ℹ  Start step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] [[Function: semantic-release-monorepo]] › ℹ  Found 1 commits for package @cypress/package since last release
[semantic-release] › ✔  Completed step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ℹ  Start step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ✔  Completed step "generateNotes" of plugin "[Function: semantic-release-monorepo]"
[semantic-release] › ⚠  Skip step "prepare" of plugin "@semantic-release/npm" in dry-run mode
[semantic-release] › ⚠  Skip @cypress/package-v1.0.0 tag creation in dry-run mode
[semantic-release] › ⚠  Skip step "publish" of plugin "@semantic-release/npm" in dry-run mode
[semantic-release] › ⚠  Skip step "success" of plugin "[Function: semantic-release-monorepo]" in dry-run mode
[semantic-release] › ⚠  Skip step "success" of plugin "[Function: semantic-release-monorepo]" in dry-run mode
[semantic-release] › ⚠  Skip step "success" of plugin "[Function: semantic-release-monorepo]" in dry-run mode
[semantic-release] › ⚠  Skip step "success" of plugin "[Function: semantic-release-monorepo]" in dry-run mode
[semantic-release] › ⚠  Skip step "success" of plugin "[Function: semantic-release-monorepo]" in dry-run mode
[semantic-release] › ⚠  Skip step "success" of plugin "[Function: semantic-release-monorepo]" in dry-run mode
[semantic-release] › ⚠  Skip step "success" of plugin "[Function: semantic-release-monorepo]" in dry-run mode
[semantic-release] › ⚠  Skip step "success" of plugin "[Function: semantic-release-monorepo]" in dry-run mode
[semantic-release] › ⚠  Skip step "success" of plugin "[Function: semantic-release-monorepo]" in dry-run mode
[semantic-release] › ⚠  Skip step "success" of plugin "[Function: semantic-release-monorepo]" in dry-run mode
[semantic-release] › ✔  Published release 1.0.0 on default channel
[semantic-release] › ℹ  Release note for version 1.0.0:
# @cypress/package-v1.0.0 (2020-01-01)

### Features

    * new (abcdef1 (https://github.com/cypress-io/cypress/commit/...))
`
}

describe('semantic release', () => {
  let parseSemanticReleaseOutput
  let releasePackages
  let execaStub

  const npmReleasePath = require.resolve('../npm-release')
  const execaPath = require.resolve('execa', { paths: [path.dirname(npmReleasePath)] })
  let originalExecaModule

  const releaseArgs = (name) => ['lerna', 'exec', '--scope', name, '--', 'npx', '--no-install', 'semantic-release']

  const failReleaseOf = (...names) => {
    execaStub.mockImplementation((command, args) => {
      const failing = names.find((name) => command === 'npx' && _.isEqual(args, releaseArgs(name)))

      if (failing) {
        throw { stack: `could not release ${failing}` }
      }

      return { stdout: 'the stdout' }
    })
  }

  beforeEach(() => {
    execaStub = vi.fn(() => ({ stdout: 'the stdout' }))

    originalExecaModule = require.cache[execaPath]
    // Safe because require() only reads `exports` from a cache entry
    require.cache[execaPath] = { exports: execaStub } as NodeModule
    delete require.cache[npmReleasePath]

    const npmRelease = require('../npm-release')

    parseSemanticReleaseOutput = npmRelease.parseSemanticReleaseOutput
    releasePackages = npmRelease.releasePackages
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()

    require.cache[execaPath] = originalExecaModule
    delete require.cache[npmReleasePath]
  })

  describe('#parseSemanticReleaseOutput', () => {
    it('ends with no output if triggered by a pull request', () => {
      const { currentVersion, nextVersion } = parseSemanticReleaseOutput(semanticReleasePullRequest)

      expect(currentVersion).toBeUndefined()
      expect(nextVersion).toBeUndefined()
    })

    describe('parses old version number when there are no updates', () => {
      it('works with standard version number', () => {
        const version = '1.2.3'

        const { currentVersion, nextVersion } = parseSemanticReleaseOutput(semanticReleaseNoUpdate(version))

        expect(currentVersion).toBe(version)
        expect(nextVersion).toBeUndefined()
      })

      it('works with version 0.x.x', () => {
        const version = '0.0.1'

        const { currentVersion, nextVersion } = parseSemanticReleaseOutput(semanticReleaseNoUpdate(version))

        expect(currentVersion).toBe(version)
        expect(nextVersion).toBeUndefined()
      })

      it('works with postfix alpha/beta version', () => {
        const version = '0.1.2-alpha1.2'

        const { currentVersion, nextVersion } = parseSemanticReleaseOutput(semanticReleaseNoUpdate(version))

        expect(currentVersion).toBe(version)
        expect(nextVersion).toBeUndefined()
      })

      it('does not work with non-semver version', () => {
        const version = 'abc'

        const { currentVersion, nextVersion } = parseSemanticReleaseOutput(semanticReleaseNoUpdate(version))

        expect(currentVersion).toBeUndefined()
        expect(nextVersion).toBeUndefined()
      })
    })

    describe('parses new version number when there are updates', () => {
      it('works with standard version numbers', () => {
        const oldVersion = '1.2.3'
        const newVersion = '1.2.4'

        const { currentVersion, nextVersion } = parseSemanticReleaseOutput(semanticReleaseUpdate(oldVersion, newVersion))

        expect(currentVersion).toBe(oldVersion)
        expect(nextVersion).toBe(newVersion)
      })

      it('works with 0.x.x version numbers', () => {
        const oldVersion = '0.0.1'
        const newVersion = '0.1.0'

        const { currentVersion, nextVersion } = parseSemanticReleaseOutput(semanticReleaseUpdate(oldVersion, newVersion))

        expect(currentVersion).toBe(oldVersion)
        expect(nextVersion).toBe(newVersion)
      })

      it('works with 0.x.x -> 1.0.0 version numbers', () => {
        const oldVersion = '0.2.4'
        const newVersion = '1.0.0'

        const { currentVersion, nextVersion } = parseSemanticReleaseOutput(semanticReleaseUpdate(oldVersion, newVersion))

        expect(currentVersion).toBe(oldVersion)
        expect(nextVersion).toBe(newVersion)
      })

      it('works with postfix alpha/beta versions', () => {
        const oldVersion = '0.2.4-alpha'
        const newVersion = '0.3.0-beta'

        const { currentVersion, nextVersion } = parseSemanticReleaseOutput(semanticReleaseUpdate(oldVersion, newVersion))

        expect(currentVersion).toBe(oldVersion)
        expect(nextVersion).toBe(newVersion)
      })

      it('works with postfix alpha/beta version -> 1.0.0', () => {
        const oldVersion = '0.2.4-alpha'
        const newVersion = '1.0.0'

        const { currentVersion, nextVersion } = parseSemanticReleaseOutput(semanticReleaseUpdate(oldVersion, newVersion))

        expect(currentVersion).toBe(oldVersion)
        expect(nextVersion).toBe(newVersion)
      })
    })

    describe('parses new version number when there are no existing releases', () => {
      it('reports next version as 1.0.0', () => {
        const { currentVersion, nextVersion } = parseSemanticReleaseOutput(semanticReleaseNew())

        expect(currentVersion).toBeUndefined()
        expect(nextVersion).toBe('1.0.0')
      })
    })
  })

  describe('#releasePackages', () => {
    it('runs semantic release on each package', async () => {
      await releasePackages(['package-1', 'package-2'])

      expect(execaStub).toHaveBeenCalledTimes(2)
      expect(execaStub).toHaveBeenCalledWith(
        'npx',
        ['lerna', 'exec', '--scope', 'package-1', '--', 'npx', '--no-install', 'semantic-release'],
        {
          env: expect.objectContaining({ NPM_CONFIG_WORKSPACES_UPDATE: false }),
          extendEnv: false,
        },
      )
    })

    it('runs semantic release without the package.json fields yarn exports', async () => {
      vi.stubEnv('npm_package_keywords_2', 'cypress')
      vi.stubEnv('npm_package_name', 'cypress')
      vi.stubEnv('CIRCLE_BRANCH', 'develop')

      await releasePackages(['@cypress/react'])

      const { env } = execaStub.mock.calls[0][2]

      expect(env).not.toHaveProperty('npm_package_keywords_2')
      expect(env).not.toHaveProperty('npm_package_name')
      expect(env).toHaveProperty('CIRCLE_BRANCH', 'develop')
    })

    it('logs successfully released packages', async () => {
      vi.spyOn(console, 'log')

      await releasePackages(['package-1', 'package-2'])

      expect(console.log).toHaveBeenCalledWith('Released package-1 successfully:')
      expect(console.log).toHaveBeenCalledWith('Released package-2 successfully:')
      expect(console.log).toHaveBeenCalledWith('the stdout')
    })

    it('failures of one package release do not prevent subsequent package releases', async () => {
      failReleaseOf('package-1')

      await releasePackages(['package-1', 'package-2'])

      expect(execaStub).toHaveBeenCalledTimes(2)
      expect(execaStub).toHaveBeenCalledWith(
        'npx',
        ['lerna', 'exec', '--scope', 'package-2', '--', 'npx', '--no-install', 'semantic-release'],
        expect.anything(),
      )
    })

    it('logs packages that failed to release', async () => {
      vi.spyOn(console, 'log')

      failReleaseOf('package-1')

      await releasePackages(['package-1', 'package-2'])

      expect(console.log).toHaveBeenCalledWith('Releasing package-1 failed:')
      expect(console.log).toHaveBeenCalledWith('could not release package-1')
      expect(console.log).toHaveBeenCalledWith('Released package-2 successfully:')
      expect(console.log).toHaveBeenCalledWith('the stdout')
    })

    it('logs success when all release succeed', async () => {
      vi.spyOn(console, 'log')

      await releasePackages(['package-1', 'package-2'])

      expect(console.log).toHaveBeenCalledWith('\nAll packages released successfully')
    })

    it('logs failure when one or more releases fail', async () => {
      vi.spyOn(console, 'log')

      failReleaseOf('package-1', 'package-3')

      await releasePackages(['package-1', 'package-2', 'package-3'])

      expect(console.log).toHaveBeenCalledWith(`
The following packages failed to release:
- package-1
- package-3`)
    })

    it('returns 0 when all releases succeed', async () => {
      const result = await releasePackages(['package-1', 'package-2'])

      expect(result).toBe(0)
    })

    it('returns number of failures when one or more releases fail', async () => {
      failReleaseOf('package-1', 'package-3')

      const result = await releasePackages(['package-1', 'package-2', 'package-3'])

      expect(result).toBe(2)
    })
  })
})
