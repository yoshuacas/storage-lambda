import { extractUser, authorize } from '../shared/auth.mjs';
import { notFound } from '../shared/errors.mjs';

function safeParseJson(str) {
  try { return JSON.parse(str || '{}'); }
  catch { return {}; }
}

import * as dbBuckets from '../db/buckets.mjs';
import * as dbMetadata from '../db/metadata.mjs';
import { headObject } from '../s3/operations.mjs';

/**
 * Handles GET /storage/v1/object/info/authenticated/:bucket/*path
 *        GET /storage/v1/object/info/public/:bucket/*path
 *
 * Returns JSON metadata for the object.
 */
export async function handleInfo(event, deps) {
  const { pool, params, cedarEvaluator } = deps;
  const bucketId = params.bucket;
  const objectPath = params.path;
  const isPublic = params.isPublic || false;

  const bucket = await dbBuckets.getBucket(pool, bucketId);
  if (!bucket) throw notFound('Bucket not found');

  if (isPublic && !bucket.public) {
    throw notFound('Bucket not found');
  }

  if (!isPublic) {
    const user = extractUser(event);
    await authorize({
      user,
      action: 'storage.download',
      resource: { bucket: bucketId, path: objectPath },
      cedarEvaluator,
    });
  }

  const obj = await dbMetadata.findByPath(pool, bucketId, objectPath);
  if (!obj) throw notFound('Object not found');

  return {
    statusCode: 200,
    body: JSON.stringify({
      id: obj.id,
      name: obj.name,
      version: '1',
      size: obj.size_bytes,
      content_type: obj.content_type,
      metadata: safeParseJson(obj.user_metadata),
      created_at: obj.created_at,
      updated_at: obj.updated_at,
    }),
  };
}

/**
 * Handles HEAD /storage/v1/object/:bucket/*path
 *        HEAD /storage/v1/object/authenticated/:bucket/*path
 *        HEAD /storage/v1/object/public/:bucket/*path
 *
 * Returns object metadata as HTTP headers with empty body.
 */
export async function handleHead(event, deps) {
  const { pool, s3Client, bucketName: s3Bucket, params, cedarEvaluator } = deps;
  const bucketId = params.bucket;
  const objectPath = params.path;
  const isPublic = params.isPublic || false;

  const bucket = await dbBuckets.getBucket(pool, bucketId);
  if (!bucket) throw notFound('Bucket not found');

  if (isPublic && !bucket.public) {
    throw notFound('Bucket not found');
  }

  if (!isPublic) {
    const user = extractUser(event);
    await authorize({
      user,
      action: 'storage.download',
      resource: { bucket: bucketId, path: objectPath },
      cedarEvaluator,
    });
  }

  const obj = await dbMetadata.findByPath(pool, bucketId, objectPath);
  if (!obj) throw notFound('Object not found');

  const s3Meta = await headObject(
    { s3Client, bucketName: s3Bucket },
    obj.key,
  );

  const headers = {
    'Content-Type': s3Meta.contentType,
    'Content-Length': String(s3Meta.contentLength),
    'ETag': s3Meta.eTag,
    'Last-Modified': s3Meta.lastModified instanceof Date
      ? s3Meta.lastModified.toUTCString()
      : String(s3Meta.lastModified),
  };

  if (obj.cache_control) {
    headers['Cache-Control'] = obj.cache_control;
  }

  return {
    statusCode: 200,
    headers,
    body: '',
  };
}
