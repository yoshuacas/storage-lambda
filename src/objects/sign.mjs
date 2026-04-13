import { extractUser, authorize } from '../shared/auth.mjs';
import { signToken, verifyToken } from '../shared/jwt.mjs';
import {
  badRequest,
  notFound,
  unauthorized,
  forbidden,
} from '../shared/errors.mjs';
import * as dbBuckets from '../db/buckets.mjs';
import * as dbMetadata from '../db/metadata.mjs';
import { coreUpload } from './upload.mjs';

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error('JWT_SECRET environment variable is required');
}

function validateExpiresIn(expiresIn) {
  if (expiresIn == null || !Number.isInteger(expiresIn) || expiresIn < 1) {
    throw badRequest('expiresIn must be a positive integer');
  }
}

/**
 * POST /storage/v1/object/sign/:bucket/*path
 *
 * Creates a signed download URL for a single object.
 */
export async function handleSign(event, deps) {
  const { pool, params, cedarEvaluator } = deps;
  const bucketId = params.bucket;
  const objectPath = params.path;

  const body = JSON.parse(event.body || '{}');
  const { expiresIn } = body;

  validateExpiresIn(expiresIn);

  const bucket = await dbBuckets.getBucket(pool, bucketId);
  if (!bucket) throw notFound('Bucket not found');

  const obj = await dbMetadata.findByPath(pool, bucketId, objectPath);
  if (!obj) throw notFound('Object not found');

  const user = extractUser(event);
  await authorize({
    user,
    action: 'storage.download',
    resource: { bucket: bucketId, path: objectPath },
    cedarEvaluator,
  });

  const { userId } = user;
  const now = Math.floor(Date.now() / 1000);

  const token = signToken({
    sub: userId,
    bucket: bucketId,
    path: objectPath,
    exp: now + expiresIn,
  }, JWT_SECRET);

  const signedURL =
    `/storage/v1/object/sign/${bucketId}/${objectPath}?token=${token}`;

  return {
    statusCode: 200,
    body: JSON.stringify({ signedURL }),
  };
}

/**
 * POST /storage/v1/object/sign/:bucket
 *
 * Creates signed download URLs for multiple objects in one request.
 */
export async function handleSignBatch(event, deps) {
  const { pool, params, cedarEvaluator } = deps;
  const bucketId = params.bucket;

  const body = JSON.parse(event.body || '{}');
  const { paths, expiresIn } = body;

  if (!Array.isArray(paths) || paths.length === 0) {
    throw badRequest('paths must be a non-empty array');
  }

  validateExpiresIn(expiresIn);

  const bucket = await dbBuckets.getBucket(pool, bucketId);
  if (!bucket) throw notFound('Bucket not found');

  const user = extractUser(event);
  for (const p of paths) {
    await authorize({
      user,
      action: 'storage.download',
      resource: { bucket: bucketId, path: p },
      cedarEvaluator,
    });
  }

  const { userId } = user;
  const now = Math.floor(Date.now() / 1000);

  const results = [];
  for (const p of paths) {
    const obj = await dbMetadata.findByPath(pool, bucketId, p);
    if (obj) {
      const token = signToken({
        sub: userId,
        bucket: bucketId,
        path: p,
        exp: now + expiresIn,
      }, JWT_SECRET);

      results.push({
        path: p,
        signedURL:
          `/storage/v1/object/sign/${bucketId}/${p}?token=${token}`,
        error: null,
      });
    } else {
      results.push({
        path: p,
        signedURL: null,
        error: 'Object not found',
      });
    }
  }

  return {
    statusCode: 200,
    body: JSON.stringify(results),
  };
}

/**
 * POST /storage/v1/object/upload/sign/:bucket/*path
 *
 * Creates a signed upload URL (JWT token) for a specific path.
 */
export async function handleCreateSignedUpload(event, deps) {
  const { pool, params, cedarEvaluator } = deps;
  const bucketId = params.bucket;
  const objectPath = params.path;

  const bucket = await dbBuckets.getBucket(pool, bucketId);
  if (!bucket) throw notFound('Bucket not found');

  const user = extractUser(event);
  await authorize({
    user,
    action: 'storage.upload',
    resource: { bucket: bucketId },
    cedarEvaluator,
  });

  const { userId } = user;

  const xupsert = event.headers?.['x-upsert']
    || event.headers?.['X-Upsert']
    || '';

  const now = Math.floor(Date.now() / 1000);
  const token = signToken({
    sub: userId,
    bucket: bucketId,
    path: objectPath,
    upsert: Boolean(xupsert === 'true'),
    exp: now + 7200,
  }, JWT_SECRET);

  const url =
    `/storage/v1/object/upload/sign/${bucketId}/${objectPath}?token=${token}`;

  return {
    statusCode: 200,
    body: JSON.stringify({ url, token }),
  };
}

/**
 * PUT /storage/v1/object/upload/sign/:bucket/*path?token=
 *
 * Uploads a file using a signed upload token.
 * No Authorization header required.
 */
export async function handleUploadViaSigned(event, deps) {
  const { params } = deps;
  const bucketId = params.bucket;
  const objectPath = params.path;

  const token = event.queryStringParameters?.token;
  const payload = token ? verifyToken(token, JWT_SECRET) : null;
  if (!payload) throw unauthorized('Invalid or expired token');

  if (payload.bucket !== bucketId || payload.path !== objectPath) {
    throw forbidden('Token path mismatch');
  }

  const userId = payload.sub;
  const upsert = Boolean(payload.upsert);

  return coreUpload({
    event,
    deps,
    bucketId,
    objectPath,
    userId,
    upsert,
  });
}
