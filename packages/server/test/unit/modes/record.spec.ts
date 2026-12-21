import _ from 'lodash'
import Debug from 'debug'
import os from 'os'
import path from 'path'
import fs from 'fs-extra'
import { Console } from 'node:console'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import * as errors from '../../../lib/errors'
import api from '../../../lib/cloud/api'
import exception from '../../../lib/cloud/exception'
import commitInfo from '../../../lib/util/commit-info'
import recordMode from '../../../lib/modes/record'
import * as ciProvider from '../../../lib/util/ci_provider'
import * as capture from '../../../lib/capture'
import { ProtocolSpecSnapshot } from '../../../lib/cloud/protocol'

const { mockSendFile, mockWriteToTerminal } = vi.hoisted(() => {
  return {
    mockSendFile: vi.fn(),
    mockWriteToTerminal: vi.fn(),
  }
})

vi.mock('../../../lib/cloud/upload/send_file', () => ({ sendFile: mockSendFile }))

vi.mock('../../../lib/capture', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/capture')>()

  return { ...actual, writeToTerminal: mockWriteToTerminal }
})

const debug = Debug('test')
const initialEnv = _.clone(process.env)

// sinon's calledWith matches leading arguments only
const callsStartingWith = (mock: Mock, ...args: unknown[]) => {
  return mock.mock.calls.filter((call) => _.isEqual(call.slice(0, args.length), args))
}

// NOTE: the majority of the logic of record_spec is
// tested as an e2e/record_spec
describe('lib/modes/record', () => {
  beforeEach(() => {
    vi.spyOn(api, 'sendPreflight').mockImplementation(async () => {
      api.setPreflightResult({ encrypt: false })
    })
  })

  afterEach(() => {
    api.resetPreflightResult({ encrypt: false })
    vi.restoreAllMocks()
  })

  // QUESTION: why are these tests here when
  // this is a module... ?
  describe('.getCommitFromGitOrCi', () => {
    const gitCommit = {
      branch: null,
    }

    beforeEach(() => {
      delete process.env.CIRCLE_BRANCH
      delete process.env.TRAVIS_BRANCH
      delete process.env.BUILDKITE_BRANCH
      delete process.env.CI_BRANCH
      delete process.env.CIRCLECI
      delete process.env.TRAVIS
      delete process.env.BUILDKITE
      delete process.env.CI_NAME
      delete process.env.APPVEYOR
      delete process.env.APPVEYOR_REPO_BRANCH
    })

    afterEach(() => {
      process.env = initialEnv
    })

    it('gets branch from process.env.CIRCLE_BRANCH', () => {
      process.env.CIRCLECI = '1'
      process.env.CIRCLE_BRANCH = 'bem/circle'
      process.env.TRAVIS_BRANCH = 'bem/travis'
      process.env.CI_BRANCH = 'bem/ci'

      const commit = recordMode.getCommitFromGitOrCi(gitCommit)

      debug(commit)

      expect(commit.branch).toBe('bem/circle')
    })

    it('gets branch from process.env.TRAVIS_BRANCH', () => {
      process.env.TRAVIS = '1'
      process.env.TRAVIS_BRANCH = 'bem/travis'
      process.env.CI_BRANCH = 'bem/ci'

      const commit = recordMode.getCommitFromGitOrCi(gitCommit)

      debug(commit)

      expect(commit.branch).toBe('bem/travis')
    })

    it('gets branch from process.env.BUILDKITE_BRANCH', () => {
      process.env.BUILDKITE = '1'
      process.env.BUILDKITE_BRANCH = 'bem/buildkite'
      process.env.CI_BRANCH = 'bem/ci'

      const commit = recordMode.getCommitFromGitOrCi(gitCommit)

      debug(commit)

      expect(commit.branch).toBe('bem/buildkite')
    })

    it('gets branch from process.env.APPVEYOR_REPO_BRANCH for AppVeyor', () => {
      process.env.APPVEYOR = '1'
      process.env.APPVEYOR_REPO_BRANCH = 'bem/app'

      const commit = recordMode.getCommitFromGitOrCi(gitCommit)

      debug(commit)

      expect(commit.branch).toBe('bem/app')
    })

    it('gets branch from git', () => {
      // this is tested inside @cypress/commit-info
    })
  })

  describe('.createRunAndRecordSpecs', () => {
    describe('commit information from commitInfo', () => {
      const commitData = {
        branch: 'my-branch-221',
        message: 'best commit ever',
        email: 'user@company.com',
        author: 'Agent Smith',
        sha: '0123456',
        timestamp: null,
        remote: 'remote repo',
      }

      beforeEach(() => {
        // Stub commitInfo to return test data
        // Note: The actual env var fallback/override behavior is tested in commit-info_spec.ts
        // This test verifies that record module correctly uses values from commitInfo.commitInfo()
        vi.spyOn(commitInfo, 'commitInfo').mockResolvedValue(commitData)
      })

      afterEach(() => {
        vi.restoreAllMocks()
      })

      it('calls api.createRun with commit information from commitInfo', () => {
        const createRun = vi.spyOn(api, 'createRun').mockResolvedValue(undefined)
        const runAllSpecs = vi.fn()

        return recordMode.createRunAndRecordSpecs({
          key: 'foo',
          sys: {},
          browser: {},
          runAllSpecs,
        })
        .then(() => {
          expect(runAllSpecs).toHaveBeenCalledWith({ parallel: false })
          expect(createRun).toHaveBeenCalledTimes(1)
          expect(createRun.mock.calls[0]).toHaveLength(1)
          const { commit } = createRun.mock.calls[0][0]

          debug('git is %o', commit)

          expect(commit).toStrictEqual({
            sha: commitData.sha,
            branch: commitData.branch,
            authorName: commitData.author,
            authorEmail: commitData.email,
            message: commitData.message,
            remoteOrigin: commitData.remote,
            defaultBranch: null,
          })
        })
      })
    })

    describe('with CI info', () => {
      const specs = [
        { relative: 'path/to/spec/a' },
        { relative: 'path/to/spec/b' },
      ]

      let commitDefaults

      beforeEach(() => {
        vi.spyOn(ciProvider, 'provider').mockReturnValue('circle')
        vi.spyOn(ciProvider, 'ciParams').mockReturnValue({ foo: 'bar' })

        commitDefaults = {
          branch: 'master',
          author: 'brian',
          email: 'brian@cypress.io',
          message: 'such hax',
          sha: 'sha-123',
          remote: 'https://github.com/foo/bar.git',
        }

        vi.spyOn(commitInfo, 'commitInfo').mockResolvedValue(commitDefaults)
        vi.spyOn(ciProvider, 'commitDefaults').mockReturnValue({
          sha: commitDefaults.sha,
          branch: commitDefaults.branch,
          authorName: commitDefaults.author,
          authorEmail: commitDefaults.email,
          message: commitDefaults.message,
          remoteOrigin: commitDefaults.remote,
        })

        vi.spyOn(api, 'createRun').mockResolvedValue({
          runId: 'run-id',
        })

        vi.spyOn(api, 'createInstance').mockResolvedValue({
          instanceId: 'instance-id',
        })
      })

      it('calls api.createRun with the right args and updates the current run id', async () => {
        const key = 'recordKey'
        const projectId = 'pId123'
        const specPattern = ['spec/pattern1', 'spec/pattern2']
        const projectRoot = 'project/root'
        const ciBuildId = 'ciId123'
        const parallel = null
        const group = null
        const runAllSpecs = vi.fn()
        const sys = {
          osCpus: 1,
          osName: 2,
          osMemory: 3,
          osVersion: 4,
        }
        const browser = {
          displayName: 'chrome',
          version: '59',
          family: 'chromium',
        }
        const tag = 'nightly,develop'
        const testingType = 'e2e'
        const autoCancelAfterFailures = 4
        const project = {
          setOnTestsReceived: vi.fn(),
        }
        const ctx = {
          actions: {
            currentRecording: {
              startRun: vi.fn(),
              startInstance: vi.fn(),
            },
          },
        }

        await recordMode.createRunAndRecordSpecs({
          key,
          sys,
          specs,
          group,
          browser,
          parallel,
          ciBuildId,
          projectId,
          projectRoot,
          specPattern,
          runAllSpecs,
          tag,
          testingType,
          autoCancelAfterFailures,
          project,
          ctx,
        })

        expect(ctx.actions.currentRecording.startRun).toHaveBeenCalledWith('run-id')
        expect(commitInfo.commitInfo).toHaveBeenCalledWith(projectRoot)

        expect(api.createRun).toHaveBeenCalledWith({
          projectRoot,
          group,
          parallel,
          projectId,
          ciBuildId,
          recordKey: key,
          testingType,
          specPattern: 'spec/pattern1,spec/pattern2',
          specs: ['path/to/spec/a', 'path/to/spec/b'],
          platform: {
            osCpus: 1,
            osName: 2,
            osMemory: 3,
            osVersion: 4,
            browserName: 'chrome',
            browserVersion: '59',
            browserFamily: 'chromium',
          },
          ci: {
            params: {
              foo: 'bar',
            },
            provider: 'circle',
          },
          commit: {
            authorEmail: 'brian@cypress.io',
            authorName: 'brian',
            branch: 'master',
            message: 'such hax',
            remoteOrigin: 'https://github.com/foo/bar.git',
            sha: 'sha-123',
          },
          tags: ['nightly', 'develop'],
          autoCancelAfterFailures: 4,
          project,
        })

        expect(runAllSpecs).toHaveBeenCalled()

        const beforeSpecRun = runAllSpecs.mock.calls[0][0].beforeSpecRun

        await beforeSpecRun()

        expect(api.createInstance).toHaveBeenCalledWith('run-id', expect.objectContaining({
          platform: expect.objectContaining({
            browserFamily: 'chromium',
            browserName: 'chrome',
            browserVersion: '59',
          }),
        }))

        expect(ctx.actions.currentRecording.startInstance).toHaveBeenCalledWith('instance-id')
      })

      it('passes browser.family as platform.browserFamily for non-chromium browsers', async () => {
        const runAllSpecs = vi.fn()
        const sys = { osCpus: 1, osName: 'linux', osMemory: 8, osVersion: '1' }
        const browser = {
          displayName: 'firefox',
          version: '120',
          family: 'firefox',
        }
        const project = { setOnTestsReceived: vi.fn() }
        const ctx = {
          actions: {
            currentRecording: { startRun: vi.fn(), startInstance: vi.fn() },
          },
        }

        await recordMode.createRunAndRecordSpecs({
          key: 'k',
          sys,
          specs,
          browser,
          projectRoot: 'root',
          specPattern: ['a'],
          runAllSpecs,
          testingType: 'e2e',
          project,
          ctx,
        })

        expect(api.createRun).toHaveBeenCalledWith(expect.objectContaining({
          platform: expect.objectContaining({
            browserFamily: 'firefox',
            browserName: 'firefox',
            browserVersion: '120',
          }),
        }))
      })
    })
  })

  describe('.updateInstanceStdout', () => {
    let options

    beforeEach(() => {
      vi.spyOn(api, 'updateInstanceStdout').mockImplementation(() => undefined as any)

      options = {
        runId: 'run-id-123',
        instanceId: 'id-123',
        captured: {
          toString () {
            return 'foobarbaz\n'
          },
        },
      }
    })

    it('calls api.updateInstanceStdout', () => {
      vi.mocked(api.updateInstanceStdout).mockResolvedValue(undefined)

      return recordMode.updateInstanceStdout(options)
      .then(() => {
        expect(api.updateInstanceStdout).toHaveBeenCalledWith({
          runId: 'run-id-123',
          instanceId: 'id-123',
          stdout: 'foobarbaz\n',
        })
      })
    })

    it('does not create exception when statusCode is 503', () => {
      const err = new Error('foo')

      err.statusCode = 503

      vi.mocked(api.updateInstanceStdout).mockRejectedValue(err)
      vi.spyOn(exception, 'create')

      const options = {
        instanceId: 'id-123',
        captured: { toString () {
          return 'foobarbaz\n'
        } },
      }

      return recordMode.updateInstanceStdout(options)
      .then(() => {
        expect(exception.create).not.toHaveBeenCalled()
      })
    })
  })

  describe('.createInstance', () => {
    let options

    beforeEach(() => {
      vi.spyOn(api, 'createInstance').mockImplementation(() => undefined as any)

      options = {
        runId: 'run-123',
        groupId: 'group-123',
        machineId: 'machine-123',
        platform: {},
        spec: { relative: 'cypress/e2e/app_spec.cy.js' },
      }
    })

    it('calls api.createInstance', () => {
      vi.mocked(api.createInstance).mockResolvedValue(undefined)

      return recordMode.createInstance(options)
      .then(() => {
        expect(api.createInstance).toHaveBeenCalledWith('run-123', {
          groupId: 'group-123',
          machineId: 'machine-123',
          platform: {},
          spec: 'cypress/e2e/app_spec.cy.js',
        })
      })
    })

    it('errors when statusCode is 503', async () => {
      const err = new Error('foo')

      err.statusCode = 503

      vi.mocked(api.createInstance).mockRejectedValue(err)

      vi.spyOn(errors, 'get')

      await expect(recordMode.createInstance({
        runId: 'run-123',
        groupId: 'group-123',
        machineId: 'machine-123',
        platform: {},
        spec: { relative: 'cypress/e2e/app_spec.cy.js' },
      })).rejects.toThrow()

      expect(callsStartingWith(vi.mocked(errors.get), 'CLOUD_CANNOT_PROCEED_IN_SERIAL')).not.toHaveLength(0)
    })
  })

  describe('.createRun', () => {
    beforeEach(() => {
      vi.spyOn(api, 'createRun').mockImplementation(() => undefined as any)
      vi.spyOn(ciProvider, 'ciParams').mockReturnValue({})
      vi.spyOn(ciProvider, 'provider').mockReturnValue('')
      vi.spyOn(ciProvider, 'commitDefaults').mockReturnValue({})
    })

    // https://github.com/cypress-io/cypress/issues/14571
    it('handles non-string key', async () => {
      const err = new Error('Invalid Record Key')

      err.statusCode = 401

      vi.mocked(api.createRun).mockRejectedValue(err)

      vi.spyOn(errors, 'throwErr')
      await expect(recordMode.createRun({
        git: {},
        recordKey: true, // instead of a string
      })).rejects.toThrow()

      expect(callsStartingWith(vi.mocked(errors.throwErr), 'CLOUD_RECORD_KEY_NOT_VALID', 'undefined')).not.toHaveLength(0)
    })
  })

  describe('background artifact uploads', () => {
    const runId = '9c3f2a71-4b8e-4d16-a5f0-7e2b9d4c1a68'
    const specFiles = [
      { relative: 'cypress/e2e/login.cy.ts', relativeToCommonRoot: 'login.cy.ts', name: 'login.cy.ts', instanceId: 'b7a1f3e2-5c4d-4e8f-9a6b-2d1c0e9f8a71' },
      { relative: 'cypress/e2e/checkout.cy.ts', relativeToCommonRoot: 'checkout.cy.ts', name: 'checkout.cy.ts', instanceId: 'c4e9d2a8-7f1b-4c3e-8d5a-6b0f2e1a9c37' },
      { relative: 'cypress/e2e/search.cy.ts', relativeToCommonRoot: 'search.cy.ts', name: 'search.cy.ts', instanceId: 'd2b8e4f1-9a3c-4f7d-b6e2-1c5a8f0d3e94' },
    ]
    const lastClaimInstanceId = 'e8f1a3c5-2d7b-4e9a-8c6f-4b0d2e7a1f53'
    const videosFolder = path.join(os.tmpdir(), 'cypress-record-spec-videos')
    const videoPath = (spec: typeof specFiles[number]) => path.join(videosFolder, `${spec.relativeToCommonRoot}.mp4`)
    const videoUploadUrl = (instanceId: string) => `https://cloud.example.com/videos/${instanceId}.mp4?x-amz-signature=7d2e9a`

    // Cloud requests in the order they started, e.g. `POST /instances/<id>/results`
    let requests: string[]
    let stdoutByInstance: Record<string, string>
    let reportsByInstance: Record<string, any>
    let uploads: Map<string, { resolve: () => void, reject: (err: Error) => void }>
    let protocolSnapshots: (ProtocolSpecSnapshot | undefined)[]

    const deferUpload = (url: string) => {
      return new Promise<void>((resolve, reject) => uploads.set(url, { resolve, reject }))
    }

    const waitForUpload = async (url: string) => {
      await vi.waitFor(() => {
        if (!uploads.has(url)) {
          throw new Error(`${url} has not started`)
        }
      })

      return uploads.get(url)!
    }

    const flushPromises = () => new Promise((resolve) => setImmediate(resolve))

    beforeEach(async () => {
      requests = []
      stdoutByInstance = {}
      reportsByInstance = {}
      uploads = new Map()
      protocolSnapshots = []
      mockWriteToTerminal.mockReset()
      mockSendFile.mockReset()
      mockSendFile.mockImplementation((filePath: string, url: string) => {
        requests.push(`PUT ${url}`)

        return deferUpload(url)
      })

      vi.stubGlobal('console', new Console({ stdout: process.stdout, stderr: process.stderr }))

      await Promise.all(specFiles.map((spec) => fs.outputFile(videoPath(spec), 'ftypisom')))

      vi.spyOn(commitInfo, 'commitInfo').mockResolvedValue({
        branch: 'feature/faster-uploads',
        message: 'speed up spec boundaries',
        email: 'avery.chen@example.com',
        author: 'Avery Chen',
        sha: '3f9a1c7e2b8d4f6a0c5e9b1d7a3f8c2e6b4d0a91',
        timestamp: null,
        remote: 'https://github.com/example/storefront.git',
      })

      vi.spyOn(api, 'createRun').mockResolvedValue({ runId, machineId: 'machine-4f2a', groupId: 'group-linux-electron', runUrl: 'https://cloud.example.com/runs/42' } as any)

      const unclaimed = specFiles.map((spec) => spec.relative)

      vi.spyOn(api, 'createInstance').mockImplementation(async () => {
        const next = unclaimed.shift()
        const spec = specFiles.find((file) => file.relative === next)

        requests.push(`POST /runs/${runId}/instances -> ${spec?.instanceId ?? 'none'}`)

        return {
          spec: spec?.relative ?? null,
          instanceId: spec?.instanceId ?? lastClaimInstanceId,
          claimedInstances: specFiles.length - unclaimed.length,
          totalInstances: specFiles.length,
        } as any
      })

      vi.spyOn(api, 'postInstanceResults').mockImplementation(async ({ instanceId }) => {
        requests.push(`POST /instances/${instanceId}/results`)

        return { videoUploadUrl: videoUploadUrl(instanceId), screenshotUploadUrls: [] } as any
      })

      vi.spyOn(api, 'updateInstanceArtifacts').mockImplementation(async ({ instanceId }, report) => {
        requests.push(`PUT /instances/${instanceId}/artifacts`)
        reportsByInstance[instanceId] = report

        return undefined as any
      })

      vi.spyOn(api, 'updateInstanceStdout').mockImplementation(async ({ instanceId, stdout }) => {
        requests.push(`PUT /instances/${instanceId}/stdout`)
        stdoutByInstance[instanceId] = stdout

        return undefined as any
      })
    })

    afterEach(async () => {
      capture.restore()
      vi.unstubAllGlobals()
      await fs.remove(videosFolder)
    })

    // Mirrors the claim -> run -> afterSpecRun loop in run.ts. `duringSpec`
    // runs while the claimed spec "runs", after its header is printed.
    const record = (options: { specCount: number, duringSpec?: (index: number) => Promise<void>, snapshotSpec?: () => ProtocolSpecSnapshot | undefined }) => {
      const project = {
        setOnTestsReceived: vi.fn(),
        protocolManager: {
          snapshotSpec: options.snapshotSpec ?? (() => protocolSnapshots.shift()),
        },
      }

      let runningAfterSpecRun: Promise<void> | undefined

      const runAllSpecs = vi.fn(async ({ beforeSpecRun, afterSpecRun, afterAllSpecsRun }) => {
        try {
          for (let index = 0; index < options.specCount; index++) {
            const { spec } = await beforeSpecRun()
            const specFile = specFiles.find((file) => file.relative === spec)!

            process.stdout.write(`  Running:  ${specFile.relativeToCommonRoot}\n`)
            await options.duringSpec?.(index)

            runningAfterSpecRun = afterSpecRun(specFile, { stats: { tests: 1 }, tests: [], video: videoPath(specFile), screenshots: [] }, {})
            await runningAfterSpecRun
          }

          await beforeSpecRun()
        } finally {
          await afterAllSpecsRun()
        }
      })

      const done = recordMode.createRunAndRecordSpecs({
        key: '8b1e6f2c-3a9d-4c7e-b5f0-2d8a4e1c9b73',
        projectId: 'nu7bh6',
        sys: { osName: 'linux' },
        browser: { displayName: 'Electron', version: '138', family: 'chromium' },
        specs: specFiles,
        runAllSpecs,
        project,
        quiet: false,
        ctx: { actions: { currentRecording: { startRun: vi.fn(), startInstance: vi.fn() } } },
      })

      return { done, afterSpecRun: () => runningAfterSpecRun }
    }

    const indexOf = (request: string) => {
      const i = requests.indexOf(request)

      expect(i, `${request} was sent`).toBeGreaterThanOrEqual(0)

      return i
    }

    it('claims spec N+1 once POST /results of spec N returns, while spec N\'s uploads are still running', async () => {
      const [login, checkout] = specFiles
      let claimedCheckoutBeforeLoginUploaded = false

      const { done } = record({
        specCount: 2,
        duringSpec: async (index) => {
          if (index === 1) {
            claimedCheckoutBeforeLoginUploaded = uploads.has(videoUploadUrl(login.instanceId)) && !requests.includes(`PUT /instances/${login.instanceId}/artifacts`)

            ;(await waitForUpload(videoUploadUrl(login.instanceId))).resolve()
          }
        },
      })

      ;(await waitForUpload(videoUploadUrl(checkout.instanceId))).resolve()
      await done

      expect(claimedCheckoutBeforeLoginUploaded).toBe(true)
      expect(indexOf(`POST /instances/${login.instanceId}/results`)).toBeLessThan(indexOf(`POST /runs/${runId}/instances -> ${checkout.instanceId}`))
      expect(indexOf(`POST /runs/${runId}/instances -> ${checkout.instanceId}`)).toBeLessThan(indexOf(`PUT /instances/${login.instanceId}/artifacts`))

      for (const { instanceId } of [login, checkout]) {
        expect(indexOf(`POST /instances/${instanceId}/results`)).toBeLessThan(indexOf(`PUT ${videoUploadUrl(instanceId)}`))
        expect(indexOf(`PUT ${videoUploadUrl(instanceId)}`)).toBeLessThan(indexOf(`PUT /instances/${instanceId}/artifacts`))
        expect(indexOf(`PUT /instances/${instanceId}/artifacts`)).toBeLessThan(indexOf(`PUT /instances/${instanceId}/stdout`))
        expect(reportsByInstance[instanceId].video).toMatchObject({ success: true })
      }
    })

    it('puts spec N\'s upload results in spec N\'s stdout, not in spec N+1\'s, and prints them at the next spec boundary', async () => {
      const [login, checkout] = specFiles

      const { done } = record({
        specCount: 2,
        duringSpec: async (index) => {
          if (index === 1) {
            ;(await waitForUpload(videoUploadUrl(login.instanceId))).resolve()
            await vi.waitFor(() => expect(stdoutByInstance[login.instanceId]).toBeDefined())
            // spec N+1 keeps printing after spec N's job has finished
            process.stdout.write('  checkout flow\n')
          }
        },
      })

      ;(await waitForUpload(videoUploadUrl(checkout.instanceId))).resolve()
      await done

      const loginStdout = stdoutByInstance[login.instanceId]
      const checkoutStdout = stdoutByInstance[checkout.instanceId]

      expect(loginStdout).toContain('Running:  login.cy.ts')
      expect(loginStdout).toContain('(Uploading Cloud Artifacts)')
      expect(loginStdout).toContain('Uploaded Cloud Artifacts: login.cy.ts')
      expect(loginStdout).toMatch(/Video - Done Uploading/)
      expect(loginStdout.indexOf('(Uploading Cloud Artifacts)')).toBeLessThan(loginStdout.indexOf('Uploaded Cloud Artifacts: login.cy.ts'))
      expect(loginStdout).not.toContain('checkout')
      expect(loginStdout).not.toContain('Uploading Cloud Artifacts: .')

      expect(checkoutStdout).toContain('Running:  checkout.cy.ts')
      expect(checkoutStdout).toContain('checkout flow')
      expect(checkoutStdout).toContain('Uploaded Cloud Artifacts: checkout.cy.ts')
      expect(checkoutStdout).not.toContain('login')
      expect(checkoutStdout.match(/\(Uploading Cloud Artifacts\)/g)).toHaveLength(1)

      const terminal = mockWriteToTerminal.mock.calls.map(([text]) => text)

      expect(terminal).toHaveLength(2)
      expect(terminal[0]).toContain('Uploaded Cloud Artifacts: login.cy.ts')
      expect(terminal[1]).toContain('Uploaded Cloud Artifacts: checkout.cy.ts')
    })

    it('keeps a failed upload with spec N and still sends spec N\'s artifacts report and stdout', async () => {
      const [login, checkout] = specFiles

      const { done } = record({
        specCount: 2,
        duringSpec: async (index) => {
          if (index === 1) {
            ;(await waitForUpload(videoUploadUrl(login.instanceId))).reject(new Error('socket hang up'))
          }
        },
      })

      ;(await waitForUpload(videoUploadUrl(checkout.instanceId))).resolve()
      await done

      expect(reportsByInstance[login.instanceId].video).toMatchObject({ success: false, error: 'socket hang up' })
      expect(reportsByInstance[checkout.instanceId].video).toMatchObject({ success: true })
      expect(stdoutByInstance[login.instanceId]).toMatch(/Video - Failed Uploading .* - socket hang up/)
      expect(stdoutByInstance[checkout.instanceId]).not.toContain('socket hang up')
      expect(indexOf(`PUT /instances/${login.instanceId}/artifacts`)).toBeLessThan(indexOf(`PUT /instances/${login.instanceId}/stdout`))
    })

    it('reports spec N\'s fatal Test Replay error with spec N only', async () => {
      const [login, checkout] = specFiles
      const fatalError = new Error('Target page, context or browser has been closed')

      protocolSnapshots = [
        new ProtocolSpecSnapshot({
          errorReportMeta: { runId, instanceId: login.instanceId, captureHash: 'mjl9xRolwjdsF69oLsnGXMOA0UZ8EAU_6hU-TqMZMgE' },
          canUpload: true,
          archivePath: path.join(os.tmpdir(), 'cypress', 'protocol', `${login.instanceId}.tar`),
          errors: [{ fatal: true, error: fatalError, captureMethod: 'afterSpec' }],
        }),
        new ProtocolSpecSnapshot({
          errorReportMeta: { runId, instanceId: checkout.instanceId, captureHash: 'mjl9xRolwjdsF69oLsnGXMOA0UZ8EAU_6hU-TqMZMgE' },
          canUpload: false,
          errors: [],
        }),
      ]

      const { done } = record({
        specCount: 2,
        duringSpec: async (index) => {
          if (index === 1) {
            ;(await waitForUpload(videoUploadUrl(login.instanceId))).resolve()
          }
        },
      })

      ;(await waitForUpload(videoUploadUrl(checkout.instanceId))).resolve()
      await done

      expect(reportsByInstance[login.instanceId].protocol).toMatchObject({
        success: false,
        error: 'Failed to upload Test Replay: Target page, context or browser has been closed',
      })

      expect(reportsByInstance[checkout.instanceId].protocol).toBeUndefined()
      expect(stdoutByInstance[login.instanceId]).toContain('Test Replay - Failed Capturing - Target page, context or browser has been closed')
      expect(stdoutByInstance[checkout.instanceId]).not.toContain('Target page')
    })

    it('still sends spec N\'s stdout and fails afterSpecRun when preparing its uploads throws', async () => {
      const [login, checkout] = specFiles
      const prepareError = new Error('SQLITE_MISUSE: database is not open')

      const { done } = record({
        specCount: 2,
        snapshotSpec: () => {
          throw prepareError
        },
      })

      await expect(done).rejects.toBe(prepareError)

      expect(stdoutByInstance[login.instanceId]).toContain('Running:  login.cy.ts')
      expect(requests).toEqual([
        `POST /runs/${runId}/instances -> ${login.instanceId}`,
        `POST /instances/${login.instanceId}/results`,
        `PUT /instances/${login.instanceId}/stdout`,
      ])

      expect(requests).not.toContain(`POST /runs/${runId}/instances -> ${checkout.instanceId}`)
    })

    it('runs at most 2 upload jobs at once, and waits for them all before after:run', async () => {
      const [login, checkout, search] = specFiles
      let searchAfterSpecRunSettled = false

      const { done, afterSpecRun } = record({
        specCount: 3,
        duringSpec: async (index) => {
          if (index === 2) {
            await waitForUpload(videoUploadUrl(checkout.instanceId))
          }
        },
      })

      await vi.waitFor(() => expect(requests).toContain(`POST /instances/${search.instanceId}/results`))
      void afterSpecRun()!.then(() => searchAfterSpecRunSettled = true)
      await flushPromises()

      // spec 1 and spec 2 still uploading: spec 3's job waits for a free slot
      expect(searchAfterSpecRunSettled).toBe(false)
      expect(requests).not.toContain(`PUT ${videoUploadUrl(search.instanceId)}`)

      uploads.get(videoUploadUrl(login.instanceId))!.resolve()

      await vi.waitFor(() => expect(searchAfterSpecRunSettled).toBe(true))

      ;(await waitForUpload(videoUploadUrl(search.instanceId))).resolve()
      await flushPromises()

      // after:run waits for spec 2's job
      expect(requests).not.toContain(`PUT /instances/${checkout.instanceId}/stdout`)
      uploads.get(videoUploadUrl(checkout.instanceId))!.resolve()
      await done

      expect(requests.filter((r) => r.endsWith('/stdout'))).toHaveLength(3)
    })
  })
})
