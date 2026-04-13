import { notFound, badRequest } from '../shared/errors.mjs';
import * as dbBuckets from '../db/buckets.mjs';
import * as dbMetadata from '../db/metadata.mjs';
import { deleteObjects } from '../s3/operations.mjs';

/**
 * Handles DELETE /storage/v1/object/:bucketName
 *
 * Batch-deletes objects by path. Removes both S3 objects
 * and metadata rows. Returns array of deleted objects.
 */
export async function handleDelete(event, deps) {
  const { pool, s3Client, bucketName: s3Bucket, params } = deps;
  const bucketId = params.bucket;

  const body = JSON.parse(event.body || '{}');
  const { prefixes } = body;

  if (!Array.isArray(prefixes) || prefixes.length === 0) {
    throw badRequest('prefixes must be a non-empty array');
  }

  const bucket = await dbBuckets.getBucket(pool, bucketId);
  if (!bucket) throw notFound('Bucket not found');

  const deleted = await dbMetadata.deleteByPaths(
    pool, bucketId, prefixes,
  );

  const keys = deleted
    .map((row) => row.key)
    .filter(Boolean);

  if (keys.length > 0) {
    await deleteObjects({ s3Client, bucketName: s3Bucket }, keys);
  }

  return {
    statusCode: 200,
    body: JSON.stringify(
      deleted.map((row) => ({
        name: row.name,
        bucket_id: row.bucket_id,
        id: row.id,
      })),
    ),
  };
}
