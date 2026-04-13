import { extractUser, authorize } from '../shared/auth.mjs';
import { notFound, conflict } from '../shared/errors.mjs';
import { generateKey } from '../shared/keys.mjs';
import * as dbBuckets from '../db/buckets.mjs';
import * as dbMetadata from '../db/metadata.mjs';
import { copyObject, deleteObjects } from '../s3/operations.mjs';

/**
 * Handles POST /storage/v1/object/move
 *
 * Moves an object to a new path (optionally across buckets).
 * S3 CopyObject + DeleteObject + metadata update.
 */
export async function handleMove(event, deps) {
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

  const s3Deps = { s3Client, bucketName: s3Bucket };
  await copyObject(s3Deps, {
    sourceKey: sourceObj.key,
    destKey: newS3Key,
  });

  try {
    await deleteObjects(s3Deps, [sourceObj.key]);
  } catch (err) {
    // Rollback: remove the copied object
    await deleteObjects(s3Deps, [newS3Key]).catch(() => {});
    throw err;
  }

  let row;
  try {
    row = await dbMetadata.updateObject(pool, sourceObj.id, {
      bucket_id: destBucket,
      name: destinationKey,
      key: newS3Key,
    });
  } catch (err) {
    // Rollback: restore S3 state (copy back, delete new)
    await copyObject(s3Deps, { sourceKey: newS3Key, destKey: sourceObj.key }).catch(() => {});
    await deleteObjects(s3Deps, [newS3Key]).catch(() => {});
    throw err;
  }

  return {
    statusCode: 200,
    body: JSON.stringify({
      message: 'Successfully moved',
      Id: row.id,
      Key: `${destBucket}/${destinationKey}`,
    }),
  };
}
