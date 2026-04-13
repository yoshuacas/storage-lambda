import { extractUser, authorize } from '../shared/auth.mjs';
import { notFound, conflict } from '../shared/errors.mjs';
import { generateKey } from '../shared/keys.mjs';
import * as dbBuckets from '../db/buckets.mjs';
import * as dbMetadata from '../db/metadata.mjs';
import { copyObject } from '../s3/operations.mjs';

/**
 * Handles POST /storage/v1/object/copy
 *
 * Copies an object to a new path (optionally across buckets).
 * S3 CopyObject + new metadata row.
 */
export async function handleCopy(event, deps) {
  const { pool, s3Client, bucketName: s3Bucket, cedarEvaluator } = deps;

  const body = JSON.parse(event.body || '{}');
  const { bucketId, sourceKey, destinationKey } = body;
  const destBucket = body.destinationBucket || bucketId;

  const bucket = await dbBuckets.getBucket(pool, bucketId);
  if (!bucket) throw notFound('Bucket not found');

  const user = extractUser(event);
  await authorize({
    user,
    action: 'storage.move',
    resource: { bucket: bucketId, path: sourceKey },
    cedarEvaluator,
  });

  const sourceObj = await dbMetadata.findByPath(
    pool, bucketId, sourceKey,
  );
  if (!sourceObj) throw notFound('Object not found');

  if (destBucket !== bucketId) {
    const destBucketRow = await dbBuckets.getBucket(pool, destBucket);
    if (!destBucketRow) throw notFound('Bucket not found');
  }

  const existing = await dbMetadata.findByPath(
    pool, destBucket, destinationKey,
  );
  if (existing) {
    throw conflict('Object already exists at destination');
  }

  const newS3Key = generateKey(
    destBucket, sourceObj.owner_id || '', destinationKey,
  );

  await copyObject(
    { s3Client, bucketName: s3Bucket },
    { sourceKey: sourceObj.key, destKey: newS3Key },
  );

  const newRow = await dbMetadata.insertObject(pool, {
    bucket_id: destBucket,
    name: destinationKey,
    key: newS3Key,
    owner_id: sourceObj.owner_id,
    content_type: sourceObj.content_type,
    size_bytes: sourceObj.size_bytes,
    cache_control: sourceObj.cache_control,
    user_metadata: sourceObj.user_metadata,
  });

  return {
    statusCode: 200,
    body: JSON.stringify({
      Id: newRow.id,
      Key: `${destBucket}/${destinationKey}`,
    }),
  };
}
