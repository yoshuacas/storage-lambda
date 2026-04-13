import { notFound } from '../shared/errors.mjs';
import * as dbBuckets from '../db/buckets.mjs';
import * as dbMetadata from '../db/metadata.mjs';
import { generatePresignedGetUrl } from '../s3/presign.mjs';

/**
 * Handles GET /storage/v1/object/:bucket/*path
 *        GET /storage/v1/object/authenticated/:bucket/*path
 *        GET /storage/v1/object/public/:bucket/*path
 *
 * Returns 302 redirect to a presigned S3 GET URL.
 */
export async function handleDownload(event, deps) {
  const { pool, s3Client, bucketName: s3Bucket, params } = deps;
  const bucketId = params.bucket;
  const objectPath = params.path;
  const isPublic = params.isPublic || false;

  const bucket = await dbBuckets.getBucket(pool, bucketId);
  if (!bucket) throw notFound('Bucket not found');

  if (isPublic && !bucket.public) {
    throw notFound('Bucket not found');
  }

  const obj = await dbMetadata.findByPath(pool, bucketId, objectPath);
  if (!obj) throw notFound('Object not found');

  const query = event.queryStringParameters || {};
  let downloadFilename;
  if ('download' in query) {
    downloadFilename = query.download || '';
  }

  const url = await generatePresignedGetUrl(s3Client, {
    bucket: s3Bucket,
    key: obj.key,
    sizeBytes: obj.size_bytes || 0,
    downloadFilename,
  });

  return {
    statusCode: 302,
    headers: { Location: url },
    body: '',
  };
}
