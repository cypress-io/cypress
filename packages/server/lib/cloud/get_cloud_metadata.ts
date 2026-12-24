import type { CloudDataSource } from '@packages/data-context/src/sources'
import { isCloudEnv } from '@packages/data-context/src/util/cloudUrls'

export const getCloudMetadata = async (cloudDataSource: CloudDataSource) => {
  const env = process.env.CYPRESS_CONFIG_ENV || process.env.CYPRESS_INTERNAL_ENV || 'production'
  // `test` has no Cloud URL. A `.invalid` host never resolves, so test runs can't send
  // telemetry or error reports to a Cloud running locally.
  const cloudUrl = isCloudEnv(env) ? cloudDataSource.getCloudUrl(env) : 'http://cloud.invalid'
  const cloudHeaders = await cloudDataSource.additionalHeaders()

  return {
    cloudUrl,
    cloudHeaders,
  }
}
