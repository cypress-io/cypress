/* eslint-disable no-console -- `cypress run` reports to the terminal */
import _ from 'lodash'
import pkg from '@packages/root'
import path from 'path'
import chalk from 'chalk'
import Debug from 'debug'
import Bluebird from 'bluebird'
import assert from 'assert'

import recordMode from './record'
import { bundleFromCoordinator, cloudWorkerFromEnv, connectToCoordinator, devServerSpecsToCoordinator, parseShard, reportWorkerFinished, resolveWorkerCount, runTimes, SHARED_DEV_SERVER_PORT_ENV, shardSpecs, startCoordinator, workerHooks } from './run-workers'
import preprocessor from '../plugins/preprocessor'
import { emitSpecsChanged, routeSpecUpdates } from '../plugins/dev-server'
import { randomUUID } from 'crypto'
import * as errors from '../errors'
import { Reporter } from '../reporter'
import browserUtils from '../browsers'
import { openProject } from '../open_project'
import * as videoCapture from '../video_capture'
import { fs, getPath } from '../util/fs'
import runEvents from '../plugins/run_events'
import { endRunOnConfigProcessExit, isConfigProcessExit, wasConfigProcessExitReported } from '../util/config_process_exit'
import * as env from '../util/env'
import trash from '../util/trash'
import { id as randomId } from '../util/random'
import * as system from '../util/system'
import { run as runChromePolicyCheck } from '../util/chrome_policy_check'
import type { SpecWithRelativeRoot, SpecFile, TestingType, OpenProjectLaunchOpts, FoundBrowser, BrowserVideoController, FfmpegVideoControllerOptions, VideoRecording, ProcessOptions, ProtocolManagerShape, AutomationCommands } from '@packages/types'
import type { Cfg, ProjectBase } from '../project-base'
import type { Browser } from '../browsers/types'
import type { Data } from '../util/fs'
import * as printResults from '../util/print-run'
import type { ShardSummary } from '../util/print-run'
import { telemetry } from '@packages/telemetry'
import type { CypressRunResult } from './results'
import { createPublicBrowser, createPublicConfig, createPublicRunResults, createPublicSpec, createPublicSpecResults } from './results'
import { EarlyExitTerminator } from '../util/graceful_crash_handling'
import { passWithNoTests } from './pass-with-no-tests'
import type { EmptyRunOptions } from './pass-with-no-tests'
import type { CypressError } from '@packages/errors'
import { isRunningAsElectronProcess } from '../util/electron-app'

type SetScreenshotMetadata = (data: TakeScreenshotProps) => void
export type ScreenshotMetadata = ReturnType<typeof screenshotMetadata>

type TakeScreenshotProps = any
type RunEachSpec = any
type BeforeSpecRun = any
type AfterSpecRun = any
type AfterAllSpecsRun = () => Promise<void>
type Project = NonNullable<ReturnType<typeof openProject['getProject']>>

let currentSetScreenshotMetadata: SetScreenshotMetadata
let isRunCancelled = false

const debug = Debug('cypress:server:run')

// A flush can stall, such as when Firefox's recorder stops sending chunks partway through a run.
// Capture then ends with the frames that did arrive, so a stall costs each spec a second at most.
export const VIDEO_FLUSH_TIMEOUT_MS = 1000

// WebKit records video through Playwright, which ties each recording to a single page and only
// finalizes the file when that page closes (https://github.com/cypress-io/cypress/issues/23815).
// That conflicts with single-tab mode reusing one page across specs, so when video is enabled
// WebKit recycles the tab per spec instead. See the call sites for each per-spec consequence.
function isWebKitRecordingVideo (browser: Browser, videoRecording?: VideoRecording) {
  return browser.family === 'webkit' && !!videoRecording
}

let earlyExitTerminator = new EarlyExitTerminator()

const relativeSpecPattern = (projectRoot, pattern) => {
  if (typeof pattern === 'string') {
    return pattern.replace(`${projectRoot}/`, '')
  }

  return pattern.map((x) => x.replace(`${projectRoot}/`, ''))
}

const iterateThroughSpecs = function (options: { specs: SpecFile[], runEachSpec: RunEachSpec, beforeSpecRun?: BeforeSpecRun, afterSpecRun?: AfterSpecRun, config: Cfg }) {
  const { specs, runEachSpec, beforeSpecRun, afterSpecRun, config } = options

  const serial = () => {
    return Bluebird.mapSeries(specs, runEachSpec)
  }

  const ranSpecs: SpecFile[] = []

  async function parallelAndSerialWithRecord (runs) {
    const { spec, claimedInstances, totalInstances, estimated, instanceId } = await beforeSpecRun()

    // no more specs to run? then we're done!
    if (!spec) return runs

    // find the actual spec object amongst
    // our specs array since the API sends us
    // the relative name
    const specObject = _.find(specs, { relative: spec })

    if (!specObject) throw new Error(`Unable to find specObject for spec '${spec}'`)

    ranSpecs.push(specObject)

    const results = await runEachSpec(
      specObject,
      claimedInstances - 1,
      totalInstances,
      estimated,
      instanceId,
    )

    runs.push(results)

    await afterSpecRun(specObject, results, config)

    // recurse
    return parallelAndSerialWithRecord(runs)
  }

  if (beforeSpecRun) {
    // if we are running in parallel
    // then ask the server for the next spec
    return parallelAndSerialWithRecord([])
  }

  // else iterate in serial
  return serial()
}

async function getProjectId (project, id) {
  if (id == null) {
    id = env.get('CYPRESS_PROJECT_ID')
  }

  // if we have an ID just use it
  if (id) return id

  try {
    return project.getProjectId()
  } catch (err) {
    // no id no problem
    return null
  }
}

const sumByProp = (runs, prop) => {
  return _.sumBy(runs, prop) || 0
}

async function writeOutput (outputPath, results) {
  if (!outputPath) {
    return
  }

  debug('saving output results %o', { outputPath })

  return fs.outputJson(outputPath, results)
}

const onWarning = (err) => {
  console.log(chalk.yellow(err.message))
}

const openProjectCreate = (projectRoot, socketId, args) => {
  // now open the project to boot the server
  // putting our web client app in headless mode
  // - NO  display server logs (via morgan)
  // - YES display reporter results (via mocha reporter)
  const options = {
    socketId,
    morgan: false,
    report: true,
    isTextTerminal: args.isTextTerminal,
    // pass the list of browsers we have detected when opening a project
    // to give user's plugins file a chance to change it
    browsers: args.browsers,
    onWarning,
    spec: args.spec,
    onError: args.onError,
    record: args.record,
    key: args.key,
  }

  return openProject.create(projectRoot, args, options)
}

async function checkAccess (folderPath) {
  return fs.access(folderPath, fs.constants.W_OK).catch((err) => {
    if (['EACCES', 'EPERM', 'EROFS'].includes(err.code)) {
      // we cannot write due to folder permissions, or read-only filesystem
      return errors.warning('FOLDER_NOT_WRITABLE', folderPath)
    }

    throw err
  })
}

const createAndOpenProject = async (options) => {
  const { projectRoot, projectId, socketId } = options

  await checkAccess(projectRoot)

  const open_project = await openProjectCreate(projectRoot, socketId, options)
  const project = open_project.getProject()

  if (!project) throw new Error('Missing project after openProjectCreate!')

  const [config, _projectId] = await Promise.all([
    project.getConfig(),
    getProjectId(project, projectId),
  ])

  return {
    project,
    config,
    projectId: _projectId,
    // Lazy require'd here, so as to not execute until we're in the electron process
    configFile: require('@packages/data-context').getCtx().lifecycleManager.configFile,
  }
}

const removeOldProfiles = (browser) => {
  return browserUtils.removeOldProfiles(browser)
  .catch((err) => {
    // dont make removing old browsers profiles break the build
    return errors.warning('CANNOT_REMOVE_OLD_BROWSER_PROFILES', err)
  })
}

// with workers, downloadsFolder is this process's worker-<n> subfolder; clear every worker's
const downloadsRoot = (downloadsFolder: string, workers: number) => {
  return workers > 1 && /^worker-\d+$/.test(path.basename(downloadsFolder)) ? path.dirname(downloadsFolder) : downloadsFolder
}

async function trashAssets (config: Cfg, workers: number) {
  if (config.trashAssetsBeforeRuns !== true) {
    return
  }

  try {
    await Promise.all([
      trash.folder(config.videosFolder),
      typeof config.screenshotsFolder === 'string' ? trash.folder(config.screenshotsFolder) : Promise.resolve(),
      trash.folder(downloadsRoot(config.downloadsFolder, workers)),
    ])
  } catch (err) {
    // dont make trashing assets fail the build
    errors.warning('CANNOT_TRASH_ASSETS', err)
  }
}

export async function startVideoRecording (options: { previous?: VideoRecording, project: Project, spec: SpecWithRelativeRoot, videosFolder: string, overwrite: boolean }): Promise<VideoRecording> {
  if (!options.videosFolder) throw new Error('Missing videoFolder for recording')

  async function videoPath (ext: string, suffix: string = '') {
    const specPath = options.spec.relativeToCommonRoot + suffix
    // tslint:disable-next-line
    const data: Data = {
      name: specPath,
      startTime: new Date(), // needed for ts-lint
      viewport: {
        width: 0,
        height: 0,
      },
      specName: '', // this is optional, the getPath will pick up from specPath
      testFailure: false, //  this is only applicable for screenshot, not for video
      testAttemptIndex: 0,
      titles: [],
    }

    return getPath(data, ext, options.videosFolder, options.overwrite)
  }

  const videoName = await videoPath('mp4')
  const compressedVideoName = await videoPath('mp4', '-compressed')

  const outputDir = path.dirname(videoName)

  const onError = _.once((err) => {
    // catch video recording failures and log them out
    // but don't let this affect the run at all
    errors.warning('VIDEO_RECORDING_FAILED', err)

    return undefined
  })

  try {
    await fs.ensureDir(outputDir)
  } catch (err) {
    onError(err)
  }

  if (options.previous) {
    debug('in single-tab mode, re-using previous videoController')

    Object.assign(options.previous.api, {
      videoName,
      compressedVideoName,
      onError,
    })

    await options.previous.controller?.restart().catch(onError)

    return options.previous
  }

  let ffmpegController: BrowserVideoController
  let _ffmpegOpts: FfmpegVideoControllerOptions | undefined

  const videoRecording: VideoRecording = {
    api: {
      onError,
      videoName,
      compressedVideoName,
      async useFfmpegVideoController (ffmpegOpts) {
        _ffmpegOpts = ffmpegOpts || _ffmpegOpts
        ffmpegController = await videoCapture.start({ ...videoRecording.api, webmInput: _ffmpegOpts?.webmInput })

        // This wrapper enables re-binding writeVideoFrame to a new video stream when running in single-tab mode.
        const controllerWrap: BrowserVideoController = {
          ...ffmpegController,
          writeVideoFrame: function writeVideoFrameWrap (data) {
            if (!ffmpegController) throw new Error('missing ffmpegController in writeVideoFrameWrap')

            return ffmpegController.writeVideoFrame(data)
          },
          async flushFrames () {
            // A flush that outlives its timeout must not write into the next spec's video, which
            // single-tab mode records through this same wrapper
            const flushingController = ffmpegController

            await _ffmpegOpts?.flushFrames?.((data) => flushingController.writeVideoFrame(data, { final: true }))
          },
          get startedVideoCapture () {
            return ffmpegController.startedVideoCapture
          },
          async restart () {
            await videoRecording.api.useFfmpegVideoController(_ffmpegOpts)
          },
        }

        videoRecording.api.useVideoController(controllerWrap)

        return controllerWrap
      },
      useVideoController (videoController) {
        debug('setting videoController for videoRecording %o', videoRecording)
        videoRecording.controller = videoController
      },
      onProjectCaptureVideoFrames (fn) {
        // browsers that capture video through the project event emitter (e.g. Firefox via the
        // driver's getUserMedia recorder) re-register a handler for each spec, since the browser
        // — and thus the project — is reused across specs. Remove any previous handler first so
        // frames are only ever written to the current spec's video controller and listeners don't
        // accumulate across specs.
        options.project.removeAllListeners('capture:video:frames')
        options.project.on('capture:video:frames', fn)
      },
    },
    controller: undefined,
  }

  options.project.videoRecording = videoRecording

  debug('created videoRecording %o', { videoRecording })

  return videoRecording
}

const warnVideoCaptureFailed = (err) => {
  // log that capturing video was attempted
  // but failed and don't let this change the run exit code
  errors.warning('VIDEO_CAPTURE_FAILED', err)
}

const warnVideoCompressionFailed = (err) => {
  // log that compression was attempted
  // but failed and don't let this change the run exit code
  errors.warning('VIDEO_COMPRESSION_FAILED', err)
}

async function compressRecording (options: { quiet: boolean, videoCompression: number | boolean, processOptions: Omit<ProcessOptions, 'videoCompression'> }) {
  debug('ending the video recording %o', options)

  // once this ended promises resolves
  // then begin compressing the file
  // don't compress anything if videoCompress is off
  // or we've been told not to upload the video
  if (options.videoCompression === false || options.videoCompression === 0) {
    debug('skipping compression')

    // the getSafePath used to get the compressedVideoName creates the file
    // in order to check if the path is safe or not. So here, if the compressed
    // file exists, we remove it as compression is not enabled
    if (fs.existsSync(options.processOptions.compressedVideoName)) {
      await fs.remove(options.processOptions.compressedVideoName)
    }

    return
  }

  // if a user passes in videoCompression='true' into their config, coerce the value
  // to the default CRF value which is 32
  if (options.videoCompression === true) {
    debug('coercing compression to 32 CRF')
    options.videoCompression = 32
  }

  const processOptions: ProcessOptions = {
    ...options.processOptions,
    videoCompression: Number(options.videoCompression),
  }

  function continueWithCompression (onProgress?: (progress: number) => void) {
    return videoCapture.compress({ ...processOptions, onProgress })
  }

  if (options.quiet) {
    return continueWithCompression()
  }

  const { onProgress } = printResults.displayVideoCompressionProgress(processOptions)

  return continueWithCompression(onProgress)
}

function launchBrowser (options: { browser: Browser, spec: SpecWithRelativeRoot, setScreenshotMetadata: SetScreenshotMetadata, screenshots: ScreenshotMetadata[], projectRoot: string, shouldLaunchNewTab: boolean, onError: (err: Error) => void, videoRecording?: VideoRecording, protocolManager?: ProtocolManagerShape }) {
  const { browser, spec, setScreenshotMetadata, screenshots, projectRoot, shouldLaunchNewTab, onError, protocolManager } = options

  const warnings = {}

  const browserOpts: OpenProjectLaunchOpts = {
    protocolManager,
    projectRoot,
    shouldLaunchNewTab,
    onError,
    videoApi: options.videoRecording?.api,
    automationMiddleware: {
      onBeforeRequest<T extends keyof AutomationCommands> (message: T, data: AutomationCommands[T]['dataType']): Promise<AutomationCommands[T]['returnType']> {
        if (message === 'take:screenshot') {
          setScreenshotMetadata(data)
        }

        return Promise.resolve()
      },
      onAfterResponse: (message, data, resp) => {
        if (message === 'take:screenshot' && resp) {
          const existingScreenshot = _.findIndex(screenshots, { path: resp.path })

          if (existingScreenshot !== -1) {
            // NOTE: saving screenshots to the same path will overwrite the previous one
            // so we shouldn't report more screenshots than exist on disk.
            // this happens when cy.screenshot is used in a retried test
            screenshots.splice(existingScreenshot, 1, screenshotMetadata(data, resp))
          } else {
            screenshots.push(screenshotMetadata(data, resp))
          }
        }

        return resp
      },
    },
    onWarning: (err) => {
      const { message } = err

      // if this warning has already been
      // seen for this browser launch then
      // suppress it
      if (warnings[message]) return

      warnings[message] = err
      onWarning(err)
    },
  }

  return openProject.launch(browser, spec, browserOpts)
}

async function listenForProjectEnd (project: ProjectBase, exit: boolean): Promise<any> {
  if (globalThis.CY_TEST_MOCK?.listenForProjectEnd) return Promise.resolve(globalThis.CY_TEST_MOCK.listenForProjectEnd)

  // if exit is false, we need to intercept the resolution of tests - whether
  // an early exit with intermediate results, or a full run.
  return new Promise((resolve, reject) => {
    Promise.race([
      new Promise((res) => {
        project.once('end', (results) => {
          debug('project ended with results %o', results)
          // If the project ends and the spec is skipped, treat the run as cancelled
          // as we do not want to update the dev server unnecessarily for justInTimeCompile.
          if (results?.skippedSpec) {
            isRunCancelled = true
          }

          res(results)
        })
      }),
      earlyExitTerminator.waitForEarlyExit(project),
    ]).then((results) => {
      if (exit === false) {
        console.log('not exiting due to options.exit being false')
      } else {
        resolve(results)
      }
    }).catch((err) => {
      reject(err)
    })
  })
}

async function waitForBrowserToConnect (options: { project: Project, socketId: string, onError: (err: Error) => void, spec: SpecWithRelativeRoot, isFirstSpecInBrowser: boolean, testingType: string, experimentalSingleTabRunMode: boolean, browser: Browser, screenshots: ScreenshotMetadata[], projectRoot: string, shouldLaunchNewTab: boolean, webSecurity: boolean, videoRecording?: VideoRecording, protocolManager?: ProtocolManagerShape }) {
  if (globalThis.CY_TEST_MOCK?.waitForBrowserToConnect) return Promise.resolve()

  const { project, socketId, onError, spec, browser, protocolManager } = options
  const browserTimeout = Number(process.env.CYPRESS_INTERNAL_BROWSER_CONNECT_TIMEOUT || 60000)
  let browserLaunchAttempt = 1

  // without this the run mode is only setting new spec
  // path for next spec in launch browser.
  // we need it to run on every spec even in single browser mode
  currentSetScreenshotMetadata = (data) => {
    data.specName = spec.relativeToCommonRoot

    return data
  }

  // TODO: remove the need to extend options and avoid the type error
  // @ts-expect-error - setScreenshotMetadata is not declared on the run options type
  options.setScreenshotMetadata = (data) => {
    return currentSetScreenshotMetadata(data)
  }

  // WebKit + video recycles the tab per spec via the standard new-tab path (connectToNewSpec, see
  // isWebKitRecordingVideo), so skip the in-place single-tab navigation and fall through to it.
  if (options.experimentalSingleTabRunMode && options.testingType === 'component' && !options.isFirstSpecInBrowser && !isWebKitRecordingVideo(browser, options.videoRecording)) {
    // reset browser state to match default behavior when opening/closing a new tab
    const resetBrowserStateStartedAt = Date.now()

    await openProject.resetBrowserState()

    debug('resetBrowserState completed in %dms', Date.now() - resetBrowserStateStartedAt)

    // Send the new telemetry context to the browser to set the parent/child relationship appropriately for tests
    if (telemetry.isEnabled()) {
      openProject.updateTelemetryContext(JSON.stringify(telemetry.getActiveContextObject()))
    }

    // since we aren't going to be opening a new tab,
    // we need to tell the protocol manager to reconnect to the existing browser
    if (protocolManager) {
      await openProject.connectProtocolToBrowser({ browser, foundBrowsers: project.options.browsers, protocolManager })
    }

    // since we aren't re-launching the browser, we have to navigate to the next spec instead
    debug('navigating to next spec %s', createPublicSpec(spec))

    return openProject.changeUrlToSpec(spec)
  }

  const wait = async () => {
    telemetry.startSpan({ name: `waitForBrowserToConnect:attempt:${browserLaunchAttempt}` })

    debug('waiting for socket to connect and browser to launch...')

    const coreData = require('@packages/data-context').getCtx().coreData

    if (coreData.didBrowserPreviouslyHaveUnexpectedExit) {
      debug(`browser previously exited. Setting shouldLaunchNewTab=false to recreate the correct browser automation clients.`)
      options.shouldLaunchNewTab = false
      coreData.didBrowserPreviouslyHaveUnexpectedExit = false
    }

    async function retryOnError (err: CypressError) {
      telemetry.getSpan(`waitForBrowserToConnect:attempt:${browserLaunchAttempt}`)?.end()
      console.log('')

      // always first close the open browsers
      // before retrying or dieing
      await openProject.closeBrowser()

      if (browserLaunchAttempt === 1 || browserLaunchAttempt === 2) {
        // try again up to 3 attempts
        const word = browserLaunchAttempt === 1 ? 'Retrying...' : 'Retrying again...'

        errors.warning('TESTS_DID_NOT_START_RETRYING', word)

        browserLaunchAttempt += 1

        return await wait()
      }

      err = errors.get('TESTS_DID_NOT_START_FAILED')
      errors.log(err)

      onError(err)
    }

    return Bluebird.all([
      waitForSocketConnection(project, socketId),
      // TODO: remove the need to extend options and coerce this type
      launchBrowser(options as typeof options & { setScreenshotMetadata: SetScreenshotMetadata }),
    ])
    .timeout(browserTimeout)
    .then(() => {
      telemetry.getSpan(`waitForBrowserToConnect:attempt:${browserLaunchAttempt}`)?.end()
    })
    .catch((err) => {
      const isTimeout = err instanceof Bluebird.TimeoutError
      const isFirefoxConnect = (err as CypressError)?.type === 'FIREFOX_COULD_NOT_CONNECT'

      if (isTimeout || isFirefoxConnect) {
        debug('Catch on waitForBrowserToConnect: %s', isTimeout ? 'timeout' : 'firefox could not connect')

        return retryOnError(err as CypressError)
      }

      throw err
    })
  }

  return wait()
}

function waitForSocketConnection (project: Project, id: string) {
  if (globalThis.CY_TEST_MOCK?.waitForSocketConnection) return

  debug('waiting for socket connection... %o', { id })

  return new Promise<void>((resolve, reject) => {
    const fn = function (socketId) {
      debug('got socket connection %o', { id: socketId })

      if (socketId === id) {
        // remove the event listener if we've connected
        project.removeListener('socket:connected', fn)

        debug('socket connected', { socketId })

        // resolve the promise
        return resolve()
      }
    }

    // when a socket connects verify this
    // is the one that matches our id!
    return project.on('socket:connected', fn)
  })
}

// https://github.com/cypress-io/cypress/issues/2370
// The browser may not have sent a frame of the run's final state yet, so ask it for one before capture ends
export async function flushVideoFrames (videoController: BrowserVideoController) {
  if (!videoController.flushFrames) return

  const span = telemetry.startSpan({ name: 'video:capture:flushFrames' })

  try {
    await Bluebird.resolve(videoController.flushFrames()).timeout(VIDEO_FLUSH_TIMEOUT_MS)
    debug('flushed final video frames')
  } catch (err) {
    debug('flushing final video frames failed, ending capture with the frames received so far: %o', err)
  }

  span?.end()
}

async function waitForTestsToFinishRunning (options: { project: Project, browser: Browser, screenshots: ScreenshotMetadata[], videoCompression: number | boolean, exit: boolean, spec: SpecWithRelativeRoot, estimated: number, quiet: boolean, config: Cfg, shouldKeepTabOpen: boolean, isLastSpec: boolean, testingType: TestingType, videoRecording?: VideoRecording, protocolManager?: ProtocolManagerShape }) {
  if (globalThis.CY_TEST_MOCK?.waitForTestsToFinishRunning) return Promise.resolve(globalThis.CY_TEST_MOCK.waitForTestsToFinishRunning)

  const { project, browser, screenshots, videoRecording, videoCompression, exit, spec, estimated, quiet, config, shouldKeepTabOpen, isLastSpec, testingType, protocolManager } = options

  const results = await listenForProjectEnd(project, exit)

  debug('received project end')

  _.defaults(results, {
    error: null,
    hooks: null,
    tests: null,
    video: null,
    screenshots: null,
    reporterStats: null,
  })

  // Cypress Cloud told us to skip this spec
  const skippedSpec = results.skippedSpec

  const videoController = videoRecording?.controller

  debug('received videoController %o', { videoController })

  if (videoController && !skippedSpec) {
    await flushVideoFrames(videoController)
  }

  if (screenshots) {
    results.screenshots = screenshots
  }

  results.spec = spec

  const { tests } = results
  const attempts = _.flatMap(tests, (test) => test.attempts)

  let videoCaptureFailed = false

  // if we have a video recording
  if (videoController) {
    results.video = videoRecording!.api.videoName

    if (tests && tests.length) {
      // always set the video timestamp on tests
      Reporter.setVideoTimestamp(videoController.startedVideoCapture, attempts)
    }

    try {
      await videoController.endVideoCapture(!skippedSpec)
      debug('ended video capture')
    } catch (err) {
      videoCaptureFailed = true
      warnVideoCaptureFailed(err)
    }

    telemetry.getSpan('video:capture')?.setAttributes({ videoCaptureFailed })?.end()
  }

  const afterSpecSpan = telemetry.startSpan({ name: 'lifecycle:after:spec' })

  const [publicSpec, publicResults] = createPublicSpecResults(spec, results)

  debug('spec results: %o', publicResults)

  debug('execute after:spec')

  await runEvents.execute('after:spec', publicSpec, publicResults)
  afterSpecSpan?.end()

  await protocolManager?.afterSpec()

  const videoName = videoRecording?.api.videoName
  const videoExists = videoName && await fs.pathExists(videoName)

  if (!videoExists) {
    // the video file no longer exists at the path where we expect it,
    // possibly because the user deleted it in the after:spec event
    debug(`No video found after spec ran - skipping compression. Video path: ${videoName}`)

    const compressedVideoName = videoRecording?.api.compressedVideoName

    if (compressedVideoName) {
      try {
        debug('removing compressed video file: %s', compressedVideoName)
        await fs.remove(compressedVideoName)
      } catch (err) {
        debug('Error removing compressed video file: %o', err)
      }
    }

    results.video = null
  }

  if (!quiet && !skippedSpec) {
    printResults.displayResults(results, estimated)
  }

  // @ts-expect-error experimentalSingleTabRunMode only exists on the CT-specific config type
  const usingExperimentalSingleTabMode = testingType === 'component' && config.experimentalSingleTabRunMode

  debug('post-spec teardown %o', { usingExperimentalSingleTabMode, isLastSpec, testingType, videoExists, isWebKitRecordingVideo: isWebKitRecordingVideo(browser, videoRecording) })

  // WebKit + video already closed the page (and the runner socket) in endVideoCapture, so destroyAut
  // would wait forever for an 'aut:destroy:complete' reply that never arrives. The tab is recreated
  // per spec anyway (see isWebKitRecordingVideo), so skip it.
  if (usingExperimentalSingleTabMode && !isLastSpec && !isWebKitRecordingVideo(browser, videoRecording)) {
    debug('single-tab mode: destroying AUT before next spec')
    await project.server.destroyAut()

    // Even though single-tab mode intentionally keeps the same browser tab open
    // between specs, we still need to reset the server's network/proxy state so it
    // does not leak across specs. The default per-tab flow does this (below) via
    // project.server.reset() after the tab is closed, which clears the pre-request
    // correlation queue, response buffers, service worker manager, remote states,
    // and stored credentials. Skipping it in single-tab mode allowed that state to
    // accumulate over long runs, producing rare, order-dependent failures.
    // See: https://github.com/cypress-io/cypress/issues/24146
    debug('resetting server state between specs in single-tab run mode')
    project.server.reset()
  }

  // we do not support experimentalSingleTabRunMode for e2e. We always want to close the tab on the last spec to ensure that things get cleaned up properly at the end of the run
  if (!usingExperimentalSingleTabMode || isLastSpec) {
    debug('attempting to close the browser tab')

    const resetTabsStartedAt = Date.now()

    await openProject.resetBrowserTabsForNextSpec(shouldKeepTabOpen)

    debug('resetBrowserTabsForNextSpec completed in %dms', Date.now() - resetTabsStartedAt)

    debug('resetting server state')

    project.server.reset()
  }

  let videoCompressionFailed = false

  if (videoExists && !skippedSpec && !videoCaptureFailed) {
    const span = telemetry.startSpan({ name: 'video:compression' })
    const chaptersConfig = videoCapture.generateFfmpegChaptersConfig(results.tests)

    printResults.printVideoHeader()

    try {
      debug('compressing recording')

      span?.setAttributes({
        videoName,
        videoCompressionString: videoCompression.toString(),
        compressedVideoName: videoRecording.api.compressedVideoName,
      })

      await compressRecording({
        quiet,
        videoCompression,
        processOptions: {
          compressedVideoName: videoRecording.api.compressedVideoName,
          videoName,
          chaptersConfig,
          ...(videoRecording.controller!.postProcessFfmpegOptions || {}),
        },
      })
    } catch (err) {
      videoCompressionFailed = true
      warnVideoCompressionFailed(err)
    }
    span?.end()
  }

  // only fail to print the video if capturing the video fails.
  // otherwise, print the video path to the console if it exists regardless of whether compression fails or not
  if (!videoCaptureFailed && videoExists) {
    printResults.printVideoPath(videoName)
  }

  if (videoCaptureFailed || videoCompressionFailed) {
    results.video = null
  }

  // the early exit terminator persists between specs,
  // so if this spec crashed, the next one will report as
  // a crash too unless it is reset. Would like to not rely
  // on closure, but threading through fn props via options is also not
  // great.
  earlyExitTerminator = new EarlyExitTerminator()

  return results
}

function screenshotMetadata (data: any, resp: any) {
  return {
    screenshotId: randomId(),
    name: data.name || null,
    testId: data.testId,
    testAttemptIndex: data.testAttemptIndex,
    takenAt: resp.takenAt,
    path: resp.path,
    height: resp.dimensions.height,
    width: resp.dimensions.width,
    pathname: undefined as string | undefined,
  }
}

async function runSpecs (options: { config: Cfg, browser: Browser, sys: any, headed: boolean, outputPath: string, specs: SpecWithRelativeRoot[], specPattern: string | RegExp | string[], beforeSpecRun?: BeforeSpecRun, afterSpecRun?: AfterSpecRun, afterAllSpecsRun?: AfterAllSpecsRun, runUrl?: string, parallel?: boolean, group?: string, tag?: string, autoCancelAfterFailures?: number | false, testingType: TestingType, quiet: boolean, project: Project, onError: (err: Error) => void, exit: boolean, socketId: string, webSecurity: boolean, projectRoot: string, protocolManager?: ProtocolManagerShape, isWorker?: boolean, collectRuns?: (ownRuns: any[]) => Promise<any[]>, startWorkers?: () => void, shard?: ShardSummary } & Pick<Cfg, 'video' | 'videoCompression' | 'videosFolder'>) {
  if (globalThis.CY_TEST_MOCK?.runSpecs) return globalThis.CY_TEST_MOCK.runSpecs

  const { config, browser, sys, headed, outputPath, specs, specPattern, beforeSpecRun, afterSpecRun, afterAllSpecsRun, runUrl, parallel, group, tag, autoCancelAfterFailures, protocolManager, isWorker, collectRuns, startWorkers, shard } = options

  const isHeadless = !headed

  browser.isHeadless = isHeadless
  browser.isHeaded = !isHeadless

  if (!options.quiet && !isWorker) {
    printResults.displayRunStarting({
      config,
      specs,
      group,
      tag,
      runUrl,
      browser,
      parallel,
      specPattern,
      autoCancelAfterFailures,
      shard,
    })
  }

  let isFirstSpecInBrowser = true

  async function runEachSpec (spec: SpecWithRelativeRoot, index: number, length: number, estimated: number, instanceId: string) {
    const span = telemetry.startSpan({
      name: 'run:spec',
      active: true,
    })

    span?.setAttributes({
      specName: spec.name,
      type: spec.specType,
      firstSpec: isFirstSpecInBrowser,
    })

    await protocolManager?.beforeSpec({
      ...spec,
      instanceId,
    })

    if (!options.quiet) {
      printResults.displaySpecHeader(spec.relativeToCommonRoot, index + 1, length, estimated)
    }

    const isJustInTimeCompile = options.testingType === 'component' && config.justInTimeCompile

    // Only update the dev server if the run is not cancelled
    if (isJustInTimeCompile) {
      if (isRunCancelled) {
        // TODO: this logic to skip updating the dev-server on cancel needs a system-test before the feature goes generally available.
        debug(`isJustInTimeCompile=true and run is cancelled. Not updating dev server with spec ${spec.absolute}.`)
      } else {
        const ctx = require('@packages/data-context').getCtx()

        // If in run mode, we need to update the dev server with our spec.
        // in open mode, this happens in the browser through the web socket, but we do it here in run mode
        // to try and have it happen as early as possible to make the test run as fast as possible.
        // NOTE: this is a no-op for @cypress/vite-dev-server and only applies to @cypress/webpack-dev-server
        // since just-in-time compile does not apply to vite.
        await ctx._apis.projectApi.getDevServer().updateSpecs([spec], { neededForJustInTimeCompile: true })
      }
    }

    const { results, browserNeedsRelaunch } = await runSpec(config, spec, options, estimated, isFirstSpecInBrowser, index === length - 1)

    isFirstSpecInBrowser = browserNeedsRelaunch

    span?.end()

    return results
  }

  const beforeRunDetails = {
    browser,
    config,
    cypressVersion: pkg.version,
    group,
    parallel,
    runUrl,
    specs,
    specPattern,
    system: _.pick(sys, 'osName', 'osVersion'),
    tag,
    autoCancelAfterFailures,
  }

  const runSpan = telemetry.startSpan({ name: 'run' })

  runSpan?.setAttributes({
    recordEnabled: !!runUrl,
    ...(runUrl && {
      recordOpts: JSON.stringify({
        runUrl,
        parallel,
        group,
        tag,
        autoCancelAfterFailures,
      }),
    }),
  })

  const beforeRunSpan = telemetry.startSpan({ name: 'lifecycle:before:run' })

  if (!isWorker) {
    await runEvents.execute('before:run', beforeRunDetails)
  }

  startWorkers?.()

  beforeRunSpan?.end()

  let ownRuns: Awaited<ReturnType<typeof iterateThroughSpecs>>

  try {
    ownRuns = await iterateThroughSpecs({
      specs,
      config,
      runEachSpec,
      afterSpecRun,
      beforeSpecRun,
    })
  } finally {
    // record mode uploads a spec's artifacts while later specs run
    await afterAllSpecsRun?.()
  }

  const runs = collectRuns ? await collectRuns(ownRuns) : ownRuns

  const results: CypressRunResult = {
    status: 'finished',
    ...runTimes(runs, { concurrent: collectRuns != null }),
    totalSuites: sumByProp(runs, 'stats.suites'),
    totalTests: sumByProp(runs, 'stats.tests'),
    totalPassed: sumByProp(runs, 'stats.passes'),
    totalPending: sumByProp(runs, 'stats.pending'),
    totalFailed: sumByProp(runs, 'stats.failures'),
    totalSkipped: sumByProp(runs, 'stats.skipped'),
    runs,
    browserPath: browser.path,
    browserName: browser.name,
    browserVersion: browser.version,
    osName: sys.osName,
    osVersion: sys.osVersion,
    cypressVersion: pkg.version,
    runUrl,
    config,
  }

  const afterRunSpan = telemetry.startSpan({ name: 'lifecycle:after:run' })

  const publicResults = createPublicRunResults(results)

  debug('final results of all runs: %o', publicResults)

  if (!isWorker) {
    await runEvents.execute('after:run', publicResults)
  }

  afterRunSpan?.end()

  if (!isWorker) {
    await writeOutput(outputPath, publicResults)
  }

  runSpan?.end()

  return results
}

async function runSpec (config, spec: SpecWithRelativeRoot, options: { project: Project, browser: Browser, onError: (err: Error) => void, config: Cfg, quiet: boolean, exit: boolean, testingType: TestingType, socketId: string, webSecurity: boolean, projectRoot: string, protocolManager?: ProtocolManagerShape } & Pick<Cfg, 'video' | 'videosFolder' | 'videoCompression'>, estimated, isFirstSpecInBrowser, isLastSpec) {
  const { project, browser, onError } = options
  // waitForTestsToFinishRunning replaces the terminator once this spec finishes
  const specEarlyExitTerminator = earlyExitTerminator

  const { isHeadless } = browser

  debug('about to run spec %o', {
    spec: createPublicSpec(spec),
    isHeadless,
    browser: createPublicBrowser(browser),
  })

  if (browser.family !== 'chromium' && !options.config.chromeWebSecurity) {
    console.log('')
    errors.warning('CHROME_WEB_SECURITY_NOT_SUPPORTED', browser.family)
  }

  const screenshots = []

  async function getVideoRecording () {
    if (!options.video) return undefined

    const opts = { project, spec, videosFolder: options.videosFolder, overwrite: options.config.trashAssetsBeforeRuns }

    telemetry.startSpan({ name: 'video:capture' })

    // WebKit + video can't reuse a controller across specs (its page-scoped video is finalized on
    // close), so create a fresh recording per spec (see isWebKitRecordingVideo).
    if (config.experimentalSingleTabRunMode && !isFirstSpecInBrowser && project.videoRecording && !isWebKitRecordingVideo(browser, project.videoRecording)) {
      // in single-tab mode, only the first spec needs to create a videoRecording object
      // which is then re-used between specs
      return await startVideoRecording({ ...opts, previous: project.videoRecording })
    }

    return await startVideoRecording(opts)
  }

  const videoRecording = await getVideoRecording()

  // we know we're done running headlessly
  // when the renderer has connected and
  // finishes running all of the tests.

  const [results] = await Promise.all([
    waitForTestsToFinishRunning({
      spec,
      config,
      project,
      browser,
      estimated,
      screenshots,
      videoRecording,
      exit: options.exit,
      testingType: options.testingType,
      videoCompression: options.videoCompression,
      quiet: options.quiet,
      shouldKeepTabOpen: !isLastSpec,
      isLastSpec,
      protocolManager: options.protocolManager,
    }),
    waitForBrowserToConnect({
      spec,
      project,
      browser,
      screenshots,
      onError: (...args) => {
        debug('onError from runSpec')
        onError(...args)
      },
      videoRecording,
      socketId: options.socketId,
      webSecurity: options.webSecurity,
      projectRoot: options.projectRoot,
      testingType: options.testingType,
      isFirstSpecInBrowser,
      experimentalSingleTabRunMode: config.experimentalSingleTabRunMode,
      shouldLaunchNewTab: !isFirstSpecInBrowser,
      protocolManager: options.protocolManager,
    }),
  ])

  const { exitErrorType } = specEarlyExitTerminator

  return { results, browserNeedsRelaunch: exitErrorType === 'BROWSER_CRASHED' || exitErrorType === 'TESTS_DID_NOT_START_FAILED' }
}

export interface ReadyOptions {
  autoCancelAfterFailures: number | false
  browser: string
  browsers?: FoundBrowser[]
  ciBuildId: string
  cwd?: string
  exit: boolean
  group: string
  headed: boolean
  key: string
  onError?: (err: Error) => void
  outputPath: string
  parallel: boolean
  projectRoot?: string
  quiet: boolean
  record: boolean
  socketId: string
  spec: string | RegExp | string[]
  tag: string
  testingType: TestingType
  webSecurity: boolean
  passWithNoTests: boolean
  workers?: number
  workerIndex?: number
  shard?: string
}

async function ready (options: ReadyOptions) {
  debug('run mode ready with options %o', options)

  if (process.env.ELECTRON_RUN_AS_NODE && !process.env.DISPLAY) {
    debug('running electron as a node process without xvfb')
  }

  _.defaults(options, {
    isTextTerminal: true,
    browser: 'electron',
    quiet: false,
  })

  // projectRoot can be undefined when --project/--run-project is omitted, or when
  // argv parsing leaves project as a boolean (for example `--project` with no
  // path). Fall back to cwd here rather than in args.ts, which would
  // incorrectly set currentProject in global open mode and bypass the Launchpad
  // project picker.
  options.projectRoot = options.projectRoot ?? String(options.cwd ?? process.cwd())
  const projectRoot = options.projectRoot
  const isWorker = options.workerIndex != null
  // spawned workers run whatever the coordinator hands them, so only it splits the specs
  const shard = !isWorker && options.shard != null ? parseShard(options.shard) : undefined

  if (shard && options.record) {
    errors.throwErr('SHARD_WITH_RECORD')
  }

  if (!isWorker && options.exit === false && options.workers != null && resolveWorkerCount(options.workers) > 1) {
    errors.throwErr('WORKERS_WITH_NO_EXIT')
  }

  const usesWorkers = isWorker || (options.workers != null && options.workers !== 1)

  const { record, key, ciBuildId, parallel, group, browser: browserName, tag, testingType, socketId, autoCancelAfterFailures } = options

  assert(socketId)

  // this needs to be a closure over `exitEarly` and not a reference
  // because `exitEarly` gets overwritten in `listenForProjectEnd`
  // TODO: refactor this so we don't need to extend options

  const onError = options.onError = (err) => {
    debug('onError', new Error().stack)

    if (isConfigProcessExit(err)) {
      return endRunOnConfigProcessExit(err)
    }

    if (wasConfigProcessExitReported()) {
      return
    }

    earlyExitTerminator.exitEarly(err)
  }

  // alias and coerce to null
  const specPatternFromCli = options.spec || null

  // ensure the project exists
  // and open up the project
  // Use the data context's cached detection so browsers are detected once per run
  const browsers: FoundBrowser[] = await require('@packages/data-context').getCtx().browser.machineBrowsers()

  debug('found all system browsers %o', browsers.map(createPublicBrowser))
  // TODO: refactor this so we don't need to extend options
  options.browsers = browsers

  const { project, projectId, config, configFile } = await createAndOpenProject(options)

  debug('project created and opened with config %o', createPublicConfig(config))

  // if we have a project id and a key but record hasnt been given
  recordMode.warnIfProjectIdButNoRecordOption(projectId, options)
  recordMode.throwIfRecordParamsWithoutRecording(record, ciBuildId, parallel, group, tag, autoCancelAfterFailures)

  if (record) {
    recordMode.throwIfNoProjectId(projectId, configFile)

    // Cloud joins a host's workers into one run from the host id they send, so it decides whether their build id flags fit
    if (!usesWorkers) {
      recordMode.throwIfIncorrectCiBuildIdUsage(ciBuildId, parallel, group)
      recordMode.throwIfIndeterminateCiBuildId(ciBuildId, parallel, group)
    }
  }

  // user code might have modified list of allowed browsers
  // but be defensive about it
  const userBrowsers = _.get(config, 'resolved.browsers.value', browsers)

  let specPattern = specPatternFromCli || config.specPattern

  specPattern = relativeSpecPattern(projectRoot, specPattern)

  const workers = isWorker || options.workers == null ? 1 : resolveWorkerCount(options.workers)

  const [sys, browser] = await Promise.all([
    system.info(),
    (async () => {
      const browser = await browserUtils.ensureAndGetByNameOrPath(browserName, false, userBrowsers)

      await removeOldProfiles(browser)

      return browser
    })(),
    isWorker ? undefined : trashAssets(config, workers),
  ])

  const allSpecs = project.ctx.project.specs
  const specs = shard ? shardSpecs(allSpecs, shard) : allSpecs
  const shardSummary = shard ? { ...shard, of: allSpecs.length } : undefined

  if (!specs.length) {
    // with more shards than specs, some shards have nothing to run
    if (options.passWithNoTests || (shard && allSpecs.length)) {
      const results = await passWithNoTests({
        ...options,
        specs,
        specPattern,
        config,
        browser,
        shard: shardSummary,
      } as EmptyRunOptions)

      await writeOutput(options.outputPath, createPublicRunResults(results))

      return results
    }

    errors.throwErr('NO_SPECS_FOUND', projectRoot, String(specPattern))
  }

  if (specPatternFromCli) {
    const rawPatterns = Array.isArray(specPattern) ? specPattern : [specPattern as string]
    // relativeSpecPattern uses a forward-slash concat and may not strip Windows absolute paths;
    // fall back to path.relative for any pattern that remains absolute.
    const relativePatterns = rawPatterns.map((p) => path.isAbsolute(p) ? path.relative(projectRoot, p) : p)
    const unmatchedPatterns = project.ctx.project.getUnmatchedPatterns(relativePatterns, allSpecs)

    if (unmatchedPatterns.length > 0) {
      errors.warning('SPEC_FILE_NOT_FOUND', projectRoot, unmatchedPatterns)
    }
  }

  if (browser.unsupportedVersion && browser.warning) {
    errors.throwErr('UNSUPPORTED_BROWSER_VERSION', browser.warning)
  }

  if (browser.family === 'chromium') {
    runChromePolicyCheck(onWarning)
  }

  const coordinator = workers > 1 ? startCoordinator({
    specs,
    workers,
    record: record ? { hostId: randomUUID() } : undefined,
    bundle: (filePath) => preprocessor.getFile(filePath, config),
    // component testing sets baseUrl to the dev server it started
    devServer: testingType === 'component' && config.baseUrl ? { port: Number(new URL(config.baseUrl).port), updateSpecs: emitSpecsChanged } : undefined,
    runAsNode: browser.name !== 'electron',
  }) : undefined

  if (coordinator && testingType === 'component') {
    routeSpecUpdates((specs, options) => {
      return options?.neededForJustInTimeCompile ? coordinator.compileDevServerSpecs() : emitSpecsChanged(specs, options)
    })
  }

  const coordinatorChannel = isWorker ? connectToCoordinator() : undefined

  if (coordinatorChannel) {
    preprocessor.setBundleSource(bundleFromCoordinator(coordinatorChannel))

    if (process.env[SHARED_DEV_SERVER_PORT_ENV]) {
      routeSpecUpdates(devServerSpecsToCoordinator(coordinatorChannel))
    }
  }

  async function runAllSpecs ({ beforeSpecRun, afterSpecRun, afterAllSpecsRun, runUrl, parallel }: { beforeSpecRun?: BeforeSpecRun, afterSpecRun?: AfterSpecRun, afterAllSpecsRun?: AfterAllSpecsRun, runUrl?: string, parallel?: boolean }) {
    const cloudHooks = { beforeSpecRun, afterSpecRun }
    const coordinatorHooks = coordinator?.hooks(cloudHooks)
    const hooks = coordinatorChannel ? workerHooks(cloudHooks, coordinatorChannel) : coordinatorHooks ?? cloudHooks

    const results = await runSpecs({
      autoCancelAfterFailures,
      beforeSpecRun: hooks.beforeSpecRun,
      afterSpecRun: hooks.afterSpecRun,
      afterAllSpecsRun,
      projectRoot,
      socketId,
      parallel,
      onError,
      // @ts-expect-error - browser is not typed correctly
      browser,
      project,
      runUrl,
      group,
      config,
      specs,
      sys,
      tag,
      specPattern,
      videosFolder: config.videosFolder,
      video: config.video,
      videoCompression: config.videoCompression,
      headed: options.headed,
      quiet: options.quiet,
      outputPath: options.outputPath,
      testingType: options.testingType,
      exit: options.exit,
      webSecurity: options.webSecurity,
      protocolManager: project.protocolManager,
      isWorker,
      collectRuns: coordinatorHooks?.collectRuns,
      startWorkers: coordinator?.startRun,
      shard: shardSummary,
    }).catch((err) => {
      // the caller prints this error, which would otherwise land in the output still held for the coordinator's spec
      coordinatorHooks?.releaseOutput()

      throw err
    })

    if (coordinatorChannel) {
      await reportWorkerFinished(coordinatorChannel)
    }

    if (!options.quiet && !isWorker) {
      printResults.renderSummaryTable(runUrl, results)
      printResults.maybeLogCloudRecommendationMessage(results.runs || [], record)
    }

    return results
  }

  if (record) {
    const { projectName } = config

    return recordMode.createRunAndRecordSpecs({
      autoCancelAfterFailures,
      tag,
      key,
      sys,
      specs,
      group,
      config,
      browser,
      parallel,
      ciBuildId,
      testingType,
      project,
      projectId,
      projectRoot,
      projectName,
      specPattern,
      workers: isWorker ? cloudWorkerFromEnv() : coordinator?.cloudWorker,
      runAllSpecs,
      onError,
      quiet: options.quiet,
      ctx: project.ctx,
    })
  }

  // not recording, can't be parallel
  return runAllSpecs({
    parallel: false,
  })
}

export async function run (options, loading: Promise<void>) {
  debug('run start')
  // Check if running as electron process
  if (isRunningAsElectronProcess({ debug })) {
    // tslint:disable-next-line no-implicit-dependencies - electron dep needs to be defined
    const app = require('electron').app

    // electron >= 5.0.0 will exit the app if all browserwindows are closed,
    // this is obviously undesirable in run mode
    // https://github.com/cypress-io/cypress/pull/4720#issuecomment-514316695
    app.on('window-all-closed', () => {
      debug('all BrowserWindows closed, not exiting')
    })

    telemetry.getSpan('binary:startup')?.end()

    await app.whenReady()
  }

  await loading

  try {
    return ready(options)
  } catch (e) {
    debug('caught outer error', e)

    return earlyExitTerminator.exitEarly(e)
  }
}
