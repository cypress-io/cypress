import _ from 'lodash'
import path from 'path'
import { inspect } from 'util'
import Debug from 'debug'
import Promise from 'bluebird'
import isForkPr from 'is-fork-pr'
import commitInfo from '../util/commit-info'
import { telemetry } from '@packages/telemetry'
import { hideKeys } from '@packages/config'

import { default as api } from '../cloud/api'
import exception from '../cloud/exception'
import { getError } from '@packages/errors'
import type { AllCypressErrorNames } from '@packages/errors'
import { get as getErrors, warning as errorsWarning, throwErr } from '../errors'
import * as capture from '../capture'
import * as env from '../util/env'
import * as ciProvider from '../util/ci_provider'
import { flattenSuiteIntoRunnables } from '../util/tests_utils'
import { getEligibleTestTitles, getFilterMessage } from '../cloud/filter_tests'
import { prepareArtifactUploads, uploadPreparedArtifacts } from '../cloud/artifacts/upload_artifacts'
import type { PreparedArtifactUploads } from '../cloud/artifacts/upload_artifacts'
import { BackgroundUploads } from '../cloud/artifacts/background_uploads'

import type { Cfg } from '../project-base'
import type { ProtocolManager } from '../cloud/protocol'
import type { RunResult } from './results'
import type { ReadyOptions } from './run'

import type { PostRunRequest_v3Type } from '../validations/cloudValidations'

const debug = Debug('cypress:server:record')
const debugCiInfo = Debug('cypress:server:record:ci-info')

// dont yell about any errors either
const runningInternalTests = () => {
  return env.get('CYPRESS_INTERNAL_SYSTEM_TESTS') === '1'
}

const haveProjectIdAndKeyButNoRecordOption = (projectId: Cfg['projectId'], options: ReadyOptions) => {
  // if we have a project id and we have a key
  // and record hasn't been set to true or false
  return (projectId && options.key) && (
    _.isUndefined(options.record)
  )
}

const warnIfProjectIdButNoRecordOption = (projectId: Cfg['projectId'], options: ReadyOptions) => {
  if (haveProjectIdAndKeyButNoRecordOption(projectId, options)) {
    // log a warning telling the user
    // that they either need to provide us
    // with a RECORD_KEY or turn off
    // record mode
    return errorsWarning('PROJECT_ID_AND_KEY_BUT_MISSING_RECORD_OPTION', `${projectId}`)
  }

  return undefined
}

function cloudCannotProceedErr ({ parallel, ciBuildId, group, err }): ReturnType<typeof getErrors> {
  const errMsg = parallel ? 'CLOUD_CANNOT_PROCEED_IN_PARALLEL' : 'CLOUD_CANNOT_PROCEED_IN_SERIAL'

  const errToThrow = getErrors(errMsg, {
    response: err,
    flags: {
      group,
      ciBuildId,
    },
  })

  // tells error handler to exit immediately without running anymore specs
  errToThrow.isFatalApiErr = true

  return errToThrow
}

const throwCloudCannotProceed = (...args: Parameters<typeof cloudCannotProceedErr>) => {
  throw cloudCannotProceedErr(...args)
}

const throwIfIndeterminateCiBuildId = (ciBuildId: ReadyOptions['ciBuildId'], parallel: ReadyOptions['parallel'], group: ReadyOptions['group']) => {
  if ((!ciBuildId && !ciProvider.provider()) && (parallel || group)) {
    throwErr(
      'INDETERMINATE_CI_BUILD_ID',
      {
        group,
        parallel: `${parallel}`,
      },
      ciProvider.detectableCiBuildIdProviders(),
    )
  }
}

const throwIfRecordParamsWithoutRecording = (record: ReadyOptions['record'], ciBuildId: ReadyOptions['ciBuildId'], parallel: ReadyOptions['parallel'], group: ReadyOptions['group'], tag: ReadyOptions['tag'], autoCancelAfterFailures: ReadyOptions['autoCancelAfterFailures']) => {
  if (!record && _.some([ciBuildId, parallel, group, tag, autoCancelAfterFailures !== undefined])) {
    throwErr('RECORD_PARAMS_WITHOUT_RECORDING', {
      ciBuildId,
      tag,
      group,
      parallel: `${parallel}`,
      autoCancelAfterFailures: `${autoCancelAfterFailures}`,
    })
  }
}

const throwIfIncorrectCiBuildIdUsage = (ciBuildId: ReadyOptions['ciBuildId'], parallel: ReadyOptions['parallel'], group: ReadyOptions['group']) => {
  // we've been given an explicit ciBuildId
  // but no parallel or group flag
  if (ciBuildId && (!parallel && !group)) {
    throwErr('INCORRECT_CI_BUILD_ID_USAGE', { ciBuildId })
  }
}

const throwIfNoProjectId = (projectId: Cfg['projectId'], configFile: any) => {
  if (!projectId) {
    throwErr('CANNOT_RECORD_NO_PROJECT_ID', configFile)
  }
}

const getSpecRelativePath = (spec: ReadyOptions['spec']) => {
  return _.get(spec, 'relative', null)
}

/*
artifacts : [
  {
    reportKey: 'protocol' | 'screenshots' | 'video',
    uploadUrl: string,
    filePath?: string,
    url: string,
    fileSize?: number | bigint,
    payload?: Buffer,
    message?: string,
  }
]

returns:
[
  {
    success: boolean,
    error?: string,
    url: artifact.uploadUrl,
    pathToFile: artifact.filePath,
    fileSize: artifact.fileSize,
    key: artifact.reportKey,
  },
  ...
]
*/

// `output` is what the spec's upload job printed, which its capture never sees
const updateInstanceStdout = async (options: any = {}) => {
  const { runId, instanceId, captured, output } = options

  const stdout = `${captured.toString()}${output?.toString() ?? ''}`

  try {
    return await api.updateInstanceStdout({
      runId,
      stdout,
      instanceId,
    })
  } catch (err) {
    debug('failed updating instance stdout %o', {
      stack: err.stack,
    })

    errorsWarning('CLOUD_CANNOT_CREATE_RUN_OR_INSTANCE', err)

    // dont log exceptions if we have a 503 status code
    if (err.statusCode !== 503) {
      return exception.create(err)
    }

    return undefined
  }
}

const postInstanceResults = (options: any = {}) => {
  const { runId, instanceId, results, group, parallel, ciBuildId } = options
  const { stats, reporterStats, error } = results
  let { tests, video, screenshots } = results

  video = Boolean(video)

  // get rid of the path property
  screenshots = _.map(screenshots, (screenshot) => {
    return _.omit(screenshot, 'path')
  })

  tests = tests && _.map(tests, (test) => {
    return _.omit({
      clientId: test.testId,
      ...test,
    }, 'title', 'body', 'testId')
  })

  return api.postInstanceResults({
    runId,
    instanceId,
    stats,
    tests,
    exception: error,
    video,
    reporterStats,
    screenshots,
  })
  .catch((err: any) => {
    debug('failed updating instance %o', {
      stack: err.stack,
    })

    throwCloudCannotProceed({ parallel, ciBuildId, group, err })
  })
}

const getCommitFromGitOrCi = (git: any): PostRunRequest_v3Type['commit'] => {
  if (!_.isPlainObject(git)) {
    throw new Error(`expected git information object, got ${inspect(git)}`)
  }

  return ciProvider.commitDefaults({
    sha: git.sha,
    branch: git.branch,
    authorName: git.author,
    authorEmail: git.email,
    message: git.message,
    remoteOrigin: git.remote,
    defaultBranch: null,
  }) as PostRunRequest_v3Type['commit']
}

const billingLink = (orgId: any) => {
  if (orgId) {
    return `https://on.cypress.io/dashboard/organizations/${orgId}/billing`
  }

  return 'https://on.cypress.io/set-up-billing'
}

const gracePeriodMessage = (gracePeriodEnds: any) => {
  return gracePeriodEnds || 'the grace period ends'
}

const createRun = Promise.method((options: any = {}) => {
  _.defaults(options, {
    group: null,
    tags: null,
    parallel: null,
    ciBuildId: null,
  })

  const { projectRoot, projectId, platform, git, parallel, group, tags, testingType, autoCancelAfterFailures, project, workers } = options
  let { recordKey, specPattern, specs, ciBuildId } = options

  if (recordKey == null) {
    recordKey = env.get('CYPRESS_RECORD_KEY')
  }

  if (!recordKey) {
    // are we a forked pull request (forked PR) and are we NOT running our own internal
    // e2e tests? currently some e2e tests fail when a user submits
    // a PR because this logic triggers unintended here
    if (isForkPr.isForkPr() && !runningInternalTests()) {
      // bail with a warning
      return errorsWarning('RECORDING_FROM_FORK_PR')
    }

    // else throw
    throwErr('RECORD_KEY_MISSING')
  }

  // go back to being a string
  if (Array.isArray(specPattern)) {
    specPattern = specPattern.join(',')
  }

  if (ciBuildId) {
    // stringify
    ciBuildId = String(ciBuildId)
  }

  specs = _.map(specs, getSpecRelativePath)

  const commit = getCommitFromGitOrCi(git)
  const ci = {
    params: ciProvider.ciParams(),
    provider: ciProvider.provider(),
  }

  // write git commit and CI provider information
  // in its own log source to expose separately
  debugCiInfo('commit information %o', commit)
  debugCiInfo('CI provider information %o', ci)

  return api.createRun({
    projectRoot,
    specs,
    group,
    tags,
    parallel,
    platform,
    ciBuildId,
    projectId,
    recordKey,
    specPattern,
    testingType,
    ci,
    commit,
    autoCancelAfterFailures,
    project,
    workers,
  })
  .then((response: any) => {
    if (!(response && response.warnings && response.warnings.length)) {
      return response
    }

    _.each(response.warnings, (warning: any) => {
      switch (warning.code) {
        case 'FREE_PLAN_IN_GRACE_PERIOD_EXCEEDS_MONTHLY_TESTS':
          return errorsWarning('FREE_PLAN_IN_GRACE_PERIOD_EXCEEDS_MONTHLY_TESTS', {
            limit: warning.limit,
            usedTestsMessage: 'test',
            gracePeriodMessage: gracePeriodMessage(warning.gracePeriodEnds),
            link: billingLink(warning.orgId),
          })
        case 'FREE_PLAN_IN_GRACE_PERIOD_PARALLEL_FEATURE':
          return errorsWarning('FREE_PLAN_IN_GRACE_PERIOD_PARALLEL_FEATURE', {
            gracePeriodMessage: gracePeriodMessage(warning.gracePeriodEnds),
            link: billingLink(warning.orgId),
          })
        case 'FREE_PLAN_EXCEEDS_MONTHLY_TESTS_V2':
          return errorsWarning('PLAN_EXCEEDS_MONTHLY_TESTS', {
            planType: 'free',
            limit: warning.limit,
            usedTestsMessage: 'test',
            link: billingLink(warning.orgId),
          })
        case 'PAID_PLAN_EXCEEDS_MONTHLY_TESTS':
          return errorsWarning('PLAN_EXCEEDS_MONTHLY_TESTS', {
            planType: 'current',
            limit: warning.limit,
            usedTestsMessage: 'test',
            link: billingLink(warning.orgId),
          })
        case 'PLAN_IN_GRACE_PERIOD_RUN_GROUPING_FEATURE_USED':
          return errorsWarning('PLAN_IN_GRACE_PERIOD_RUN_GROUPING_FEATURE_USED', {
            gracePeriodMessage: gracePeriodMessage(warning.gracePeriodEnds),
            link: billingLink(warning.orgId),
          })
        default:
          return errorsWarning('CLOUD_UNKNOWN_CREATE_RUN_WARNING', {
            message: warning.message,
            props: _.omit(warning, 'message'),
          })
      }
    })

    return response
  }).catch((err: any) => {
    debug('failed creating run with status %o',
      _.pick(err, ['name', 'message', 'statusCode', 'stack']))

    switch (err.statusCode) {
      case 401:
        recordKey = hideKeys(recordKey)
        if (!recordKey) {
          // make sure the key is defined, otherwise the error
          // printing logic substitutes the default value {}
          // leading to "[object Object]" :)
          recordKey = 'undefined'
        }

        return throwErr('CLOUD_RECORD_KEY_NOT_VALID', recordKey, projectId)
      case 402: {
        const { code, payload } = err.error

        const limit = _.get(payload, 'limit')
        const orgId = _.get(payload, 'orgId')

        switch (code) {
          case 'FREE_PLAN_EXCEEDS_MONTHLY_TESTS':
            return throwErr('FREE_PLAN_EXCEEDS_MONTHLY_TESTS', {
              limit,
              usedTestsMessage: 'test',
              link: billingLink(orgId),
            })
          case 'PARALLEL_FEATURE_NOT_AVAILABLE_IN_PLAN':
            return throwErr('PARALLEL_FEATURE_NOT_AVAILABLE_IN_PLAN', {
              link: billingLink(orgId),
            })
          case 'RUN_GROUPING_FEATURE_NOT_AVAILABLE_IN_PLAN':
            return throwErr('RUN_GROUPING_FEATURE_NOT_AVAILABLE_IN_PLAN', {
              link: billingLink(orgId),
            })
          case 'AUTO_CANCEL_NOT_AVAILABLE_IN_PLAN':
            return throwErr('CLOUD_AUTO_CANCEL_NOT_AVAILABLE_IN_PLAN', {
              link: billingLink(orgId),
            })
          default:
            return throwErr('CLOUD_UNKNOWN_INVALID_REQUEST', {
              response: err,
              flags: {
                group,
                tags,
                parallel,
                ciBuildId,
              },
            })
        }
      }
      case 404:
        return throwErr('CLOUD_PROJECT_NOT_FOUND', projectId, path.basename(options.configFile))
      case 412:
        return throwErr('CLOUD_INVALID_RUN_REQUEST', err.error)
      case 422: {
        const { code, payload } = err.error

        const runUrl: string = _.get(payload, 'runUrl')

        switch (code) {
          case 'RUN_GROUP_NAME_NOT_UNIQUE':
            return throwErr('CLOUD_RUN_GROUP_NAME_NOT_UNIQUE', {
              group,
              runUrl,
              ciBuildId,
            })
          case 'PARALLEL_GROUP_PARAMS_MISMATCH': {
            const { browserName, browserVersion, osName, osVersion } = platform

            return throwErr('CLOUD_PARALLEL_GROUP_PARAMS_MISMATCH', {
              group,
              runUrl,
              ciBuildId,
              parameters: {
                osName,
                osVersion,
                browserName,
                browserVersion,
                specs,
              },
              payload,
            })
          }
          case 'PARALLEL_DISALLOWED':
            return throwErr('CLOUD_PARALLEL_DISALLOWED', {
              tags,
              group,
              runUrl,
              ciBuildId,
            })
          case 'PARALLEL_REQUIRED':
            return throwErr('CLOUD_PARALLEL_REQUIRED', {
              tags,
              group,
              runUrl,
              ciBuildId,
            })
          case 'ALREADY_COMPLETE':
            return throwErr('CLOUD_ALREADY_COMPLETE', {
              runUrl,
              tags,
              group,
              parallel,
              ciBuildId,
            })
          case 'STALE_RUN':
            return throwErr('CLOUD_STALE_RUN', {
              runUrl,
              tags,
              group,
              parallel,
              ciBuildId,
            })
          case 'AUTO_CANCEL_MISMATCH':
            return throwErr('CLOUD_AUTO_CANCEL_MISMATCH', {
              runUrl,
              tags,
              group,
              parallel,
              ciBuildId,
              autoCancelAfterFailures,
            })
          default:
            return throwErr('CLOUD_UNKNOWN_INVALID_REQUEST', {
              response: err,
              flags: {
                tags,
                group,
                parallel,
                ciBuildId,
              },
            })
        }
      }
      case 500:
      case 503: {
        throw cloudCannotProceedErr({ parallel, ciBuildId, group, err })
      }
      default: {
        const errName: AllCypressErrorNames = parallel ? 'CLOUD_CANNOT_PROCEED_IN_PARALLEL_NETWORK' : 'CLOUD_CANNOT_PROCEED_IN_SERIAL_NETWORK'

        throw getError(errName, {
          response: err,
          flags: {
            group,
            ciBuildId,
          },
        })
      }
    }
  })
})

interface InstanceOptions {
  spec?: null | any
  runId: string
  group: any
  groupId: string
  platform: {
    osCpus: any
    osName: any
    osMemory: any
    osVersion: any
    browserName: any
    browserVersion: any
    browserFamily: any
  }
  parallel?: any
  ciBuildId?: any
  machineId: string
}

async function createInstance (options: InstanceOptions) {
  const { spec, runId, group, groupId, parallel, machineId, ciBuildId, platform } = options

  const resolvedSpec = spec ? getSpecRelativePath(spec) : null

  try {
    return await api.createInstance(runId, {
      spec: resolvedSpec,
      groupId,
      platform,
      machineId,
    })
  } catch (thrown: unknown) {
    const err = thrown instanceof Error ? thrown : new Error(thrown as any)

    debug('failed creating instance %o', {
      stack: err.stack,
    })

    throw cloudCannotProceedErr({
      err,
      group,
      ciBuildId,
      parallel,
    })
  }
}

async function _postInstanceTests ({
  runId,
  instanceId,
  config,
  tests,
  hooks,
  parallel,
  ciBuildId,
  group,
}) {
  try {
    return await api.postInstanceTests({
      runId,
      instanceId,
      config,
      tests,
      hooks,
    })
  } catch (err: unknown) {
    throw cloudCannotProceedErr({ parallel, ciBuildId, group, err })
  }
}

const createRunAndRecordSpecs = (options: any = {}) => {
  const { specPattern,
    specs,
    sys,
    browser,
    projectId,
    config,
    projectRoot,
    runAllSpecs,
    parallel,
    ciBuildId,
    group,
    project,
    onError,
    testingType,
    quiet,
    autoCancelAfterFailures,
    ctx,
    workers,
  } = options
  const recordKey = options.key

  // we want to normalize this to an array to send to API
  const tags = _.split(options.tag, ',')

  return commitInfo.commitInfo(projectRoot)
  .then((git: any) => {
    debugCiInfo('found the following git information')
    debugCiInfo(git)

    const platform = {
      osCpus: sys.osCpus,
      osName: sys.osName,
      osMemory: sys.osMemory,
      osVersion: sys.osVersion,
      browserName: browser.displayName,
      browserVersion: browser.version,
      browserFamily: browser.family,
    }

    telemetry.startSpan({ name: 'record:createRun' })

    // @ts-expect-error TODO: Fix this saying its expecting 0 args
    return createRun({
      projectRoot,
      git,
      specs,
      group,
      tags,
      parallel,
      platform,
      recordKey,
      ciBuildId,
      projectId,
      specPattern,
      testingType,
      configFile: config ? config.configFile : null,
      autoCancelAfterFailures,
      project,
      workers,
    })
    .then((resp) => {
      telemetry.getSpan('record:createRun')?.end()
      if (!resp) {
        // if a forked run, can't record and can't be parallel
        // because the necessary env variables aren't present
        return runAllSpecs({
          parallel: false,
        })
      }

      ctx.actions.currentRecording.startRun(resp.runId)

      const { runUrl, runId, machineId, groupId } = resp
      const protocolCaptureMeta = resp.capture || {}

      let captured: ReturnType<typeof capture.stdout> | null = null
      let instanceId = null
      // FILTER actions arrive per spec, but the rerun indicator is run-level —
      // only surface it once for the whole run.
      let hasShownRerunWarning = false

      const backgroundUploads = new BackgroundUploads()

      const beforeSpecRun = () => {
        telemetry.startSpan({ name: 'record:beforeSpecRun' })
        project.setOnTestsReceived(onTestsReceived)
        backgroundUploads.printFinished()
        capture.restore()

        captured = capture.stdout()

        return createInstance({
          runId,
          group,
          groupId,
          platform,
          parallel,
          ciBuildId,
          machineId,
        })
        .then((resp: any = {}) => {
          instanceId = resp.instanceId
          ctx.actions.currentRecording.startInstance(instanceId)

          // pull off only what we need
          const result = _
          .chain(resp)
          .pick('spec', 'claimedInstances', 'totalInstances')
          .extend({
            estimated: resp.estimatedWallClockDuration,
            instanceId,
          })
          .value()

          telemetry.getSpan('record:beforeSpecRun')?.end()

          return result
        })
      }

      const afterSpecRun = async (spec: any, results: RunResult, config: any) => {
        // don't do anything if we failed to
        // create the instance
        if (!instanceId || results.skippedSpec) {
          return
        }

        telemetry.startSpan({ name: 'record:afterSpecRun' })

        debug('after spec run %o', { spec })

        const resp = await postInstanceResults({
          group,
          config,
          results,
          parallel,
          ciBuildId,
          instanceId,
        })

        if (!resp) {
          return
        }

        debug('postInstanceResults resp %o', resp)
        const { video, screenshots } = results
        const { videoUploadUrl, captureUploadUrl, screenshotUploadUrls } = resp
        const protocolManager: ProtocolManager | undefined = project.protocolManager

        // the next spec resets these, and this spec's uploads finish while it runs
        const specInstanceId: string = instanceId
        const specCaptured = captured

        let preparedUploads: PreparedArtifactUploads

        try {
          preparedUploads = await prepareArtifactUploads({
            runId,
            instanceId: specInstanceId,
            video,
            screenshots,
            videoUploadUrl,
            captureUploadUrl,
            platform,
            projectId,
            spec,
            protocolCaptureMeta,
            protocolSnapshot: protocolManager?.snapshotSpec(),
            screenshotUploadUrls,
            quiet,
          })
        } catch (err) {
          // always attempt to upload stdout
          // even if uploading failed
          await updateInstanceStdout({
            captured: specCaptured,
            instanceId: specInstanceId,
          })

          telemetry.getSpan('record:afterSpecRun')?.end()

          throw err
        }

        await backgroundUploads.start(async (output) => {
          const uploadSpan = telemetry.startSpan({ name: 'record:uploadSpecArtifacts' })

          try {
            await uploadPreparedArtifacts(preparedUploads)
          } finally {
            // always attempt to upload stdout
            // even if uploading failed
            await updateInstanceStdout({
              captured: specCaptured,
              output,
              instanceId: specInstanceId,
            })

            uploadSpan?.end()
          }
        })

        telemetry.getSpan('record:afterSpecRun')?.end()
      }

      const onTestsReceived = async (runnables: any, cb: any) => {
        // we failed createInstance earlier, nothing to do
        if (!instanceId) {
          return cb()
        }

        // runnables will be null when there' no tests
        // this also means runtimeConfig will be missing
        runnables = runnables || {}

        const r = flattenSuiteIntoRunnables(runnables)
        const runtimeConfig = runnables.runtimeConfig
        const resolvedRuntimeConfig = { ...config, ...runtimeConfig }

        const tests = _.chain(r[0])
        .uniqBy('id')
        .map((v) => {
          return _.pick({
            ...v,
            clientId: v.id,
            config: v._testConfig?.unverifiedTestConfig || null,
            title: v._titlePath.map((title) => {
              // sanitize the title which may have been altered by a suite-/test-level
              // browser skip to ensure the original title is used so the test recorded
              // to the cloud is correct registered as a pending test
              const BROWSER_SKIP_TITLE = ' (skipped due to browser)'

              return title.replace(BROWSER_SKIP_TITLE, '')
            }),
            hookIds: v.hooks.map((hook) => hook.hookId),
          },
          'clientId', 'body', 'title', 'config', 'hookIds')
        })
        .value()

        const hooks = _.chain(r[1])
        .uniqBy('hookId')
        .map((v) => {
          return _.pick({
            ...v,
            clientId: v.hookId,
            title: [v.title],
            type: v.hookName,
          },
          'clientId',
          'type',
          'title',
          'body')
        })
        .value()

        try {
          const response = await _postInstanceTests({
            runId,
            instanceId,
            config: resolvedRuntimeConfig,
            tests,
            hooks,
            parallel,
            ciBuildId,
            group,
          })

          if (_.some(response.actions, { type: 'SPEC', action: 'SKIP' })) {
            errorsWarning('CLOUD_CANCEL_SKIPPED_SPEC')

            // set a property on the response so the browser runner
            // knows not to start executing tests
            project.emit('end', { skippedSpec: true, stats: {} })

            // dont call the cb, let the browser hang until it's killed
            return
          }

          // When Cloud sends a per-spec FILTER action (test-level rerun
          // optimization), compute the keep-list of test full titles the browser
          // should execute. `undefined` means no filtering — run the spec in full.
          const filteredTests = getEligibleTestTitles(response.actions)

          // An empty (but defined) keep-list has no eligible tests to filter down
          // to, so the runner/reporter both treat it the same as "no filtering" -
          // don't warn about a rerun optimization that isn't actually taking effect.
          const filterMessage = getFilterMessage(response.actions)

          if (filteredTests?.length && filterMessage && !hasShownRerunWarning) {
            hasShownRerunWarning = true
            errorsWarning('CLOUD_RERUN_FAILED_TESTS', { message: filterMessage })
          }

          cb({ filteredTests })

          // Returned so the project can tell the reporter to omit the skipped
          // (non-executed) tests from what is reported to Cloud.
          return filteredTests
        } catch (err: unknown) {
          onError(err)
          debug('postInstanceTests failed, allowing browser to hang until it is killed: Error %o', { err })
        }
      }

      return runAllSpecs({
        runUrl,
        parallel,
        onTestsReceived,
        beforeSpecRun,
        afterSpecRun,
        afterAllSpecsRun: () => backgroundUploads.drain(),
      })
    })
  })
}

export = {
  createRun,

  createInstance,

  postInstanceResults,

  _postInstanceTests,

  updateInstanceStdout,

  throwIfNoProjectId,

  throwIfIndeterminateCiBuildId,

  throwIfIncorrectCiBuildIdUsage,

  warnIfProjectIdButNoRecordOption,

  throwIfRecordParamsWithoutRecording,

  createRunAndRecordSpecs,

  getCommitFromGitOrCi,
}
