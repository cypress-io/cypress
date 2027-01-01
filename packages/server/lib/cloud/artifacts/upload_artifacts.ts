import _ from 'lodash'
import Debug from 'debug'
import type { ProtocolSpecSnapshot } from '../protocol'
import { isProtocolInitializationError } from '@packages/types'
import api from '../api'
import { logUploadManifest, logUploadResults } from '../../util/print-run'
import type { UpdateInstanceArtifactsPayload, ArtifactMetadata, ProtocolMetadata } from '../api'
import * as errors from '../../errors'
import exception from '../exception'
import type { IArtifact, ArtifactUploadResult } from './artifact'
import { ArtifactKinds } from './artifact'
import { createScreenshotArtifactBatch } from './screenshot_artifact'
import { createVideoArtifact } from './video_artifact'
import { createProtocolArtifact, composeProtocolErrorReportFromOptions } from './protocol_artifact'
import { HttpError } from '../network/http_error'
import { printProtocolUploadError } from './print_protocol_upload_error'

const debug = Debug('cypress:server:cloud:artifacts')

const removeWhitespaceAndTrim = (str: string) => {
  return str.split(/\n/)
  .map((line) => {
    return line.trim()
  })
  .join('')
}

const toUploadReportPayload = (acc: {
  screenshots: ArtifactMetadata[]
  video?: ArtifactMetadata
  protocol?: ProtocolMetadata
}, { key, ...report }: ArtifactUploadResult): UpdateInstanceArtifactsPayload => {
  const reportWithoutOriginalError = _.omit(report, 'originalError')

  if (key === ArtifactKinds.PROTOCOL) {
    const { allErrors } = reportWithoutOriginalError
    let { error, errorStack } = reportWithoutOriginalError

    if (allErrors) {
      const messages = allErrors.map((error) => {
        return (HttpError.isHttpError(error) && error.responseBody) ?
      `${error.message}: ${removeWhitespaceAndTrim(error.responseBody)}` :
          error.message
      })

      error = `Failed to upload Test Replay after ${allErrors.length} attempts. Errors: ${messages.join(', ')}`
      errorStack = allErrors.map((error) => error.stack).join('')
    } else if (error) {
      error = `Failed to upload Test Replay: ${error}`
    }

    debug('protocol report %o', reportWithoutOriginalError)

    return {
      ...acc,
      protocol: {
        ...reportWithoutOriginalError,
        error,
        errorStack,
      },
    }
  }

  return {
    ...acc,
    [key]: (key === 'screenshots') ? [...acc.screenshots, reportWithoutOriginalError] : reportWithoutOriginalError,
  }
}

type UploadArtifactOptions = {
  protocolSnapshot?: ProtocolSpecSnapshot
  videoUploadUrl?: string
  video?: string | null // filepath to the video artifact
  screenshots?: {
    screenshotId: string
    path: string
  }[]
  screenshotUploadUrls?: {
    screenshotId: string
    uploadUrl: string
  }[]
  captureUploadUrl?: string
  protocolCaptureMeta: {
    url?: string
    disabledMessage?: string
  }
  quiet?: boolean
  runId: string
  instanceId: string
  spec: any
  platform: any
  projectId: any
}

const extractArtifactsFromOptions = async ({
  video, videoUploadUrl, screenshots, screenshotUploadUrls, captureUploadUrl, protocolCaptureMeta, protocolSnapshot,
}: Pick<UploadArtifactOptions,
'video' | 'videoUploadUrl' |
'screenshots' | 'screenshotUploadUrls' |
'captureUploadUrl' | 'protocolSnapshot' | 'protocolCaptureMeta'
>): Promise<IArtifact[]> => {
  const artifacts: IArtifact[] = []

  if (videoUploadUrl && video) {
    try {
      artifacts.push(await createVideoArtifact(video, videoUploadUrl))
    } catch (e) {
      debug('Error creating video artifact: %o', e)
    }
  }

  debug('screenshot metadata: %o', { screenshotUploadUrls, screenshots })
  debug('found screenshot filenames: %o', screenshots)
  if (screenshots?.length && screenshotUploadUrls?.length) {
    const screenshotArtifacts = await createScreenshotArtifactBatch(screenshotUploadUrls, screenshots)

    screenshotArtifacts.forEach((screenshot) => {
      artifacts.push(screenshot)
    })
  }

  try {
    const protocolFilePath = protocolSnapshot?.getArchivePath()

    const shouldAddProtocolArtifact = protocolSnapshot && protocolFilePath && captureUploadUrl && !protocolSnapshot.hasFatalError()

    debug('should add protocol artifact? %o', {
      protocolFilePath,
      captureUploadUrl,
      protocolSnapshot: !!protocolSnapshot,
      fatalError: protocolSnapshot?.hasFatalError(),
      shouldAddProtocolArtifact,
    })

    if (shouldAddProtocolArtifact) {
      const protocolArtifact = await createProtocolArtifact(protocolFilePath, captureUploadUrl, protocolSnapshot)

      debug(protocolArtifact)
      if (protocolArtifact) {
        artifacts.push(protocolArtifact)
      }
    } else if (protocolCaptureMeta.url && !captureUploadUrl) {
      const err = new Error('Invalid or missing Test Replay upload URL')

      protocolSnapshot?.addFatalError('protocolUploadUrl', err)
    }
  } catch (e) {
    debug('Error creating protocol artifact: %o', e)
  }

  return artifacts
}

export type PreparedArtifactUploads = {
  artifacts: IArtifact[]
  options: UploadArtifactOptions
}

/**
 * Settles which of a spec's artifacts will be uploaded and prints the upload
 * manifest. Reads nothing that the next spec changes, so the uploads that
 * follow can run alongside it.
 */
export const prepareArtifactUploads = async (options: UploadArtifactOptions): Promise<PreparedArtifactUploads> => {
  const { protocolSnapshot, protocolCaptureMeta, quiet } = options

  const priority = {
    [ArtifactKinds.VIDEO]: 0,
    [ArtifactKinds.SCREENSHOTS]: 1,
    [ArtifactKinds.PROTOCOL]: 2,
  }

  // Checking protocol fatal errors here, because if there is no fatal error
  // but protocol is enabled and there is no archive path, we want to detect
  // and establish a fatal error
  const preArtifactExtractionFatalError = protocolSnapshot?.getFatalError()

  /**
   * sometimes, protocolManager initializes both without an archive path and without recording an internal
   * fatal error. Test Replay initialization should be refactored in order to capture this state more appropriately.
   */
  debug({
    archivePath: protocolSnapshot?.getArchivePath(),
    protocolSnapshot: !!protocolSnapshot,
    preArtifactExtractionFatalError,
    protocolCaptureMeta,
  })

  if (protocolSnapshot && (!protocolSnapshot.getArchivePath() && !preArtifactExtractionFatalError && !protocolCaptureMeta.disabledMessage && protocolCaptureMeta.url)) {
    protocolSnapshot.addFatalError('UNKNOWN', new Error('Unable to determine Test Replay archive location'))
  }

  const artifacts = (await extractArtifactsFromOptions(options)).sort((a, b) => {
    return priority[a.reportKey] - priority[b.reportKey]
  })

  const postArtifactExtractionFatalError = protocolSnapshot?.getFatalError()

  if (postArtifactExtractionFatalError) {
    if (postArtifactExtractionFatalError.captureMethod === 'protocolUploadUrl') {
      errors.warning('CLOUD_PROTOCOL_CANNOT_UPLOAD_ARTIFACT', postArtifactExtractionFatalError.error)
    } else if (isProtocolInitializationError(postArtifactExtractionFatalError)) {
      errors.warning('CLOUD_PROTOCOL_INITIALIZATION_FAILURE', postArtifactExtractionFatalError.error, postArtifactExtractionFatalError.captureMethod)
    } else {
      errors.warning('CLOUD_PROTOCOL_CAPTURE_FAILURE', postArtifactExtractionFatalError.error)
    }
  }

  if (!quiet) {
    debug('logging upload manifest: %o', {
      artifacts,
      protocolCaptureMeta,
      fatalProtocolError: protocolSnapshot?.getFatalError(),
    })

    logUploadManifest(artifacts, protocolCaptureMeta, protocolSnapshot?.getFatalError())
  }

  return { artifacts, options }
}

/**
 * Uploads what `prepareArtifactUploads` settled on, prints the results, reports
 * Test Replay's non-fatal errors and tells Cloud how each upload went.
 */
export const uploadPreparedArtifacts = async ({ artifacts, options }: PreparedArtifactUploads) => {
  const { protocolSnapshot, quiet, runId, instanceId, spec, platform, projectId } = options

  debug('preparing to upload artifacts: %o', artifacts)

  let uploadReport: UpdateInstanceArtifactsPayload = { video: undefined, screenshots: [], protocol: undefined }

  try {
    const uploadResults = await Promise.all(artifacts.map((artifact) => artifact.upload()))

    if (!quiet && uploadResults.length) {
      logUploadResults(uploadResults, protocolSnapshot?.getFatalError(), spec?.relativeToCommonRoot)
    }

    const postUploadProtocolFatalError = protocolSnapshot?.getFatalError()

    if (postUploadProtocolFatalError && postUploadProtocolFatalError.captureMethod === 'uploadCaptureArtifact') {
      const error = postUploadProtocolFatalError.error

      printProtocolUploadError(error)
    }

    // there is no upload results entry for protocol if we did not attempt to upload protocol due to a fatal error
    // during initialization or capture. however, we still want to report this failure with the rest of the upload
    // results, so we extract what the upload failure report should be from the options passed to this fn
    if (!uploadResults.find((result: ArtifactUploadResult) => {
      return result.key === ArtifactKinds.PROTOCOL
    }) && postUploadProtocolFatalError) {
      debug('composing error report from options')
      uploadResults.push(await composeProtocolErrorReportFromOptions(options))
    }

    uploadReport = uploadResults.reduce(toUploadReportPayload, { video: undefined, screenshots: [], protocol: undefined })
  } catch (err) {
    debug('primary try/catch failure, ', err.stack)
    errors.warning('CLOUD_CANNOT_UPLOAD_ARTIFACTS', err)

    await exception.create(err)
  }

  debug('checking for protocol errors', protocolSnapshot?.hasErrors())
  if (protocolSnapshot) {
    try {
      await protocolSnapshot.reportNonFatalErrors({
        specName: spec.name,
        osName: platform.osName,
        projectSlug: projectId,
        mode: 'record',
      })
    } catch (err) {
      debug('Failed to send protocol errors %o', err)
    }
  }

  try {
    debug('upload report: %o', uploadReport)
    const res = await api.updateInstanceArtifacts({
      runId, instanceId,
    }, uploadReport)

    return res
  } catch (err) {
    debug('failed updating artifact status %o', {
      stack: err.stack,
    })

    // eslint-disable-next-line no-console -- a blank line before the warning in the terminal
    console.log('')
    errors.warning('CLOUD_CANNOT_CONFIRM_ARTIFACTS', err)

    if (err.statusCode !== 503) {
      return exception.create(err)
    }
  }
}
