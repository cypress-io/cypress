import type { CyPromptCloudApi } from '@packages/types/src/cy-prompt/cy-prompt-server-types'
import Debug from 'debug'
import { stripPath } from '../../strip_path'
import { codeAndErrno, stackWithCause } from '../../error_with_cause'
import { isReportingDisabled } from '../../reporting_disabled'
import type { BundleCacheContext } from '../../bundles/bundle_cache_context'
import { getBundleCacheContext } from '../../bundles/bundle_cache_context'
const debug = Debug('cypress:server:cloud:api:cy-prompt:report_cy_prompt_error')

export interface ReportCyPromptErrorOptions {
  cloudApi: CyPromptCloudApi
  cyPromptHash: string | undefined
  projectSlug: string | undefined
  error: unknown
  cyPromptMethod: string
  cyPromptMethodArgs?: unknown[]
  additionalHeaders?: Record<string, string>
}

interface CyPromptError extends Partial<BundleCacheContext> {
  name: string
  stack: string
  message: string
  code?: string | number
  errno?: string | number
  cyPromptMethod: string
  cyPromptMethodArgs?: string
}

interface CyPromptErrorPayload {
  cyPromptHash: string | undefined
  projectSlug: string | undefined
  errors: CyPromptError[]
}

export function reportCyPromptError ({
  cloudApi,
  cyPromptHash,
  projectSlug,
  error,
  cyPromptMethod,
  cyPromptMethodArgs,
  additionalHeaders,
}: ReportCyPromptErrorOptions): void {
  debug('Error reported:', error)

  if (isReportingDisabled()) {
    return
  }

  const errorToReport = error instanceof AggregateError ? error.errors[error.errors.length - 1] : error

  // When developing locally, do not send to Sentry, but instead log to console.
  if (
    process.env.CYPRESS_LOCAL_CY_PROMPT_PATH ||
    process.env.NODE_ENV === 'development' ||
    process.env.CYPRESS_INTERNAL_E2E_TESTING_SELF
  ) {
    // eslint-disable-next-line no-console -- see above
    console.error(`Error in ${cyPromptMethod}:`, errorToReport)

    return
  }

  let errorObject: Error

  if (!(errorToReport instanceof Error)) {
    errorObject = new Error(String(errorToReport))
  } else {
    errorObject = errorToReport
  }

  let cyPromptMethodArgsString: string | undefined

  if (cyPromptMethodArgs) {
    try {
      cyPromptMethodArgsString = JSON.stringify({
        args: cyPromptMethodArgs,
      })
    } catch (e: unknown) {
      cyPromptMethodArgsString = `Unknown args: ${e}`
    }
  }

  try {
    const payload: CyPromptErrorPayload = {
      cyPromptHash,
      projectSlug,
      errors: [{
        name: stripPath(errorObject.name ?? `Unknown name`),
        stack: stripPath(stackWithCause(errorObject)),
        message: stripPath(errorObject.message ?? `Unknown message`),
        ...codeAndErrno(errorObject),
        ...getBundleCacheContext(error),
        cyPromptMethod,
        cyPromptMethodArgs: cyPromptMethodArgsString ? stripPath(cyPromptMethodArgsString) : undefined,
      }],
    }

    cloudApi.CloudRequest.post(
      `${cloudApi.cloudUrl}/cy-prompt/errors`,
      payload,
      {
        headers: {
          'Content-Type': 'application/json',
          ...additionalHeaders,
        },
      },
    ).catch((e: unknown) => {
      debug(
        `Error calling CyPromptManager.reportError: %o, original error %o`,
        e,
        error,
      )
    })
  } catch (e: unknown) {
    debug(
      `Error calling CyPromptManager.reportError: %o, original error %o`,
      e,
      error,
    )
  }
}
