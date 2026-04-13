import { extractUser } from '../shared/auth.mjs';
import { signToken } from '../shared/jwt.mjs';
import { badRequest, notFound } from '../shared/errors.mjs';
import * as dbBuckets from '../db/buckets.mjs';
import * as dbMetadata from '../db/metadata.mjs';

const JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret';

function validateExpiresIn(expiresIn) {
  if (expiresIn == null || typeof expiresIn !== 'number' || expiresIn < 1) {
    throw badRequest('expiresIn must be a positive integer');
  }
}

/**
 * POST /storage/v1/object/sign/:bucket/*path
 *
 * Creates a signed download URL for a single object.
 */
export async function handleSign(event, deps) {
  const { pool, params } = deps;
  const bucketId = params.bucket;
  const objectPath = params.path;

  const body = JSON.parse(event.body || '{}');
  const { expiresIn } = body;

  validateExpiresIn(expiresIn);

  const bucket = await dbBuckets.getBucket(pool, bucketId);
  if (!bucket) throw notFound('Bucket not found');

  const obj = await dbMetadata.findByPath(pool, bucketId, objectPath);
  if (!obj) throw notFound('Object not found');

  const { userId } = extractUser(event);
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
  const { pool, params } = deps;
  const bucketId = params.bucket;

  const body = JSON.parse(event.body || '{}');
  const { paths, expiresIn } = body;

  validateExpiresIn(expiresIn);

  const bucket = await dbBuckets.getBucket(pool, bucketId);
  if (!bucket) throw notFound('Bucket not found');

  const { userId } = extractUser(event);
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
