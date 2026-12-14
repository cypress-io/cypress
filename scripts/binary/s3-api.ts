const debug = require('debug')('cypress:binary')
import assert from 'assert'
import is from 'check-more-types'
import type { CopyObjectCommandInput, CopyObjectCommandOutput, ObjectCannedACL } from '@aws-sdk/client-s3'
import { S3 } from '@aws-sdk/client-s3'

export const hasOnlyStringValues = (o) => {
  return Object.values(o).every((v) => is.unemptyString(v))
}

/**
 * Utility object with methods that deal with S3.
 * Useful for testing our code that calls S3 methods.
 */
export const s3helpers = {
  makeS3 (aws) {
    assert(is.unemptyString(aws.accessKeyId), 'missing aws accessKeyId')
    assert(is.unemptyString(aws.secretAccessKey), 'missing aws secretAccessKey')

    if (!process.env.CIRCLECI) {
      // sso is not required for CirceCI
      assert(is.unemptyString(aws.sessionToken), 'missing aws sessionToken')
    }

    return new S3({
      credentials: {
        accessKeyId: aws.accessKeyId,
        secretAccessKey: aws.secretAccessKey,
        sessionToken: aws.sessionToken,
      },
      region: 'us-east-1',
    })
  },

  verifyZipFileExists (zipFile: string, bucket: string, s3: S3): Promise<null> {
    debug('checking S3 file %s', zipFile)
    debug('bucket %s', bucket)

    return new Promise((resolve, reject) => {
      s3.headObject({
        Bucket: bucket,
        Key: zipFile,
      }, (err, data) => {
        if (err) {
          debug('error getting object %s', zipFile)
          debug(err)

          return reject(err)
        }

        debug('s3 data for %s', zipFile)
        debug(data)
        resolve(null)
      })
    })
  },

  /**
   * Returns list of prefixes in a given folder
   */
  listS3Objects (uploadDir: string, bucket: string, s3: S3): Promise<string[]> {
    assert(is.unemptyString(uploadDir), `invalid upload dir: ${uploadDir}`)

    return new Promise((resolve, reject) => {
      const prefix = `${uploadDir}/`

      s3.listObjectsV2({
        Bucket: bucket,
        Prefix: prefix,
        Delimiter: '/',
      }, (err, result) => {
        if (err) {
          return reject(err)
        }

        debug('AWS result in %s %s', bucket, prefix)
        debug('%o', result)

        // S3 omits CommonPrefixes for an empty prefix, and the SDK swallows a throw from this callback
        resolve((result.CommonPrefixes ?? []).map((val) => val.Prefix))
      })
    })
  },

  /**
   * Copies one S3 object into another key with its metadata. `addMetadata` is
   * merged into the source's user metadata.
   * For copying a public zip file use content 'application/zip'
   * and ACL 'public-read'
   */
  async copyS3 (sourceKey: string, destinationKey: string, bucket: string,
    contentType: string, acl: ObjectCannedACL,
    s3: S3, addMetadata?: Record<string, string>): Promise<CopyObjectCommandOutput> {
    debug('copying %s in bucket %s to %s', sourceKey, bucket, destinationKey)

    let metadata: Partial<CopyObjectCommandInput> = { MetadataDirective: 'COPY' }

    // Adding user metadata means replacing all of it, which also resets headers
    // like Cache-Control unless they are passed again.
    if (addMetadata) {
      const source = await s3.headObject({ Bucket: bucket, Key: sourceKey })

      metadata = {
        MetadataDirective: 'REPLACE',
        Metadata: { ...source.Metadata, ...addMetadata },
        CacheControl: source.CacheControl,
        ContentDisposition: source.ContentDisposition,
        ContentEncoding: source.ContentEncoding,
        ContentLanguage: source.ContentLanguage,
        Expires: source.Expires,
      }
    }

    const data = await s3.copyObject({
      Bucket: bucket,
      CopySource: `${bucket}/${sourceKey}`,
      Key: destinationKey,
      ...metadata,
      ContentType: contentType,
      ACL: acl,
    })

    debug('result of copying')
    debug('%o', data)

    return data
  },

  /**
   * Returns user metadata for the given S3 object.
   * Note: on S3 when adding user metadata, each key is prefixed with "x-amz-meta-"
   * but the returned object has these prefixes stripped. Thus if we set
   * a single "x-amz-meta-user: cy", the resolved object will be simply {user: "cy"}
  */
  getUserMetadata (bucket: string, key: string, s3: S3): Promise<Record<string, string>> {
    return new Promise((resole, reject) => {
      debug('getting user metadata from %s %s', bucket, key)

      s3.headObject({
        Bucket: bucket,
        Key: key,
      }, (err, data) => {
        if (err) {
          return reject(err)
        }

        debug('user metadata')
        debug('%o', data.Metadata)
        resole(data.Metadata)
      })
    })
  },

  /**
   * Like getUserMetadata, but resolves null when the object doesn't exist.
   */
  findUserMetadata (bucket: string, key: string, s3: S3): Promise<Record<string, string> | null> {
    return s3helpers.getUserMetadata(bucket, key, s3).then((metadata) => metadata ?? {}, (err) => {
      if (err?.name === 'NotFound' || err?.$metadata?.httpStatusCode === 404) {
        return null
      }

      // Without s3:ListBucket, S3 answers 403 for a missing key too, so this can't be read as "missing".
      if (err?.$metadata?.httpStatusCode === 403) {
        throw new Error(`Access denied checking ${bucket}/${key}. Telling an existing object from a missing one needs s3:GetObject on it and s3:ListBucket on ${bucket}.`)
      }

      throw err
    })
  },

  /**
   * Setting user metadata can be accomplished with copying the object back onto itself
   * with replaced metadata object.
  */
  setUserMetadata (bucket: string, key: string, metadata: Record<string, string>,
    contentType: string, acl: ObjectCannedACL, s3: S3): Promise<CopyObjectCommandOutput> {
    assert(hasOnlyStringValues(metadata), `metadata object can only have string values: ${JSON.stringify(metadata)}`)

    return new Promise((resolve, reject) => {
      debug('setting metadata to %o for %s %s', metadata, bucket, key)

      const params: CopyObjectCommandInput = {
        Bucket: bucket,
        CopySource: `${bucket}/${key}`,
        Key: key,
        Metadata: metadata,
        MetadataDirective: 'REPLACE',
        ContentType: contentType,
        ACL: acl,
      }

      s3.copyObject(params, (err, data) => {
        if (err) {
          return reject(err)
        }

        debug('result of copying')
        debug('%o', data)
        resolve(data)
      })
    })
  },
}
