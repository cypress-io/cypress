import _ from 'lodash'
import path from 'path'
import dedent from 'dedent'
import Debug from 'debug'
import os from 'os'
import { randomBytes } from 'crypto'
import { promises as fsPromise } from 'fs'
import { setTimeout as delay } from 'timers/promises'

import systemTests from '../lib/system-tests'
import { fs } from '@packages/server/lib/util/fs'
import Fixtures from '../lib/fixtures'
import { assertSchema } from '../lib/validations/cloudValidations'
import {
  createRoutes,
  setupStubbedServer,
  enableCaptureProtocol,
  getRequestUrls,
  getRequests,
  getRequestUrlsByInstance,
  getInstanceIdForSpec,
  postRunResponse,
  postRunResponseWithWarnings,
  postRunInstanceResponse,
  postInstanceTestsResponse,
  encryptBody,
  disableCaptureProtocolWithMessage,
  disableCaptureProtocolUploadUrl,
  CAPTURE_PROTOCOL_UPLOAD_URL,
  postRunResponseWithProtocolDisabled,
  routeHandlers,
  enableInvalidProtocolSignature,
} from '../lib/serverStub'
import { expectRunsToHaveCorrectTimings } from '../lib/resultsUtils'
import { PROTOCOL_STUB_CONSTRUCTOR_ERROR, PROTOCOL_STUB_NONFATAL_ERROR, PROTOCOL_STUB_BEFORESPEC_ERROR, PROTOCOL_STUB_BEFORETEST_ERROR, PROTOCOL_STUB_NO_DB_WRITE } from '../lib/protocol-stubs/protocolStubResponse'

const debug = Debug('cypress:system-tests:record_spec')
const e2ePath = Fixtures.projectPath('e2e')
const outputPath = path.join(e2ePath, 'output.json')

const { runId, groupId, runUrl } = postRunResponse
let { machineId, tags } = postRunResponse
const { instanceId } = postRunInstanceResponse

// A spec's uploads run while the next spec is claimed and run, so requests from
// different instances interleave. Each instance's own requests stay in order.
const instanceRequest = (id: string, url: string) => {
  const request = getRequests().find((r) => r.instanceId === id && r.url === url)

  expect(request, `${url} for instance ${id}`).to.exist

  return request!
}

// Cloud needs only spec N's POST /results before the claim of spec N+1.
const expectEachClaimAfterPreviousResults = () => {
  const requests = getRequests()
  const claims = requests.filter((r) => r.url === `POST /runs/${runId}/instances`)

  claims.slice(1).forEach((claim, i) => {
    const previousResults = requests.findIndex((r) => r.url === `POST /instances/${claims[i].instanceId}/results`)

    if (previousResults !== -1) {
      expect(requests.indexOf(claim), `claim after POST /results of ${claims[i].instanceId}`).to.be.greaterThan(previousResults)
    }
  })
}

// Checks each spec's requests in order, given the spec's instance id, and that
// the last claim, which gets no spec, makes no other request.
const expectRequestsPerSpec = (expected: Record<string, (id: string) => string[]>) => {
  const byInstance = getRequestUrlsByInstance()
  const specInstances = _.mapKeys(expected, (_urls, spec) => getInstanceIdForSpec(spec))
  const otherInstances = _.omit(byInstance, Object.keys(specInstances))

  expect(_.pick(byInstance, Object.keys(specInstances))).to.deep.eq(_.mapValues(specInstances, (urls, id) => urls(id)))
  expect(Object.values(otherInstances), 'instances without a spec').to.deep.eq([[`POST /runs/${runId}/instances`]])

  expectEachClaimAfterPreviousResults()
}

describe('e2e record', () => {
  context('passing', () => {
    setupStubbedServer(createRoutes())

    it('passes', async function () {
      const { stdout } = await systemTests.exec(this, {
        key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
        configFile: 'cypress-with-project-id-and-no-upload-on-pass-event.config.js',
        spec: 'record*',
        record: true,
        snapshot: true,
        outputPath,
        expectedExitCode: 3,
        config: {
          video: true,
          videoCompression: 32,
          env: {
            'TEST_STDIO': '1',
          },
        },
      })

      console.log(stdout)
      expect(stdout).to.include('Run URL:')
      expect(stdout).to.include(runUrl)

      const requests = getRequests()
      const [errorSpec, failSpec, passSpec, uncaughtSpec] = [
        'cypress/e2e/record_error.cy.js',
        'cypress/e2e/record_fail.cy.js',
        'cypress/e2e/record_pass.cy.js',
        'cypress/e2e/record_uncaught.cy.js',
      ].map(getInstanceIdForSpec)

      expect(requests[0].url).to.eq('POST /runs')

      expectRequestsPerSpec({
        'cypress/e2e/record_error.cy.js': (id) => {
          return [
            `POST /runs/${runId}/instances`,
            // no instances/:id/tests because spec failed during eval
            `POST /instances/${id}/results`,
            'PUT /videos/video.mp4',
            `PUT /instances/${id}/artifacts`,
            `PUT /instances/${id}/stdout`,
          ]
        },
        'cypress/e2e/record_fail.cy.js': (id) => {
          return [
            `POST /runs/${runId}/instances`,
            `POST /instances/${id}/tests`,
            `POST /instances/${id}/results`,
            'PUT /videos/video.mp4',
            'PUT /screenshots/1.png',
            `PUT /instances/${id}/artifacts`,
            `PUT /instances/${id}/stdout`,
          ]
        },
        'cypress/e2e/record_pass.cy.js': (id) => {
          return [
            `POST /runs/${runId}/instances`,
            `POST /instances/${id}/tests`,
            `POST /instances/${id}/results`,
            // no video because no tests failed
            'PUT /screenshots/1.png',
            `PUT /instances/${id}/artifacts`,
            `PUT /instances/${id}/stdout`,
          ]
        },
        'cypress/e2e/record_uncaught.cy.js': (id) => {
          return [
            `POST /runs/${runId}/instances`,
            `POST /instances/${id}/tests`,
            `POST /instances/${id}/results`,
            'PUT /videos/video.mp4',
            'PUT /screenshots/1.png',
            `PUT /instances/${id}/artifacts`,
            `PUT /instances/${id}/stdout`,
          ]
        },
      })

      const postRun = requests[0]

      // ensure its relative to projectRoot
      expect(postRun.body.specs).to.deep.eq([
        'cypress/e2e/record_error.cy.js',
        'cypress/e2e/record_fail.cy.js',
        'cypress/e2e/record_pass.cy.js',
        'cypress/e2e/record_uncaught.cy.js',
      ])

      expect(postRun.body.projectId).to.eq('pid123')
      expect(postRun.body.recordKey).to.eq('f858a2bc-b469-4e48-be67-0876339ee7e1')
      expect(postRun.body.specPattern).to.eq('cypress/e2e/record*')
      expect(postRun.body.testingType).to.eq('e2e')

      const firstInstance = instanceRequest(errorSpec, `POST /runs/${runId}/instances`)

      expect(firstInstance.body.groupId).to.eq(groupId)
      expect(firstInstance.body.machineId).to.eq(machineId)
      expect(firstInstance.body.spec).to.eq(null)

      const firstInstancePostResults = instanceRequest(errorSpec, `POST /instances/${errorSpec}/results`)

      expect(firstInstancePostResults.body.exception).to.include('Oops...we found an error preparing this test file')
      expect(firstInstancePostResults.body.tests).to.be.null
      expect(firstInstancePostResults.body.hooks).to.not.exist
      expect(firstInstancePostResults.body.screenshots).to.have.length(0)
      expect(firstInstancePostResults.body.stats.tests).to.eq(0)
      expect(firstInstancePostResults.body.stats.failures).to.eq(1)
      expect(firstInstancePostResults.body.stats.passes).to.eq(0)

      const firstInstanceStdout = instanceRequest(errorSpec, `PUT /instances/${errorSpec}/stdout`)

      expect(firstInstanceStdout.body.stdout).to.include('record_error.cy.js')
      expect(firstInstanceStdout.body.stdout).to.include('(Uploaded Cloud Artifacts: record_error.cy.js)')

      const secondInstance = instanceRequest(failSpec, `POST /runs/${runId}/instances`)

      expect(secondInstance.body.groupId).to.eq(groupId)
      expect(secondInstance.body.machineId).to.eq(machineId)
      expect(secondInstance.body.spec).to.eq(null)

      const secondInstancePostTests = instanceRequest(failSpec, `POST /instances/${failSpec}/tests`).body

      expect(secondInstancePostTests.tests).length(2)
      expect(secondInstancePostTests.hooks).length(1)
      expect(secondInstancePostTests.config).is.an('object')

      const secondInstancePostResults = instanceRequest(failSpec, `POST /instances/${failSpec}/results`)

      expect(secondInstancePostResults.body.exception).to.be.null
      expect(secondInstancePostResults.body.tests).to.have.length(2)
      expect(secondInstancePostResults.body.screenshots).to.have.length(1)
      expect(secondInstancePostResults.body.stats.tests).to.eq(2)
      expect(secondInstancePostResults.body.stats.failures).to.eq(1)
      expect(secondInstancePostResults.body.stats.passes).to.eq(0)
      expect(secondInstancePostResults.body.stats.skipped).to.eq(1)
      expect(secondInstancePostResults.body.hooks).not.exist
      expect(secondInstancePostResults.body.cypressConfig).not.exist

      const secondInstanceStdout = instanceRequest(failSpec, `PUT /instances/${failSpec}/stdout`)

      expect(secondInstanceStdout.body.stdout).to.include('record_fail.cy.js')
      expect(secondInstanceStdout.body.stdout).not.to.include('record_error.cy.js')

      const thirdInstance = instanceRequest(passSpec, `POST /runs/${runId}/instances`)

      expect(thirdInstance.body.groupId).to.eq(groupId)
      expect(thirdInstance.body.machineId).to.eq(machineId)
      expect(thirdInstance.body.spec).to.eq(null)

      const thirdInstancePostTests = instanceRequest(passSpec, `POST /instances/${passSpec}/tests`).body

      expect(thirdInstancePostTests.tests).length(2)
      expect(thirdInstancePostTests.hooks).length(0)
      expect(thirdInstancePostTests.config).is.an('object')

      const thirdInstancePostResults = instanceRequest(passSpec, `POST /instances/${passSpec}/results`)

      expect(thirdInstancePostResults.body.exception).to.be.null
      expect(thirdInstancePostResults.body.tests).to.have.length(2)
      expect(thirdInstancePostResults.body.screenshots).to.have.length(1)
      expect(thirdInstancePostResults.body.stats.tests).to.eq(2)
      expect(thirdInstancePostResults.body.stats.passes).to.eq(1)
      expect(thirdInstancePostResults.body.stats.failures).to.eq(0)
      expect(thirdInstancePostResults.body.stats.pending).to.eq(1)

      const thirdInstanceStdout = instanceRequest(passSpec, `PUT /instances/${passSpec}/stdout`)

      console.log('13')

      expect(thirdInstanceStdout.body.stdout).to.include('record_pass.cy.js')
      expect(thirdInstanceStdout.body.stdout).not.to.include('record_error.cy.js')
      expect(thirdInstanceStdout.body.stdout).not.to.include('record_fail.cy.js')
      expect(thirdInstanceStdout.body.stdout).to.include('plugin stdout')
      expect(thirdInstanceStdout.body.stdout).to.not.include('plugin stderr')

      const fourthInstance = instanceRequest(uncaughtSpec, `POST /runs/${runId}/instances`)

      console.log('14')

      expect(fourthInstance.body.groupId).to.eq(groupId)
      expect(fourthInstance.body.machineId).to.eq(machineId)
      expect(fourthInstance.body.spec).to.eq(null)

      const fourthInstancePostResults = instanceRequest(uncaughtSpec, `POST /instances/${uncaughtSpec}/results`)

      console.log('15')

      expect(fourthInstancePostResults.body.exception).to.be.null
      expect(fourthInstancePostResults.body.tests).to.have.length(1)
      expect(fourthInstancePostResults.body.screenshots).to.have.length(1)
      expect(fourthInstancePostResults.body.stats.tests).to.eq(1)
      expect(fourthInstancePostResults.body.stats.failures).to.eq(1)
      expect(fourthInstancePostResults.body.stats.passes).to.eq(0)

      const forthInstanceStdout = instanceRequest(uncaughtSpec, `PUT /instances/${uncaughtSpec}/stdout`)

      console.log('18')

      expect(forthInstanceStdout.body.stdout).to.include('record_uncaught.cy.js')
      expect(forthInstanceStdout.body.stdout).not.to.include('record_error.cy.js')
      expect(forthInstanceStdout.body.stdout).not.to.include('record_fail.cy.js')
      expect(forthInstanceStdout.body.stdout).not.to.include('record_pass.cy.js')

      let runs = requests.filter((v) => v.url.match(/POST \/instances\/.*\/results/) && v.body.tests).map((v) => v.body)

      expectRunsToHaveCorrectTimings(runs)

      runs = systemTests.normalizeRuns(runs)

      systemTests.snapshot(runs)

      const results = await fs.readJsonAsync(outputPath)

      expect(results.runUrl).to.equal(runUrl)
    })
  })

  context('parallelization', () => {
    const allSpecs = [
      'cypress/e2e/record_error.cy.js',
      'cypress/e2e/record_fail.cy.js',
      'cypress/e2e/record_pass.cy.js',
      'cypress/e2e/record_uncaught.cy.js',
    ]

    const postInstanceResponses = (specs) => {
      return _
      .chain(specs)
      .map((spec, i) => {
        return {
          spec,
          instanceId,
          estimatedWallClockDuration: (i + 1) * 1000,
        }
      })
      .concat({
        spec: null,
        instanceId: null,
        estimatedWallClockDuration: null,
      })
      .value()
    }

    // a1 does 3 specs, b2 does 1 spec
    const a1Specs = _.without(allSpecs, 'cypress/e2e/record_pass.cy.js')
    const b2Specs = _.difference(allSpecs, a1Specs)

    let firstRunResponse = false
    let waitUntilSecondInstanceClaims = null

    const claimed = []

    const responses = {
      a1: postInstanceResponses(a1Specs),
      b2: postInstanceResponses(b2Specs),
    }

    // replace the 1st + 2nd routes object
    const routes = createRoutes({
      postRun: {
        res (req, res) {
          let ciBuildId
          let group;

          ({ group, tags, ciBuildId } = req.body)

          expect(group).to.eq('prod-e2e')
          expect(tags).to.deep.eq(['nightly'])
          expect(ciBuildId).to.eq('ciBuildId123')

          // if this is the first response
          // give machineId a1, else b2
          if (!firstRunResponse) {
            firstRunResponse = true
            machineId = 'a1ad2bcf-6398-46ed-b201-2fd90b188d5f'
          } else {
            machineId = 'b2bd2bcf-6398-46ed-b201-2fd90b188d5f'
          }

          return res.json(
            _.extend({}, postRunResponse, { machineId }),
          )
        },
      },
      postRunInstance: {
        res (req, res) {
          let spec;

          ({ machineId, spec } = req.body)

          expect(spec).to.be.null

          const mId = machineId.slice(0, 2)

          const respond = function () {
            const resp = responses[mId].shift()

            // if theres a spec to claim
            if (resp.spec) {
              claimed.push(resp)
            }

            resp.claimedInstances = claimed.length
            resp.totalInstances = allSpecs.length

            assertSchema('createInstance', 5, 'req')(resp)

            return res.json(resp)
          }

          // when the 1st machine attempts to claim its FIRST spec, we
          // automatically delay it until the 2nd machine claims its FIRST
          // spec so that the request URL's are deterministic
          if ((mId === 'a1') && (claimed.length === 0)) {
            waitUntilSecondInstanceClaims = function () {
              waitUntilSecondInstanceClaims = null

              return respond()
            }
          } else {
            respond()

            return (typeof waitUntilSecondInstanceClaims === 'function' ? waitUntilSecondInstanceClaims() : undefined)
          }
        },
      },
    })

    setupStubbedServer(routes)

    // TODO: fix failing test https://github.com/cypress-io/cypress/issues/23152
    it.skip('passes in parallel with group', function () {
      this.retries(3)

      return Promise.all([
        systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record*',
          group: 'prod-e2e',
          record: true,
          parallel: true,
          snapshot: true,
          tag: 'nightly',
          ciBuildId: 'ciBuildId123',
          expectedExitCode: 3,
          config: {
            video: true,
            videoCompression: 32,
            trashAssetsBeforeRuns: false,
          },
        })
        .then(({ stdout }) => stdout),

        // stagger the 2nd run
        // starting up a bit
        // NOTE: this is probably why this test flakes - despite waiting 3s, sometimes the second instance finishes first
        delay(3000)
        .then(() => {
          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            spec: 'record*',
            group: 'prod-e2e',
            record: true,
            parallel: true,
            snapshot: true,
            tag: 'nightly',
            ciBuildId: 'ciBuildId123',
            config: {
              videoCompression: 32,
              trashAssetsBeforeRuns: false,
            },
          })
          .then(({ stdout }) => stdout)
        }),
      ])
    })
  })

  context('misconfiguration', () => {
    setupStubbedServer([])

    it('errors and exits when no specs found', function () {
      return systemTests.exec(this, {
        spec: 'notfound/**',
        snapshot: true,
        expectedExitCode: 1,
      })
      .then(() => {
        expect(getRequestUrls()).to.be.empty
      })
    })

    it('errors and exits when no browser found', function () {
      return systemTests.exec(this, {
        // @ts-expect-error - deliberately not a known browser name
        browser: 'browserDoesNotExist',
        spec: 'record_pass*',
        snapshot: true,
        expectedExitCode: 1,
      })
      .then(() => {
        expect(getRequestUrls()).to.be.empty
      })
    })
  })

  context('empty specs', () => {
    setupStubbedServer(createRoutes())

    // https://github.com/cypress-io/cypress/issues/15512
    it('succeeds when empty spec file', async function () {
      await systemTests.exec(this, {
        key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
        configFile: 'cypress-with-project-id.config.js',
        record: true,
        spec: 'empty_suite.cy.js,empty.cy.js',
        snapshot: true,
        expectedExitCode: 0,
      })

      const emptySpecRequests = (id: string) => {
        return [
          `POST /runs/${runId}/instances`,
          `POST /instances/${id}/tests`,
          `POST /instances/${id}/results`,
          `PUT /instances/${id}/artifacts`,
          `PUT /instances/${id}/stdout`,
        ]
      }

      expect(getRequestUrls()[0]).to.eq('POST /runs')
      expectRequestsPerSpec({
        'cypress/e2e/empty_suite.cy.js': emptySpecRequests,
        'cypress/e2e/empty.cy.js': emptySpecRequests,
      })
    })
  })

  context('projectId', () => {
    systemTests.setup()

    it('errors and exits without projectId', function () {
      return systemTests.exec(this, {
        key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
        spec: 'record_pass*',
        record: true,
        snapshot: true,
        expectedExitCode: 1,
      })
    })
  })

  context('quiet mode', () => {
    setupStubbedServer(createRoutes())

    it('respects quiet mode', function () {
      return systemTests.exec(this, {
        key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
        configFile: 'cypress-with-project-id.config.js',
        spec: 'record_pass*',
        record: true,
        snapshot: true,
        expectedExitCode: 0,
        quiet: true,
      })
    })
  })

  context('platform browser', () => {
    setupStubbedServer(createRoutes())

    // Electron, Chrome and Chrome for Testing share the `chromium` family, so
    // only the display name shows which of them the run reported.
    const platformByBrowser = {
      electron: { browserFamily: 'chromium', browserName: 'Electron' },
      chrome: { browserFamily: 'chromium', browserName: 'Chrome' },
      'chrome-for-testing': { browserFamily: 'chromium', browserName: 'Chrome for Testing' },
      firefox: { browserFamily: 'firefox', browserName: 'Firefox' },
      webkit: { browserFamily: 'webkit', browserName: 'WebKit' },
    }

    systemTests.it('is sent on POST /runs and instance create matching the launched browser', {
      key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
      configFile: 'cypress-with-project-id.config.js',
      config: {
        experimentalWebKitSupport: true,
      },
      spec: 'record_pass.cy.js',
      record: true,
      snapshot: false,
      expectedExitCode: 0,
      onRun (execFn, browser) {
        return execFn().then(() => {
          const expected = platformByBrowser[browser]

          expect(expected, `no platform mapping for browser: ${browser}`).to.exist

          const requests = getRequests()
          const postRun = requests.find((r) => r.url === 'POST /runs')

          expect(postRun, 'POST /runs').to.exist
          expect(postRun.body.platform).to.include(expected)
          expect(postRun.body.platform.browserVersion).to.be.a('string').and.not.empty

          const instanceCreate = requests.find((r) => {
            return r.url.startsWith('POST /runs/') && r.url.endsWith('/instances')
          })

          expect(instanceCreate, 'POST /runs/:id/instances').to.exist
          expect(instanceCreate.body.platform).to.include(expected)
          expect(instanceCreate.body.platform.browserVersion).to.eq(postRun.body.platform.browserVersion)
        })
      },
    })
  })

  context('recordKey', () => {
    setupStubbedServer(createRoutes())

    it('errors and exits without recordKey', function () {
      return systemTests.exec(this, {
        configFile: 'cypress-with-project-id.config.js',
        spec: 'record_pass*',
        record: true,
        snapshot: true,
        expectedExitCode: 1,
      })
      .then(() => {
        expect(getRequestUrls()).to.be.empty
      })
    })

    it('warns but does not exit when is forked pr', function () {
      process.env.CIRCLECI = 'true'
      process.env.CIRCLE_PR_NUMBER = '123'
      process.env.CIRCLE_PR_USERNAME = 'brian-mann'
      process.env.CIRCLE_PR_REPONAME = 'cypress'
      process.env.CYPRESS_INTERNAL_SYSTEM_TESTS = '0'

      return systemTests.exec(this, {
        configFile: 'cypress-with-project-id.config.js',
        spec: 'record_pass*',
        record: true,
        snapshot: true,
      })
      .then(() => {
        console.log('GETREQUESTURLS', getRequestUrls())

        expect(getRequestUrls()).to.be.empty
      })
    })

    it('warns but does not exit when is forked pr and parallel', function () {
      process.env.CIRCLECI = 'true'
      process.env.CIRCLE_WORKFLOW_ID = '123'
      process.env.CIRCLE_PR_NUMBER = '123'
      process.env.CIRCLE_PR_USERNAME = 'brian-mann'
      process.env.CIRCLE_PR_REPONAME = 'cypress'
      process.env.CYPRESS_INTERNAL_SYSTEM_TESTS = '0'

      return systemTests.exec(this, {
        configFile: 'cypress-with-project-id.config.js',
        spec: 'record_pass*',
        record: true,
        parallel: true,
        snapshot: true,
      })
      .then(() => {
        expect(getRequestUrls()).to.be.empty
      })
    })
  })

  context('test configuration', () => {
    setupStubbedServer(createRoutes())

    it('config from runtime, testOptions', async function () {
      await systemTests.exec(this, {
        key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
        configFile: 'cypress-with-project-id-without-video.config.js',
        spec: 'config_record.cy.js',
        record: true,
        snapshot: false,

      })

      const requests = getRequests()

      expect(requests[2].body.config.defaultCommandTimeout).eq(1111)
      expect(requests[2].body.config.pageLoadTimeout).eq(3333)

      expect(requests[2].body.tests[0].config).deep.eq({
        defaultCommandTimeout: 1234,
        retries: 2,
      })

      expect(requests[2].body.tests[1].title).deep.eq([
        'record pass',
        'is pending',
      ])

      expect(requests[2].body.tests[1].body).to.eq('')

      expect(requests[2].body.tests[2].title).deep.eq([
        'record pass',
        'is pending due to .skip',
      ])

      expect(requests[2].body.tests[2].body).to.eq('() => {\n    console.log(\'stuff\');\n  }')

      expect(requests[2].body.tests[3].title).deep.eq([
        'record pass',
        'is skipped due to browser',
      ])

      expect(requests[2].body.tests[3].body).eq('() => {}')

      expect(requests[2].body.tests[3].config).deep.eq({
        defaultCommandTimeout: 1234,
        browser: 'edge',
      })
    })
  })

  context('record in non-parallel', () => {
    describe('api reordering specs', () => {
      const mockServerState = setupStubbedServer(createRoutes({
        postRun: {
          res (req, res) {
            console.log(req.body.specs)
            mockServerState.specs = req.body.specs.slice().reverse()
            console.log(mockServerState.specs)
            mockServerState.allSpecs = req.body.specs
            res.json(postRunResponseWithProtocolDisabled())
          },
        },
      }))

      it('changes spec run order', async function () {
        await systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id-without-video.config.js',
          spec: 'a_record.cy.js,b_record.cy.js',
          record: true,
          snapshot: false,
        })

        const requests = getRequests()

        // specs were reordered
        expect(requests[2].body.tests[0].title[1]).eq('b test')
        expect(requests[7].body.tests[0].title[1]).eq('a test')
      })
    })
  })

  describe('api skips specs', () => {
    const mockServerState = setupStubbedServer(createRoutes({

      postInstanceTests: {
        res: (req, res) => {
          console.log(mockServerState.specs)
          if (mockServerState.specs.length > 0) {
            return res.json({
              ...postInstanceTestsResponse,
              actions: [{
                type: 'SPEC',
                clientId: null,
                payload: null,
                action: 'SKIP',
              }],
            })
          }

          return res.json({
            ...postInstanceTestsResponse,
            actions: [],
          })
        },
      },

    }))

    const expectSkippedFirstSpec = () => {
      expectRequestsPerSpec({
        'cypress/e2e/a_record_instantfail.cy.js': (id) => {
          return [
            `POST /runs/${runId}/instances`,
            `POST /instances/${id}/tests`,
          ]
        },
        'cypress/e2e/b_record.cy.js': (id) => {
          return [
            `POST /runs/${runId}/instances`,
            `POST /instances/${id}/tests`,
            `POST /instances/${id}/results`,
            `PUT /instances/${id}/artifacts`,
            `PUT /instances/${id}/stdout`,
          ]
        },
      })
    }

    it('records tests and exits without executing', async function () {
      await systemTests.exec(this, {
        key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
        configFile: 'cypress-with-project-id-without-video.config.js',
        spec: 'a_record_instantfail.cy.js,b_record.cy.js',
        record: true,
        snapshot: true,
        expectedExitCode: 1,
      })

      const requests = getRequests()

      expect(requests[0].url).to.eq('POST /runs')
      expectSkippedFirstSpec()

      console.log(requests[0].body.runnerCapabilities)
      expect(requests[0].body).property('runnerCapabilities').deep.eq({
        'dynamicSpecsInSerialMode': true,
        'protocolMountVersion': 2,
        'skipSpecAction': true,
        'filterTestsAction': true,
      })
    })

    it('records tests and exits without executing in parallel', async function () {
      await systemTests.exec(this, {
        key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
        configFile: 'cypress-with-project-id-without-video.config.js',
        spec: 'a_record_instantfail.cy.js,b_record.cy.js',
        record: true,
        snapshot: true,
        group: 'abc',
        parallel: true,
        ciBuildId: 'ciBuildId123',
        expectedExitCode: 1,
      })

      expect(getRequestUrls()[0]).to.eq('POST /runs')
      expectSkippedFirstSpec()
    })
  })

  context('video recording', () => {
    describe('when video=false', () => {
      setupStubbedServer(createRoutes())

      it('does not upload when not enabled', async function () {
        const { stdout } = await systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id-without-video.config.js',
          spec: 'record_pass*',
          record: true,
          snapshot: true,
          config: {
            env: {
              'TEST_STDIO': '1',
            },
          },
        })
        const requests = getRequests()

        console.log(stdout)

        expect(stdout).to.include('Run URL:')
        expect(stdout).to.include(runUrl)

        const postRun = requests[0]

        // ensure its relative to projectRoot
        expect(postRun.body.specs).to.deep.eq([
          'cypress/e2e/record_pass.cy.js',
        ])

        const runResults = requests[3]

        expect(runResults.body.video).to.be.false
      })
    })
  })

  context('api interaction errors', () => {
    describe('recordKey and projectId', () => {
      const routes = createRoutes({
        postRun: {
          res (req, res) {
            return res.sendStatus(401)
          },
        },
      })

      setupStubbedServer(routes)

      it('errors and exits on 401', function () {
        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          record: true,
          snapshot: true,
          expectedExitCode: 1,
        })
      })
    })

    describe('project 404', () => {
      const routes = createRoutes({
        postRun: {
          res (req, res) {
            return res.sendStatus(404)
          },
        },
      })

      setupStubbedServer(routes)

      it('errors and exits', function () {
        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          record: true,
          snapshot: true,
          expectedExitCode: 1,
        })
      })
    })

    describe('create run 500', () => {
      const routes = createRoutes({
        postRun: {
          res (req, res) {
            return res.sendStatus(500)
          },
        },
      })

      setupStubbedServer(routes)

      it('errors and exits', function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          record: true,
          snapshot: true,
          expectedExitCode: 1,
        })
        .then(() => {
          const urls = getRequestUrls()

          expect(urls).to.deep.eq([
            'POST /runs',
          ])
        })
      })

      it('errors and exits with 1 when posix exit codes are enabled', function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          record: true,
          posixExitCodes: true,
          expectedExitCode: 1,
        })
      })

      it('when grouping without parallelization errors and exits', function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          group: 'foo',
          record: true,
          snapshot: true,
          ciBuildId: 'ciBuildId123',
          expectedExitCode: 1,
        })
        .then(() => {
          const urls = getRequestUrls()

          expect(urls).to.deep.eq([
            'POST /runs',
          ])
        })
      })

      it('when grouping without parallelization errors and exits with 1 when posix exit codes are enabled', function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          group: 'foo',
          record: true,
          posixExitCodes: true,
          ciBuildId: 'ciBuildId123',
          expectedExitCode: 1,
        })
      })

      it('does not proceed and exits with error when parallelizing', function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          group: 'foo',
          tag: 'nightly',
          record: true,
          parallel: true,
          snapshot: true,
          ciBuildId: 'ciBuildId123',
          expectedExitCode: 1,
        })
        .then(() => {
          const urls = getRequestUrls()

          expect(urls).to.deep.eq([
            'POST /runs',
          ])
        })
      })
    })

    describe('create instance 500', () => {
      const routes = createRoutes({
        postRunInstance: {
          res (req, res) {
            return res.sendStatus(500)
          },
        },
      })

      setupStubbedServer(_.values(routes))

      it('does not proceed and exits with error when parallelizing and creating instance', function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          group: 'foo',
          tag: 'nightly',
          record: true,
          parallel: true,
          snapshot: true,
          ciBuildId: 'ciBuildId123',
          expectedExitCode: 1,
        })
        .then(() => {
          const urls = getRequestUrls()

          expect(urls).to.deep.eq([
            'POST /runs',
            `POST /runs/${runId}/instances`,
          ])
        })
      })

      it('does not proceed and exits with error with 1 when posix exit codes are enabled when parallelizing and creating instance', function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          group: 'foo',
          tag: 'nightly',
          record: true,
          parallel: true,
          posixExitCodes: true,
          ciBuildId: 'ciBuildId123',
          expectedExitCode: 1,
        })
      })

      it('without parallelization - does not proceed', async function () {
        process.env.DISABLE_API_RETRIES = 'true'

        await systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'a_record.cy.js,b_record.cy.js',
          record: true,
          snapshot: true,
          expectedExitCode: 1,
        })
        .then(() => {
          const urls = getRequestUrls()

          expect(urls).to.deep.eq([
            'POST /runs',
            'POST /runs/00748421-e035-4a3d-8604-8468cc48bdb5/instances',
          ])
        })
      })

      it('without parallelization - does not proceed with 1 when posix exit codes are enabled', async function () {
        process.env.DISABLE_API_RETRIES = 'true'

        await systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'a_record.cy.js,b_record.cy.js',
          record: true,
          posixExitCodes: true,
          expectedExitCode: 1,
        })
      })
    })

    describe('update instance 500', () => {
      const routes = createRoutes({
        postRunInstance: {
          res (req, res) {
            return res.json({
              instanceId,
              spec: 'cypress/e2e/record_pass.cy.js',
              estimatedWallClockDuration: 5000,
              totalInstances: 1,
              claimedInstances: 1,
            })
          },
        },
        postInstanceResults: {
          res (req, res) {
            return res.sendStatus(500)
          },
        },
      })

      setupStubbedServer(routes)

      it('does not proceed and exits with error when parallelizing and updating instance', function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          group: 'foo',
          tag: 'nightly',
          record: true,
          parallel: true,
          snapshot: true,
          ciBuildId: 'ciBuildId123',
          expectedExitCode: 1,
        })
        .then(() => {
          const urls = getRequestUrls()

          expect(urls).to.deep.eq([
            'POST /runs',
            `POST /runs/${runId}/instances`,
            'POST /instances/e9e81b5e-cc58-4026-b2ff-8ae3161435a6/tests',
            'POST /instances/e9e81b5e-cc58-4026-b2ff-8ae3161435a6/results',
          ])
        })
      })

      it('does not proceed and exits with error with 1 when posix exit codes are enabled when parallelizing and updating instance', function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          group: 'foo',
          tag: 'nightly',
          record: true,
          parallel: true,
          ciBuildId: 'ciBuildId123',
          expectedExitCode: 1,
          posixExitCodes: true,
        })
      })
    })

    describe('create run 422', () => {
      setupStubbedServer(createRoutes({
        postRun: {
          res (req, res) {
            return res.status(422).json({
              code: 'RUN_GROUP_NAME_NOT_UNIQUE',
              message: 'Run group name cannot be used again without passing the parallel flag.',
              payload: {
                runUrl: 'https://cloud.cypress.io/runs/12345',
              },
            })
          },
        },
      }))

      // the other 422 tests for this are in integration/cypress.spec.ts
      it('errors and exits when group name is in use', function () {
        process.env.CIRCLECI = '1'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          group: 'e2e-tests',
          record: true,
          snapshot: true,
          expectedExitCode: 1,
        })
        .then(() => {
          const urls = getRequestUrls()

          expect(urls).to.deep.eq([
            'POST /runs',
          ])
        })
      })

      it('errors and exits with 1 when posix exit codes are enabled when group name is in use', function () {
        process.env.CIRCLECI = '1'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          group: 'e2e-tests',
          record: true,
          posixExitCodes: true,
          expectedExitCode: 1,
        })
        .then(() => {
          const urls = getRequestUrls()

          expect(urls).to.deep.eq([
            'POST /runs',
          ])
        })
      })
    })

    describe('create run 412', () => {
      setupStubbedServer(createRoutes({
        postRun: {
          reqSchema: ['createRun', 4],
          // force this to throw a schema error
          onReqBody (body) {
            _.extend(body, {
              ci: null,
              commit: null,
              ciBuildId: null,
              platform: null,
            })
          },
        },
      }))

      it('errors and exits when request schema is invalid', function () {
        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          spec: 'record_pass*',
          configFile: 'cypress-with-project-id.config.js',
          record: true,
          snapshot: true,
          expectedExitCode: 1,
        })
        .then(() => {
          const urls = getRequestUrls()

          expect(urls).to.be.empty
        })
      })
    })

    describe('create run unknown 422', () => {
      setupStubbedServer(createRoutes({
        postRun: {
          res (req, res) {
            return res.status(422).json({
              code: 'SOMETHING_UNKNOWN',
              message: 'An unknown message here from the server.',
            })
          },
        },
      }))

      it('errors and exits when there is an unknown 422 response', function () {
        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          group: 'e2e-tests',
          tag: 'nightly',
          record: true,
          parallel: true,
          snapshot: true,
          ciBuildId: 'ciBuildId123',
          expectedExitCode: 1,
        })
        .then(() => {
          const urls = getRequestUrls()

          expect(urls).to.deep.eq([
            'POST /runs',
          ])
        })
      })

      it('errors and exits with 1 when posix exit codes are enabled when there is an unknown 422 response', function () {
        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          group: 'e2e-tests',
          tag: 'nightly',
          record: true,
          parallel: true,
          ciBuildId: 'ciBuildId123',
          expectedExitCode: 1,
          posixExitCodes: true,
        })
      })
    })

    describe('create run 402 - free plan exceeds monthly tests', () => {
      setupStubbedServer(createRoutes({
        postRun: {
          res (req, res) {
            return res.status(402).json({
              code: 'FREE_PLAN_EXCEEDS_MONTHLY_TESTS',
              payload: {
                used: 600,
                limit: 500,
                orgId: 'org-id-1234',
              },
            })
          },
        },
      }))

      it('errors and exits when on free plan and over recorded tests limit', function () {
        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          record: true,
          snapshot: true,
          expectedExitCode: 1,
        })
      })

      it('errors and exits with 1 when posix exit codes are enabled when on free plan and over recorded tests limit', function () {
        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          record: true,
          posixExitCodes: true,
          expectedExitCode: 1,
        })
      })
    })

    describe('create run 402 - parallel feature not available in plan', () => {
      setupStubbedServer(createRoutes({
        postRun: {
          res (req, res) {
            return res.status(402).json({
              code: 'PARALLEL_FEATURE_NOT_AVAILABLE_IN_PLAN',
              payload: {
                orgId: 'org-id-1234',
              },
            })
          },
        } }))

      it('errors and exits when attempting parallel run when not available in plan', function () {
        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          record: true,
          snapshot: true,
          expectedExitCode: 1,
        })
      })

      it('errors and exits with 1 when posix exit codes are enabled when attempting parallel run when not available in plan', function () {
        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          record: true,
          posixExitCodes: true,
          expectedExitCode: 1,
        })
      })
    })

    describe('create run 402 - grouping feature not available in plan', () => {
      setupStubbedServer(createRoutes({ postRun: {
        res (req, res) {
          return res.status(402).json({
            code: 'RUN_GROUPING_FEATURE_NOT_AVAILABLE_IN_PLAN',
            payload: {
              orgId: 'org-id-1234',
            },
          })
        },
      } }))

      it('errors and exits when attempting parallel run when not available in plan', function () {
        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          record: true,
          snapshot: true,
          expectedExitCode: 1,
        })
      })

      it('errors and exits when attempting parallel run when not available in plan with 1 when posix exit codes are enabled', function () {
        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          record: true,
          expectedExitCode: 1,
          posixExitCodes: true,
        })
      })
    })

    describe('create run 402 - unknown error', () => {
      setupStubbedServer(createRoutes({ postRun: {
        res (req, res) {
          return res.status(402).json({
            error: 'Something went wrong',
          })
        },
      } }))

      it(`errors and exits when there's an unknown 402 error`, function () {
        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          record: true,
          snapshot: true,
          expectedExitCode: 1,
        })
      })

      it(`errors and exits when there's an unknown 402 error with 1 when posix exit codes are enabled`, function () {
        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          record: true,
          posixExitCodes: true,
          expectedExitCode: 1,
        })
      })
    })

    describe('create run 402 - auto cancel not available in plan', () => {
      setupStubbedServer(createRoutes({
        postRun: {
          res (req, res) {
            return res.status(402).json({
              code: 'AUTO_CANCEL_NOT_AVAILABLE_IN_PLAN',
              payload: {
                orgId: 'org-id-1234',
              },
            })
          },
        } }))

      it('errors and exits when auto cancel not available in plan', function () {
        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          record: true,
          snapshot: true,
          expectedExitCode: 1,
        })
      })

      it('errors and exits when auto cancel not available in plan with 1 when posix exit codes are enabled', function () {
        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          record: true,
          expectedExitCode: 1,
          posixExitCodes: true,
        })
      })
    })

    describe('create instance', () => {
      setupStubbedServer(createRoutes({
        postRunInstance: {
          res (req, res) {
            return res.sendStatus(500)
          },
        },
      }))

      it('errors and exits on createInstance error', function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'a_record_instantfail.cy.js',
          record: true,
          snapshot: true,
          expectedExitCode: 1,
        })
        .then(() => {
          const urls = getRequestUrls()

          expect(urls).to.deep.eq([
            'POST /runs',
            `POST /runs/${runId}/instances`,
          ])
        })
      })

      it('errors and exits on createInstance error with 1 when posix exit codes are enabled', function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'a_record_instantfail.cy.js',
          record: true,
          expectedExitCode: 1,
          posixExitCodes: true,
        })
      })
    })

    describe('postInstanceTests', () => {
      setupStubbedServer(createRoutes({
        postInstanceTests: {
          res (req, res) {
            res.sendStatus(500)
          },
        },
      }))

      // it('without parallelization continues, does not post instance results', async function () {
      //   process.env.DISABLE_API_RETRIES = 'true'

      //   return systemTests.exec(this, {
      //     key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
      //     configFile: 'cypress-with-project-id.config.js',
      //     spec: '*_record.spec*',
      //     record: true,
      //     snapshot: true,
      //   })
      //   .then(() => {
      //     const urls = getRequestUrls()

      //     expect(urls).to.deep.eq([
      //       'POST /runs',
      //       'POST /runs/00748421-e035-4a3d-8604-8468cc48bdb5/instances',
      //       'POST /instances/e9e81b5e-cc58-4026-b2ff-8ae3161435a6/tests',
      //       'POST /runs/00748421-e035-4a3d-8604-8468cc48bdb5/instances',
      //       'POST /instances/e9e81b5e-cc58-4026-b2ff-8ae3161435a6/tests',
      //     ])
      //   })
      // })

      it('without parallelization errors and exits', async function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'a_record.cy.js,b_record.cy.js',
          group: 'foo',
          ciBuildId: '1',
          expectedExitCode: 1,
          record: true,
          snapshot: true,
        })
        .then(() => {
          const urls = getRequestUrls()

          expect(urls).to.deep.eq([
            'POST /runs',
            'POST /runs/00748421-e035-4a3d-8604-8468cc48bdb5/instances',
            'POST /instances/e9e81b5e-cc58-4026-b2ff-8ae3161435a6/tests',
          ])
        })
      })

      it('without parallelization errors and exits with 1 when posix exit codes are enabled', async function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'a_record.cy.js,b_record.cy.js',
          group: 'foo',
          ciBuildId: '1',
          expectedExitCode: 1,
          record: true,
          posixExitCodes: true,
        })
      })

      it('with parallelization errors and exits', async function () {
        process.env.DISABLE_API_RETRIES = 'true'

        await systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'a_record.cy.js,b_record.cy.js',
          record: true,
          group: 'foo',
          ciBuildId: 'ciBuildId123',
          expectedExitCode: 1,
          parallel: true,
          snapshot: true,
        })
        .then(() => {
          const urls = getRequestUrls()

          expect(urls).to.deep.eq([
            'POST /runs',
            'POST /runs/00748421-e035-4a3d-8604-8468cc48bdb5/instances',
            'POST /instances/e9e81b5e-cc58-4026-b2ff-8ae3161435a6/tests',
          ])
        })
      })

      it('with parallelization errors and exits with 1 when posix exit codes are enabled', async function () {
        process.env.DISABLE_API_RETRIES = 'true'

        await systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'a_record.cy.js,b_record.cy.js',
          record: true,
          group: 'foo',
          ciBuildId: 'ciBuildId123',
          expectedExitCode: 1,
          parallel: true,
          posixExitCodes: true,
        })
      })
    })

    describe('postInstanceResults', () => {
      const routes = createRoutes({
        postInstanceResults: {
          res (req, res) {
            return res.sendStatus(500)
          },
        },
      })

      setupStubbedServer(routes)

      it('errors and exits in serial', function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          record: true,
          snapshot: true,
          expectedExitCode: 1,
        })
        .then(() => {
          const urls = getRequestUrls()

          expect(urls).to.deep.eq([
            'POST /runs',
            `POST /runs/${runId}/instances`,
            `POST /instances/${instanceId}/tests`,
            `POST /instances/${instanceId}/results`,
          ])
        })
      })

      it('exits with code 1 when posix exit codes are enabled', function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          record: true,
          posixExitCodes: true,
          expectedExitCode: 1,
        })
      })
    })

    describe('update instance stdout', () => {
      const routes = createRoutes({
        putInstanceStdout: {
          res (req, res) {
            return res.sendStatus(500)
          },
        },
      })

      setupStubbedServer(routes)

      it('warns but proceeds', function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          record: true,
          snapshot: true,
        })
        .then(() => {
          expect(getRequestUrls()[0]).to.eq('POST /runs')
          expectRequestsPerSpec({
            'cypress/e2e/record_pass.cy.js': (id) => {
              return [
                `POST /runs/${runId}/instances`,
                `POST /instances/${id}/tests`,
                `POST /instances/${id}/results`,
                'PUT /screenshots/1.png',
                `PUT /instances/${id}/artifacts`,
                `PUT /instances/${id}/stdout`,
              ]
            },
          })
        })
      })
    })

    describe('uploading assets', () => {
      const routes = createRoutes({

        putVideo: {
          res (req, res) {
            return delay(500)
            .then(() => {
              return res.sendStatus(500)
            })
          },
        },
        putScreenshots: {
          res (req, res) {
            return res.sendStatus(500)
          },
        },
      })

      setupStubbedServer(routes)

      it('warns but proceeds', function () {
        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id-uploading-assets.config.js',
          spec: 'record_pass*',
          record: true,
          snapshot: true,
          config: {
            video: true,
          },
        })
        .then(() => {
          expect(getRequestUrls()[0]).to.eq('POST /runs')
          expectRequestsPerSpec({
            'cypress/e2e/record_pass.cy.js': (id) => {
              return [
                `POST /runs/${runId}/instances`,
                `POST /instances/${id}/tests`,
                `POST /instances/${id}/results`,
                'PUT /screenshots/1.png',
                'PUT /videos/video.mp4',
                `PUT /instances/${id}/artifacts`,
                `PUT /instances/${id}/stdout`,
              ]
            },
          })
        })
      })
    })

    describe('update instance artifacts', () => {
      const routes = createRoutes({
        putArtifacts: {
          res (_, res) {
            return res.sendStatus(500)
          },
        },
      })

      setupStubbedServer(routes)

      it('warns but proceeds', function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          record: true,
          snapshot: true,
        })
        .then(() => {
          expect(getRequestUrls()[0]).to.eq('POST /runs')
          expectRequestsPerSpec({
            'cypress/e2e/record_pass.cy.js': (id) => {
              return [
                `POST /runs/${runId}/instances`,
                `POST /instances/${id}/tests`,
                `POST /instances/${id}/results`,
                'PUT /screenshots/1.png',
                `PUT /instances/${id}/artifacts`,
                `PUT /instances/${id}/stdout`,
              ]
            },
          })
        })
      })
    })

    describe('api retries on error', () => {
      let count = 0

      const routes = createRoutes({
        postRun: {
          res (req, res) {
            count += 1

            if (count === 4) {
              return res.json(postRunResponseWithProtocolDisabled())
            }

            return res.sendStatus(500)
          },
        },
        postRunInstance: {
          res (req, res) {
            count += 1

            if (count === 5) {
              return res.sendStatus(500)
            }

            if (count === 6) {
              return res.json({
                instanceId,
                spec: 'cypress/e2e/record_pass.cy.js',
                estimatedWallClockDuration: 5000,
                totalInstances: 1,
                claimedInstances: 1,
              })
            }

            return res.json({
              instanceId,
              spec: null,
              estimatedWallClockDuration: null,
              totalInstances: 0,
              claimedInstances: 0,
            })
          },
        },

      })

      setupStubbedServer(routes)

      it('warns and does not create or update instances', function () {
        process.env.API_RETRY_INTERVALS = '1000,2000,3000'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          group: 'foo',
          tag: 'nightly',
          record: true,
          parallel: true,
          snapshot: true,
          ciBuildId: 'ciBuildId123',
        })
        .then(() => {
          const urls = getRequestUrls()
          // the last claim can come before the spec's uploads finish
          const lastClaim = urls.lastIndexOf('POST /runs/00748421-e035-4a3d-8604-8468cc48bdb5/instances')

          expect(urls.filter((_url, i) => i !== lastClaim)).to.deep.eq([
            'POST /runs',
            'POST /runs',
            'POST /runs',
            'POST /runs',
            'POST /runs/00748421-e035-4a3d-8604-8468cc48bdb5/instances',
            'POST /runs/00748421-e035-4a3d-8604-8468cc48bdb5/instances',
            'POST /instances/e9e81b5e-cc58-4026-b2ff-8ae3161435a6/tests',
            'POST /instances/e9e81b5e-cc58-4026-b2ff-8ae3161435a6/results',
            'PUT /screenshots/1.png',
            'PUT /instances/e9e81b5e-cc58-4026-b2ff-8ae3161435a6/artifacts',
            'PUT /instances/e9e81b5e-cc58-4026-b2ff-8ae3161435a6/stdout',
          ])

          expect(lastClaim).to.be.greaterThan(urls.indexOf('POST /instances/e9e81b5e-cc58-4026-b2ff-8ae3161435a6/results'))
        })
      })
    })

    describe('sendPreflight', () => {
      describe('[F1] socket errors', () => {
        setupStubbedServer(createRoutes({
          sendPreflight: {
            res (req, res) {
              return req.socket.destroy(new Error('killed'))
            },
          },
        }))

        it('fails after retrying', function () {
          process.env.API_RETRY_INTERVALS = '1000'

          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            spec: 'record_pass*',
            group: 'foo',
            tag: 'nightly',
            record: true,
            parallel: true,
            snapshot: true,
            ciBuildId: 'ciBuildId123',
            expectedExitCode: 1,
          })
        })
      })

      describe('[F1] 500 status code errors with empty body', () => {
        setupStubbedServer(createRoutes({
          sendPreflight: {
            res (req, res) {
              return res.sendStatus(500)
            },
          },
        }))

        it('fails after retrying', function () {
          process.env.API_RETRY_INTERVALS = '1000'

          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            spec: 'record_pass*',
            group: 'foo',
            tag: 'nightly',
            record: true,
            parallel: true,
            snapshot: true,
            ciBuildId: 'ciBuildId123',
            expectedExitCode: 1,
          })
        })
      })

      describe('[F1] 500 status code errors with body', () => {
        setupStubbedServer(createRoutes({
          sendPreflight: {
            res (req, res) {
              return res
              .status(500)
              .json({ message: 'an error message' })
            },
          },
        }))

        it('fails after retrying', function () {
          process.env.API_RETRY_INTERVALS = '1000'

          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            spec: 'record_pass*',
            group: 'foo',
            tag: 'nightly',
            record: true,
            parallel: true,
            snapshot: true,
            ciBuildId: 'ciBuildId123',
            expectedExitCode: 1,
          })
        })
      })

      describe('[F2] 404 status code with JSON body', () => {
        setupStubbedServer(createRoutes({
          sendPreflight: {
            res (req, res) {
              return res
              .status(404)
              .json({ message: 'not found' })
            },
          },
        }))

        it('fails without retrying', function () {
          process.env.API_RETRY_INTERVALS = '1000'

          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            spec: 'record_pass*',
            group: 'foo',
            tag: 'nightly',
            record: true,
            parallel: true,
            snapshot: true,
            ciBuildId: 'ciBuildId123',
            expectedExitCode: 1,
          })
        })
      })

      describe('[F2] 404 status code with empty body', () => {
        setupStubbedServer(createRoutes({
          sendPreflight: {
            res (req, res) {
              return res.sendStatus(404)
            },
          },
        }))

        it('fails without retrying', function () {
          process.env.API_RETRY_INTERVALS = '1000'

          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            spec: 'record_pass*',
            group: 'foo',
            tag: 'nightly',
            record: true,
            parallel: true,
            snapshot: true,
            ciBuildId: 'ciBuildId123',
            expectedExitCode: 1,
          })
        })
      })

      describe('[F3] 422 status code with invalid decryption', () => {
        setupStubbedServer(createRoutes({
          sendPreflight: {
            res: async (req, res) => {
              return res.status(422).json({
                message: 'something broke',
              })
            },
          },
        }))

        it('fails without retrying', function () {
          process.env.API_RETRY_INTERVALS = '1000'

          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            spec: 'record_pass*',
            group: 'foo',
            tag: 'nightly',
            record: true,
            parallel: true,
            snapshot: true,
            ciBuildId: 'ciBuildId123',
            expectedExitCode: 1,
          })
        })
      })

      describe('[F3] 201 status code with invalid decryption', () => {
        setupStubbedServer(createRoutes({
          sendPreflight: {
            res (req, res) {
              return res
              .status(201)
              .json({ data: 'very encrypted and secure string' })
            },
          },
        }))

        it('fails without retrying', function () {
          process.env.API_RETRY_INTERVALS = '1000'

          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            spec: 'record_pass*',
            group: 'foo',
            tag: 'nightly',
            record: true,
            parallel: true,
            snapshot: true,
            ciBuildId: 'ciBuildId123',
            expectedExitCode: 1,
          })
        })
      })

      describe('[F3] 200 status code with empty body', () => {
        setupStubbedServer(createRoutes({
          sendPreflight: {
            res (req, res) {
              return res.sendStatus(200)
            },
          },
        }))

        it('fails without retrying', function () {
          process.env.API_RETRY_INTERVALS = '1000'

          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            spec: 'record_pass*',
            group: 'foo',
            tag: 'nightly',
            record: true,
            parallel: true,
            snapshot: true,
            ciBuildId: 'ciBuildId123',
            expectedExitCode: 1,
          })
        })
      })

      describe('[F4] 412 status code with valid decryption', () => {
        setupStubbedServer(createRoutes({
          sendPreflight: {
            res: async (req, res) => {
              return res.status(412).json(await encryptBody(req, res, {
                message: 'Recording is not working',
                errors: [
                  'attempted to send invalid data',
                ],
                object: {
                  projectId: 'cy12345',
                },
              }))
            },
          },
        }))

        it('fails without retrying', function () {
          process.env.API_RETRY_INTERVALS = '1000'

          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            spec: 'record_pass*',
            group: 'foo',
            tag: 'nightly',
            record: true,
            parallel: true,
            snapshot: true,
            ciBuildId: 'ciBuildId123',
            expectedExitCode: 1,
          })
        })
      })

      describe('[F5] 422 status code with valid decryption on createRun', () => {
        const mockServer = setupStubbedServer(createRoutes({
          sendPreflight: {
            res: async (req, res) => {
              return res.json(await encryptBody(req, res, {
                encrypt: true,
                apiUrl: req.body.apiUrl,
              }))
            },
          },
          postRun: {
            res: async (req, res) => {
              mockServer.setSpecs(req)

              return res
              .set({ 'x-cypress-encrypted': true })
              .status(422)
              .json(await encryptBody(req, res, {
                code: 'RUN_GROUP_NAME_NOT_UNIQUE',
                message: 'Run group name cannot be used again without passing the parallel flag.',
                payload: {
                  runUrl: 'https://cloud.cypress.io/runs/12345',
                },
              }))
            },
          },
        }))

        // the other 422 tests for this are in integration/cypress.spec.ts
        it('errors and exits when group name is in use', function () {
          process.env.CIRCLECI = '1'

          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            spec: 'record_pass*',
            group: 'e2e-tests',
            record: true,
            snapshot: true,
            expectedExitCode: 1,
          })
          .then(() => {
            const urls = getRequestUrls()

            expect(urls).to.deep.eq([
              'POST /runs',
            ])
          })
        })
      })

      describe('[W1] warning message', () => {
        const mockServer = setupStubbedServer(createRoutes({
          sendPreflight: {
            res: async (req, res) => {
              return res.json(await encryptBody(req, res, {
                encrypt: true,
                apiUrl: req.body.apiUrl,
                warnings: [
                  {
                    message: dedent`
                    ----------------------------------------------------------------------
                    This feature will not be supported soon, please check with Cypress to learn more: https://on.cypress.io/
                    ----------------------------------------------------------------------
                  `,
                  },
                ],
              }))
            },
          },
          postRun: {
            res (req, res) {
              mockServer.setSpecs(req)

              return res.status(200).json({
                runId,
                groupId,
                machineId,
                runUrl,
                tags,
                warnings: [{
                  name: 'foo',
                  message: 'foo',
                  code: 'PAID_PLAN_EXCEEDS_MONTHLY_TESTS',
                  limit: 500,
                  orgId: 'org-id-1234',
                }],
              })
            },
          },
        }))

        it('renders preflight warning messages prior to run warnings', async function () {
          return await systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            spec: 'record_pass*',
            group: 'foo',
            tag: 'nightly',
            record: true,
            parallel: true,
            snapshot: true,
            ciBuildId: 'ciBuildId123',
          })
        })
      })
    })
  })

  describe('network errors', () => {
    describe('create run network errors', () => {
      const routes = createRoutes({
        postRun: {
          res (req, res) {
            return res.sendStatus(502) // Bad Gateway - should trigger default case
          },
        },
      })

      setupStubbedServer(routes)

      it('uses CLOUD_CANNOT_PROCEED_IN_PARALLEL_NETWORK for parallel runs with network errors', function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          group: 'foo',
          tag: 'nightly',
          record: true,
          parallel: true,
          ciBuildId: 'ciBuildId123',
          snapshot: true,
          expectedExitCode: 1,
        })
        .then(() => {
          const urls = getRequestUrls()

          expect(urls).to.deep.eq([
            'POST /runs',
          ])
        })
      })

      it('uses CLOUD_CANNOT_PROCEED_IN_SERIAL_NETWORK for serial runs with network errors', function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          group: 'foo',
          record: true,
          ciBuildId: 'ciBuildId123',
          snapshot: true,
          expectedExitCode: 1,
        })
        .then(() => {
          const urls = getRequestUrls()

          expect(urls).to.deep.eq([
            'POST /runs',
          ])
        })
      })

      it('exits with code 112 when posix exit codes are enabled for network errors in parallel mode', function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          group: 'foo',
          tag: 'nightly',
          record: true,
          parallel: true,
          posixExitCodes: true,
          ciBuildId: 'ciBuildId123',
          expectedExitCode: 112,
        })
      })

      it('exits with code 112 when posix exit codes are enabled for network errors in serial mode', function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          group: 'foo',
          record: true,
          posixExitCodes: true,
          ciBuildId: 'ciBuildId123',
          expectedExitCode: 112,
        })
      })
    })

    describe('create run connection timeout', () => {
      const routes = createRoutes({
        postRun: {
          res (req, res) {
            // Simulate connection timeout by not responding
            return new Promise(() => {}) // Never resolves
          },
        },
      })

      setupStubbedServer(routes)

      beforeEach(() => {
        process.env.DISABLE_API_RETRIES = 'true'
        process.env.CYPRESS_INTERNAL_API_TIMEOUT = '10'
      })

      afterEach(() => {
        delete process.env.DISABLE_API_RETRIES
        delete process.env.CYPRESS_INTERNAL_API_TIMEOUT
      })

      it('handles connection timeout errors in parallel mode', function () {
        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          group: 'foo',
          tag: 'nightly',
          record: true,
          parallel: true,
          ciBuildId: 'ciBuildId123',
          expectedExitCode: 1,
        })
      })

      it('handles connection timeout errors in serial mode', function () {
        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          group: 'foo',
          record: true,
          ciBuildId: 'ciBuildId123',
          expectedExitCode: 1,
        })
      })
    })

    describe('create run DNS resolution failure', () => {
      const routes = createRoutes({
        postRun: {
          res (req, res) {
            return res.sendStatus(504) // Gateway Timeout - should trigger default case
          },
        },
      })

      setupStubbedServer(routes)

      it('handles DNS resolution failures in parallel mode', function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          group: 'foo',
          tag: 'nightly',
          record: true,
          parallel: true,
          posixExitCodes: true,
          ciBuildId: 'ciBuildId123',
          expectedExitCode: 112,
        })
      })

      it('handles DNS resolution failures in serial mode', function () {
        process.env.DISABLE_API_RETRIES = 'true'

        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          group: 'foo',
          record: true,
          posixExitCodes: true,
          ciBuildId: 'ciBuildId123',
          expectedExitCode: 112,
        })
      })
    })
  })

  describe('api interaction warnings', () => {
    describe('create run warnings', () => {
      describe('grace period - over tests limit', () => {
        const mockServer = setupStubbedServer(createRoutes({
          postRun: {
            res (req, res) {
              mockServer.setSpecs(req)

              return res.status(200).json({
                runId,
                groupId,
                machineId,
                runUrl,
                tags,
                warnings: [{
                  name: 'foo',
                  message: 'foo',
                  code: 'FREE_PLAN_IN_GRACE_PERIOD_EXCEEDS_MONTHLY_TESTS',
                  limit: 500,
                  gracePeriodEnds: '2999-12-31',
                  orgId: 'org-id-1234',
                }],
              })
            },
          },
        }))

        it('warns when over test results', function () {
          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            spec: 'record_pass*',
            record: true,
            snapshot: true,
          })
        })
      })

      describe('grace period - parallel feature', () => {
        const mockServer = setupStubbedServer(createRoutes({
          postRun: {
            res (req, res) {
              mockServer.setSpecs(req)

              return res.status(200).json({
                runId,
                groupId,
                machineId,
                runUrl,
                tags,
                warnings: [{
                  name: 'foo',
                  message: 'foo',
                  code: 'FREE_PLAN_IN_GRACE_PERIOD_PARALLEL_FEATURE',
                  gracePeriodEnds: '2999-12-31',
                  orgId: 'org-id-1234',
                }],
              })
            },
          },
        }))

        it('warns when using parallel feature', function () {
          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            spec: 'record_pass*',
            record: true,
            snapshot: true,
          })
        })
      })

      describe('grace period - grouping feature', () => {
        const mockServer = setupStubbedServer(createRoutes({
          postRun: {
            res (req, res) {
              mockServer.setSpecs(req)

              return res.status(200).json({
                runId,
                groupId,
                machineId,
                runUrl,
                tags,
                warnings: [{
                  name: 'foo',
                  message: 'foo',
                  code: 'PLAN_IN_GRACE_PERIOD_RUN_GROUPING_FEATURE_USED',
                  gracePeriodEnds: '2999-12-31',
                  orgId: 'org-id-1234',
                }],
              })
            },
          },
        }))

        it('warns when using parallel feature', function () {
          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            spec: 'record_pass*',
            record: true,
            snapshot: true,
          })
        })
      })

      describe('paid plan - over tests limit', () => {
        const mockServer = setupStubbedServer(createRoutes({
          postRun: {
            res (req, res) {
              mockServer.setSpecs(req)

              return res.status(200).json({
                runId,
                groupId,
                machineId,
                runUrl,
                tags,
                warnings: [{
                  name: 'foo',
                  message: 'foo',
                  code: 'PAID_PLAN_EXCEEDS_MONTHLY_TESTS',
                  used: 700,
                  limit: 500,
                  orgId: 'org-id-1234',
                }],
              })
            },
          },
        }))

        it('warns when over test results', function () {
          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            spec: 'record_pass*',
            record: true,
            snapshot: true,
          })
        })
      })

      describe('free plan - over tests limit v2', () => {
        const mockServer = setupStubbedServer(createRoutes({
          postRun: {
            res (req, res) {
              mockServer.setSpecs(req)

              return res.status(200).json({
                runId,
                groupId,
                machineId,
                runUrl,
                tags,
                warnings: [{
                  name: 'FreePlanExceedsMonthlyTests',
                  message: 'Warning from Cypress Cloud: Organization with free plan has exceeded monthly test results limit.',
                  code: 'FREE_PLAN_EXCEEDS_MONTHLY_TESTS_V2',
                  used: 700,
                  limit: 500,
                  orgId: 'org-id-1234',
                }],
              })
            },
          },
        }))

        it('warns when over test results', function () {
          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            spec: 'record_pass*',
            record: true,
            snapshot: true,
          })
        })
      })

      describe('unknown warning', () => {
        const mockServer = setupStubbedServer(createRoutes({
          postRun: {
            res: (req, res) => {
              mockServer.setSpecs(req)
              res.json(postRunResponseWithProtocolDisabled(postRunResponseWithWarnings))
            },
          },
        }))

        it('warns with unknown warning code', function () {
          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            spec: 'record_pass*',
            record: true,
            snapshot: true,
          }).then(() => {
            const urls = getRequestUrls()

            expect(urls).to.include.members([`PUT /instances/${instanceId}/artifacts`])

            const artifactReport = getRequests().find(({ url }) => url === `PUT /instances/${instanceId}/artifacts`).body

            debug(artifactReport)
          })
        })
      })
    })
  })

  describe('capture-protocol', () => {
    setupStubbedServer(createRoutes())

    describe('disabled messaging', () => {
      disableCaptureProtocolWithMessage('Test Replay is only supported in Chromium browsers')

      it('displays disabled message but continues', function () {
        return systemTests.exec(this, {
          key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
          configFile: 'cypress-with-project-id.config.js',
          spec: 'record_pass*',
          record: true,
          snapshot: true,
        })
      })
    })

    describe('enabled', () => {
      let archiveFile = ''

      beforeEach(async () => {
        const dbPath = path.join(os.tmpdir(), 'cypress', 'protocol')

        archiveFile = path.join(dbPath, `${instanceId}.tar`)

        await fsPromise.mkdir(dbPath, { recursive: true })

        debug('writing archive to', archiveFile)

        return fsPromise.writeFile(archiveFile, randomBytes(128))
      })

      describe('passing', () => {
        enableCaptureProtocol()

        it('retrieves the capture protocol, uploads the db, and updates the artifact upload report', function () {
          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            spec: 'record_pass*',
            record: true,
            snapshot: true,
          }).then((ret) => {
            const urls = getRequestUrls()
            const artifactReport = getRequests().find(({ url }) => url.includes(`/instances/${instanceId}/artifacts`))?.body

            expect(urls).to.include.members([`PUT ${CAPTURE_PROTOCOL_UPLOAD_URL}`])

            expect(artifactReport?.protocol).to.be.an('object')
            expect(artifactReport?.protocol?.url).to.be.a('string')
            expect(artifactReport?.protocol?.uploadDuration).to.be.a('number')
            expect(artifactReport?.protocol?.afterSpecDurations).to.include({
              drainCDPEvents: 1,
              drainAUTEvents: 5,
              resolveBodyPromises: 7,
              closeDb: 11,
              teardownBindings: 13,
            })

            expect(artifactReport?.protocol?.afterSpecDurations?.afterSpecTotal).to.be.a('number')
          })
        })

        it('reports the hooks that run around each test', function () {
          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            spec: 'simple_hooks*',
            record: true,
          }).then(() => {
            const postInstanceTests = getRequests().find(({ url }) => url === `POST /instances/${instanceId}/tests`)?.body
            const hookIds = postInstanceTests?.hooks.map((hook) => hook.clientId)

            expect(hookIds).to.have.length(4)
            expect(postInstanceTests?.tests).to.have.length(3)

            postInstanceTests?.tests.forEach((test) => {
              expect(test.hookIds).to.have.members(hookIds)
            })
          })
        })
      })

      describe('when capture protocol script returns with an invalid signature', () => {
        enableCaptureProtocol()
        enableInvalidProtocolSignature()

        it('displays an appropriate error message', function () {
          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            browser: 'chrome',
            spec: 'record_pass*',
            record: true,
            snapshot: true,
            expectedExitCode: 0,
          })
        })
      })

      describe('when the tab crashes in chrome', () => {
        enableCaptureProtocol()

        it('posts accurate test results', function () {
          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            configFile: 'cypress-with-project-id.config.js',
            browser: 'chrome',
            spec: 'chrome_tab_crash*,record_pass*',
            record: true,
            snapshot: true,
            expectedExitCode: 1,
          }).then(() => {
            const requests = getRequests()
            const postResultsRequest = requests.find((r) => r.url === `POST /instances/${instanceId}/results`)

            expect(postResultsRequest.body.exception).to.include('Chrome Renderer process just crashed')
            expect(postResultsRequest.body.tests).to.have.length(2)
            expect(postResultsRequest.body.stats.suites).to.equal(1)
            expect(postResultsRequest.body.stats.tests).to.equal(2)
            expect(postResultsRequest.body.stats.passes).to.equal(1)
            expect(postResultsRequest.body.stats.failures).to.equal(1)
            expect(postResultsRequest.body.stats.skipped).to.equal(0)

            // Early-exit crash patching should attach structured error to the impacted test for Cloud
            const failedWithCrashOnAttempt = postResultsRequest.body.tests.filter((t) => {
              if (t.state !== 'failed' || !t.attempts?.length) return false

              const err = t.attempts[t.attempts.length - 1].error

              return err && err.message && err.message.includes('Chrome')
            })

            expect(failedWithCrashOnAttempt, 'failed test should carry crash error on last attempt').to.have.length.greaterThan(0)
            expect(failedWithCrashOnAttempt[0].displayError).to.be.a('string').and.not.empty
          })
        })
      })

      describe('when there is an async error thrown from config file', () => {
        enableCaptureProtocol()

        it('posts accurate test results', function () {
          return systemTests.exec(this, {
            key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
            browser: 'chrome',
            project: 'config-with-crashing-plugin',
            spec: 'simple_multiple.cy.js',
            configFile: 'cypress-with-project-id.config.js',
            record: true,
            snapshot: false,
            expectedExitCode: 1,
          }).then(() => {
            const requests = getRequests()
            const postResultsRequest = requests.find((r) => r.url === `POST /instances/${instanceId}/results`)

            expect(postResultsRequest?.body.exception).to.include('Your configFile threw an error')
          })
        })
      })

      describe('protocol runtime errors', () => {
        enableCaptureProtocol()

        describe('db size too large', () => {
          beforeEach(() => {
            return fsPromise.writeFile(archiveFile, randomBytes(1024))
          })

          afterEach(async () => {
            if (fs.existsSync(archiveFile)) {
              return fsPromise.rm(archiveFile)
            }
          })

          it('displays error and does not upload if db size is too large', function () {
            return systemTests.exec(this, {
              key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
              configFile: 'cypress-with-project-id.config.js',
              spec: 'record_pass*',
              record: true,
              snapshot: true,
            }).then(() => {
              const urls = getRequestUrls()

              expect(urls).to.include.members([`PUT /instances/${instanceId}/artifacts`])
              expect(urls).not.to.include.members([`PUT ${CAPTURE_PROTOCOL_UPLOAD_URL}`])

              const artifactReport = getRequests().find(({ url }) => url === `PUT /instances/${instanceId}/artifacts`)?.body

              expect(artifactReport?.protocol).to.exist
              expect(artifactReport?.protocol?.error).to.exist
              expect(artifactReport?.protocol?.error).to.not.be.empty
              expect(artifactReport?.protocol?.errorStack).to.exist
              expect(artifactReport?.protocol?.errorStack).to.not.be.empty
              expect(artifactReport?.protocol?.url).to.exist
              expect(artifactReport?.protocol?.url).to.not.be.empty
            })
          })
        })

        describe('db is unreadable', () => {
          enableCaptureProtocol(PROTOCOL_STUB_NO_DB_WRITE)

          beforeEach(() => {
            if (fs.existsSync(archiveFile)) {
              return fsPromise.rm(archiveFile)
            }
          })

          it('displays warning and continues', function () {
            return systemTests.exec(this, {
              key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
              configFile: 'cypress-with-project-id.config.js',
              spec: 'record_pass*',
              record: true,
              snapshot: true,
            }).then(() => {
              const urls = getRequestUrls()

              expect(urls).to.include.members([`PUT /instances/${instanceId}/artifacts`])
              expect(urls).not.to.include.members([`PUT ${CAPTURE_PROTOCOL_UPLOAD_URL}`])

              const artifactReport = getRequests().find(({ url }) => url === `PUT /instances/${instanceId}/artifacts`)?.body

              expect(artifactReport?.protocol).to.exist
              expect(artifactReport?.protocol?.error).to.exist
              expect(artifactReport?.protocol?.error).to.not.be.empty
              expect(artifactReport?.protocol?.errorStack).to.exist
              expect(artifactReport?.protocol?.errorStack).to.not.be.empty
              expect(artifactReport?.protocol?.url).to.exist
              expect(artifactReport?.protocol?.url).to.not.be.empty
            })
          })
        })

        describe('error initializing protocol', () => {
          enableCaptureProtocol(PROTOCOL_STUB_CONSTRUCTOR_ERROR)

          it('displays the error and reports the fatal error to cloud via artifacts', function () {
            return systemTests.exec(this, {
              key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
              configFile: 'cypress-with-project-id.config.js',
              spec: 'record_pass*',
              record: true,
              snapshot: true,
            }).then(() => {
              const urls = getRequestUrls()

              expect(urls).to.include.members([`PUT /instances/${instanceId}/artifacts`])
              expect(urls).not.to.include.members([`PUT ${CAPTURE_PROTOCOL_UPLOAD_URL}`])

              const artifactReport = getRequests().find(({ url }) => url === `PUT /instances/${instanceId}/artifacts`)?.body

              expect(artifactReport?.protocol).to.exist
              expect(artifactReport?.protocol?.error).to.exist
              expect(artifactReport?.protocol?.error).to.not.be.empty
              expect(artifactReport?.protocol?.errorStack).to.exist
              expect(artifactReport?.protocol?.errorStack).to.not.be.empty
              expect(artifactReport?.protocol?.url).to.exist
              expect(artifactReport?.protocol?.url).to.not.be.empty
            })
          })
        })

        describe('error in protocol beforeSpec', () => {
          enableCaptureProtocol(PROTOCOL_STUB_BEFORESPEC_ERROR)

          it('displays the error and reports the fatal error to the cloud via artifacts', function () {
            return systemTests.exec(this, {
              key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
              configFile: 'cypress-with-project-id.config.js',
              spec: 'record_pass*',
              record: true,
              snapshot: true,
            }).then(() => {
              const urls = getRequestUrls()

              expect(urls).to.include.members([`PUT /instances/${instanceId}/artifacts`])
              expect(urls).not.to.include.members([`PUT ${CAPTURE_PROTOCOL_UPLOAD_URL}`])

              const artifactReport = getRequests().find(({ url }) => url === `PUT /instances/${instanceId}/artifacts`)?.body

              expect(artifactReport?.protocol).to.exist
              expect(artifactReport?.protocol?.error).to.exist
              expect(artifactReport?.protocol?.error).to.not.be.empty
              expect(artifactReport?.protocol?.errorStack).to.exist
              expect(artifactReport?.protocol?.errorStack).to.not.be.empty
              expect(artifactReport?.protocol?.url).to.exist
              expect(artifactReport?.protocol?.url).to.not.be.empty
            })
          })
        })

        describe('error in protocol beforeTest', () => {
          enableCaptureProtocol(PROTOCOL_STUB_BEFORETEST_ERROR)

          it('displays the error and reports the fatal error to the cloud via artifacts', function () {
            return systemTests.exec(this, {
              key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
              configFile: 'cypress-with-project-id.config.js',
              spec: 'record_pass*',
              record: true,
              snapshot: true,
            }).then(() => {
              const urls = getRequestUrls()

              expect(urls).to.include.members([`PUT /instances/${instanceId}/artifacts`])
              expect(urls).not.to.include.members([`PUT ${CAPTURE_PROTOCOL_UPLOAD_URL}`])

              const artifactReport = getRequests().find(({ url }) => url === `PUT /instances/${instanceId}/artifacts`)?.body

              expect(artifactReport?.protocol).to.exist
              expect(artifactReport?.protocol?.error).to.exist
              expect(artifactReport?.protocol?.error).to.not.be.empty
              expect(artifactReport?.protocol?.url).to.exist
              expect(artifactReport?.protocol?.url).to.not.be.empty
            })
          })
        })

        describe('non-fatal error encountered during protocol capture', () => {
          enableCaptureProtocol(PROTOCOL_STUB_NONFATAL_ERROR)

          it('reports the error to the protocol error endpoint', function () {
            return systemTests.exec(this, {
              key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
              configFile: 'cypress-with-project-id.config.js',
              spec: 'record_pass*',
              record: true,
              snapshot: true,
            }).then(() => {
              const reportErrorUrl = 'POST /capture-protocol/errors'
              const urls = getRequestUrls()

              debug(urls)
              expect(urls).to.include.members([reportErrorUrl])

              const errorReport = getRequests().find(({ url }) => url === reportErrorUrl).body

              debug(errorReport)
              expect(errorReport.errors).to.be.length(5)

              errorReport.errors.forEach((e) => {
                expect(e.captureMethod).to.eq('commandLogAdded')
                expect(e.runnableId).to.eq('r3')
              })

              expect(errorReport.context.specName).to.eq('cypress/e2e/record_pass.cy.js')
              expect(errorReport.context.projectSlug).to.eq('pid123')
              expect(errorReport.context.osName).to.eq(os.platform())
            })
          })
        })
      })
    })
  })

  describe('capture-protocol enabled but missing upload url', () => {
    enableCaptureProtocol()
    setupStubbedServer(createRoutes({
      postInstanceResults: {
        res: (req, res) => {
          res.status(200).json({
            screenshotUploadUrls: [],
            videoUploadUrl: undefined,
            captureUloadUrl: undefined,
          })
        },
      },
    }))

    it('Does not try to upload the protocol artifact to the capture protocol script url', function () {
      return systemTests.exec(this, {
        key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
        configFile: 'cypress-with-project-id.config.js',
        spec: 'record_pass*',
        record: true,
        snapshot: true,
      }).then(() => {
        const requestUrls = getRequestUrls()

        expect(requestUrls.find((url) => url.includes('PUT /capture-protocol/script/'))).to.be.undefined
      })
    })
  })
})

describe('capture-protocol api errors', () => {
  enableCaptureProtocol()

  const stubbedServerWithErrorOn = (endpoint, numberOfFailuresBeforeSuccess = Number.MAX_SAFE_INTEGER, status = 500, mimeType = 'text/plain', responseBody = '') => {
    let failures = 0
    const { res: successHandler } = routeHandlers[endpoint]

    if (typeof successHandler !== 'function') {
      throw new Error(`routeHandlers.${endpoint}.res must be a function to stub errors on it`)
    }

    return setupStubbedServer(createRoutes({
      [endpoint]: {
        res: (req, res, next) => {
          if (failures < numberOfFailuresBeforeSuccess) {
            failures += 1
            res.set('Content-Type', mimeType)
            res.status(status).send(responseBody)
          } else {
            successHandler(req, res, next)
          }
        },
      },
    }))
  }

  describe('upload 500 - tries 3 times and fails', () => {
    stubbedServerWithErrorOn('putCaptureProtocolUpload')

    it('continues', function () {
      process.env.API_RETRY_INTERVALS = '1000'

      return systemTests.exec(this, {
        key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
        configFile: 'cypress-with-project-id.config.js',
        spec: 'record_pass*',
        record: true,
        snapshot: true,
      }).then(() => {
        const urls = getRequestUrls()

        expect(urls).to.include.members([`PUT /instances/${instanceId}/artifacts`])

        const artifactReport = getRequests().find(({ url }) => url === `PUT /instances/${instanceId}/artifacts`)?.body

        expect(artifactReport?.protocol).to.exist

        const expectedUrl = `http://localhost:1234/capture-protocol/upload/?x-amz-credential=XXXXXXXX&x-amz-signature=XXXXXXXXXXXXX`
        const expectedErrorMessage = `${expectedUrl} responded with 500 Internal Server Error`

        expect(artifactReport?.protocol?.error).to.equal(`Failed to upload Test Replay after 3 attempts. Errors: ${[expectedErrorMessage, expectedErrorMessage, expectedErrorMessage].join(', ')}`)
        expect(artifactReport?.protocol?.errorStack).to.exist
        expect(artifactReport?.protocol?.errorStack).to.not.be.empty
      })
    })
  })

  describe('upload 503 - tries 3 times and fails', () => {
    const errorResponseBody = `<?xml version="1.0" encoding="UTF-8"?>
<Error>
  <Code>ServiceUnavailable</Code>
  <Message>Service is unable to handle request.</Message>
  <Resource>/test_replay/archive.tar</Resource> 
  <RequestId>4442587FB7D0A2F9</RequestId>
</Error>`
    const wspTrimmedResponse = `<?xml version="1.0" encoding="UTF-8"?><Error><Code>ServiceUnavailable</Code><Message>Service is unable to handle request.</Message><Resource>/test_replay/archive.tar</Resource><RequestId>4442587FB7D0A2F9</RequestId></Error>`
    const errorResponseMimeType = 'application/xml'

    stubbedServerWithErrorOn('putCaptureProtocolUpload', Number.MAX_SAFE_INTEGER, 503, errorResponseMimeType, errorResponseBody)

    it('continues', function () {
      process.env.API_RETRY_INTERVALS = '1000'

      return systemTests.exec(this, {
        key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
        configFile: 'cypress-with-project-id.config.js',
        spec: 'record_pass*',
        record: true,
        snapshot: true,
      }).then(() => {
        const urls = getRequestUrls()

        expect(urls).to.include.members([`PUT /instances/${instanceId}/artifacts`])

        const artifactReport = getRequests().find(({ url }) => url === `PUT /instances/${instanceId}/artifacts`)?.body

        expect(artifactReport?.protocol).to.exist

        const expectedUrl = `http://localhost:1234/capture-protocol/upload/?x-amz-credential=XXXXXXXX&x-amz-signature=XXXXXXXXXXXXX`

        const expectedErrorMessage = `${expectedUrl} responded with 503 Service Unavailable: ${wspTrimmedResponse}`

        expect(artifactReport?.protocol?.error).to.equal(`Failed to upload Test Replay after 3 attempts. Errors: ${[expectedErrorMessage, expectedErrorMessage, expectedErrorMessage].join(', ')}`)
        expect(artifactReport?.protocol?.errorStack).to.exist
        expect(artifactReport?.protocol?.errorStack).to.not.be.empty
      })
    })
  })

  describe('upload 400 - does not retry, as 400 is not a retryable error', () => {
    const errorResponseMimeType = 'application/xml'
    const errorResponseBody = `<?xml version="1.0" encoding="UTF-8"?>
    <Error>
      <Code>RequestTimeTooSkewed</Code>
      <Message>The difference between the request time and the server's time is too large.</Message>
      <Resource>/test_replay/archive.tar</Resource> 
      <RequestId>4442587FB7D0A2F9</RequestId>
    </Error>`

    stubbedServerWithErrorOn('putCaptureProtocolUpload', 2, 400, errorResponseMimeType, errorResponseBody)

    let archiveFile = ''

    beforeEach(async () => {
      const dbPath = path.join(os.tmpdir(), 'cypress', 'protocol')

      archiveFile = path.join(dbPath, `${instanceId}.tar`)

      await fsPromise.mkdir(dbPath, { recursive: true })

      return fsPromise.writeFile(archiveFile, randomBytes(128))
    })

    it('continues', function () {
      process.env.API_RETRY_INTERVALS = '1000'

      return systemTests.exec(this, {
        key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
        configFile: 'cypress-with-project-id.config.js',
        spec: 'record_pass*',
        record: true,
        snapshot: true,
      })
    })
  })

  describe('upload network error', () => {
    disableCaptureProtocolUploadUrl()
    setupStubbedServer(createRoutes())

    it('retries 3 times, warns and continues', function () {
      process.env.API_RETRY_INTERVALS = '1000'

      return systemTests.exec(this, {
        key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
        configFile: 'cypress-with-project-id.config.js',
        spec: 'record_pass*',
        record: true,
        snapshot: true,
      }).then(() => {
        const urls = getRequestUrls()

        expect(urls).to.include.members([`PUT /instances/${instanceId}/artifacts`])

        const artifactReport = getRequests().find(({ url }) => url === `PUT /instances/${instanceId}/artifacts`)?.body

        expect(artifactReport?.protocol).to.exist
        expect(artifactReport?.protocol?.error).to.equal(
          'Failed to upload Test Replay after 3 attempts. Errors: request to http://fake.test/url failed, reason: getaddrinfo ENOTFOUND fake.test, request to http://fake.test/url failed, reason: getaddrinfo ENOTFOUND fake.test, request to http://fake.test/url failed, reason: getaddrinfo ENOTFOUND fake.test',
        )

        expect(artifactReport?.protocol?.errorStack).to.exist
        expect(artifactReport?.protocol?.errorStack).to.not.be.empty
      })
    })
  })

  describe('fetch script 500', () => {
    stubbedServerWithErrorOn('getCaptureScript', Infinity, 500, 'text/plain', '500 - Internal Server Error')

    it('continues', function () {
      process.env.API_RETRY_INTERVALS = '1000'

      return systemTests.exec(this, {
        key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
        configFile: 'cypress-with-project-id.config.js',
        spec: 'record_pass*',
        record: true,
        snapshot: true,
      })
    })
  })

  describe('error report 500', () => {
    stubbedServerWithErrorOn('postCaptureProtocolErrors')

    let archiveFile = ''

    beforeEach(async () => {
      const dbPath = path.join(os.tmpdir(), 'cypress', 'protocol')

      archiveFile = path.join(dbPath, `${instanceId}.tar`)

      await fsPromise.mkdir(dbPath, { recursive: true })

      return fsPromise.writeFile(archiveFile, randomBytes(128))
    })

    it('continues', function () {
      process.env.API_RETRY_INTERVALS = '1000'

      return systemTests.exec(this, {
        key: 'f858a2bc-b469-4e48-be67-0876339ee7e1',
        configFile: 'cypress-with-project-id.config.js',
        spec: 'record_pass*',
        record: true,
        snapshot: true,
      })
    })
  })
})
