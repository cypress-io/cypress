import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import path from 'path'
import os from 'os'
import { mkdtemp, remove, writeFile } from 'fs-extra'
import { prepareArtifactUploads, uploadPreparedArtifacts } from '../../../../lib/cloud/artifacts/upload_artifacts'

const { updateInstanceArtifacts, warning } = vi.hoisted(() => {
  return { updateInstanceArtifacts: vi.fn(), warning: vi.fn() }
})

vi.mock('../../../../lib/cloud/api', () => ({ default: { updateInstanceArtifacts } }))

vi.mock('../../../../lib/errors', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../lib/errors')>()

  warning.mockImplementation((type, ...args) => actual.get(type, ...args))

  return { ...actual, warning }
})

describe('prepareArtifactUploads and uploadPreparedArtifacts', () => {
  let tmp: string

  beforeEach(async () => {
    warning.mockClear()
    updateInstanceArtifacts.mockReset().mockResolvedValue({})
    tmp = await mkdtemp(path.join(os.tmpdir(), 'cy-upload-artifacts-'))
  })

  afterEach(async () => {
    await remove(tmp)
  })

  const uploadWithFailure = async (thrown: unknown) => {
    const archivePath = path.join(tmp, 'replay.tar')
    let fatalError: { error: unknown, captureMethod: string, fatal: boolean } | undefined

    await writeFile(archivePath, 'replay archive')

    const protocolSnapshot: any = {
      getArchivePath: () => archivePath,
      getFatalError: () => fatalError,
      hasFatalError: () => Boolean(fatalError),
      hasErrors: () => Boolean(fatalError),
      reportNonFatalErrors: async () => {},
      uploadCaptureArtifact: async () => {
        fatalError = { error: thrown, captureMethod: 'uploadCaptureArtifact', fatal: true }

        throw thrown
      },
    }

    const options: any = {
      protocolSnapshot,
      captureUploadUrl: 'https://uploads.example.com/replay.tar',
      protocolCaptureMeta: { url: 'https://api.cypress.io/capture-protocol/script/abc123.js' },
      screenshots: [],
      quiet: true,
      runId: 'run-7f3a',
      instanceId: 'instance-91bc',
      spec: { name: 'checkout.cy.ts' },
      platform: { osName: 'linux' },
      projectId: 'ypt4pf',
    }

    await uploadPreparedArtifacts(await prepareArtifactUploads(options))
  }

  it.each([
    {
      scenario: 'an error whose `errors` is not a list',
      thrown: Object.assign(new Error('Validation failed'), { errors: { size: 'is too large' } }),
      warningType: 'CLOUD_PROTOCOL_UPLOAD_UNKNOWN_ERROR',
      message: 'Validation failed',
    },
    {
      scenario: 'an error whose `errors` is empty',
      thrown: new AggregateError([], 'All uploads failed'),
      warningType: 'CLOUD_PROTOCOL_UPLOAD_AGGREGATE_ERROR',
      message: 'All uploads failed',
    },
    {
      scenario: 'a string',
      thrown: 'The database connection is not open',
      warningType: 'CLOUD_PROTOCOL_UPLOAD_UNKNOWN_ERROR',
      message: 'The database connection is not open',
    },
    {
      scenario: 'null',
      thrown: null,
      warningType: 'CLOUD_PROTOCOL_UPLOAD_UNKNOWN_ERROR',
      message: 'null',
    },
  ])('warns and still reports the artifacts when the Test Replay upload throws $scenario', async ({ thrown, warningType, message }) => {
    await uploadWithFailure(thrown)

    expect(warning).toHaveBeenCalledExactlyOnceWith(warningType, thrown)

    expect(updateInstanceArtifacts).toHaveBeenCalledWith(
      { runId: 'run-7f3a', instanceId: 'instance-91bc' },
      expect.objectContaining({
        protocol: expect.objectContaining({
          success: false,
          error: `Failed to upload Test Replay: ${message}`,
        }),
      }),
    )
  })

  it('reports every attempt when the Test Replay upload is retried', async () => {
    const errors = [new Error('read ECONNRESET'), new Error('connect ETIMEDOUT')]

    await uploadWithFailure(new AggregateError(errors))

    expect(updateInstanceArtifacts).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      protocol: expect.objectContaining({
        error: 'Failed to upload Test Replay after 2 attempts. Errors: read ECONNRESET, connect ETIMEDOUT',
      }),
    }))
  })
})
