import type { CloudDataSource } from '@packages/data-context/src/sources'
import { isCloudEnv } from '@packages/data-context/src/util/cloudUrls'

export const getCloudMetadata = async (cloudDataSource: CloudDataSource) => {
  const env = process.env.CYPRESS_CONFIG_ENV || process.env.CYPRESS_INTERNAL_ENV || 'production'
  // `test` is a valid environment with no Cloud URL of its own
  const cloudUrl = cloudDataSource.getCloudUrl(isCloudEnv(env) ? env : 'development')
  const cloudHeaders = await cloudDataSource.additionalHeaders()

  return {
    cloudUrl,
    cloudHeaders,
  }
}
