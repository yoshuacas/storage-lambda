import * as dbBuckets from '../db/buckets.mjs';
import { getKeysByBucket } from '../db/metadata.mjs';
import { deleteObjects } from '../s3/operations.mjs';
import { badRequest, notFound, conflict } from '../shared/errors.mjs';

const BUCKET_NAME_RE = /^[a-z0-9][a-z0-9._-]{1,62}$/;

function json(statusCode, body) {
  return {
    statusCode,
    body: JSON.stringify(body),
  };
}

function parseBucketRow(row) {
  return {
    ...row,
    allowed_mime_types: row.allowed_mime_types
      ? JSON.parse(row.allowed_mime_types)
      : null,
  };
}

export async function createBucket(event, deps) {
  const body = JSON.parse(event.body || '{}');
  const { pool } = deps;

  const name = body.name;
  const id = body.id ?? name;
  const isPublic = body.public ?? false;
  const fileSizeLimit = body.file_size_limit ?? null;
  const allowedMimeTypes = body.allowed_mime_types ?? null;

  if (!name || !BUCKET_NAME_RE.test(name)) {
    throw badRequest(
      'Bucket name must be 2-63 characters, start with a letter'
      + ' or number, and contain only lowercase letters, numbers,'
      + ' hyphens, periods, and underscores',
    );
  }

  if (fileSizeLimit != null) {
    if (!Number.isInteger(fileSizeLimit) || fileSizeLimit <= 0) {
      throw badRequest(
        'file_size_limit must be a positive integer',
      );
    }
  }

  if (allowedMimeTypes != null) {
    if (
      !Array.isArray(allowedMimeTypes)
      || !allowedMimeTypes.every((t) => typeof t === 'string')
    ) {
      throw badRequest(
        'allowed_mime_types must be an array of strings',
      );
    }
  }

  try {
    await dbBuckets.createBucket(pool, {
      id,
      name,
      public: isPublic,
      file_size_limit: fileSizeLimit,
      allowed_mime_types: allowedMimeTypes,
    });
  } catch (err) {
    if (err.code === '23505') {
      throw conflict('Bucket already exists');
    }
    throw err;
  }

  return json(200, { name });
}

export async function getBucket(event, deps) {
  const { pool, params } = deps;
  const row = await dbBuckets.getBucket(pool, params.id);

  if (!row) {
    throw notFound('Bucket not found');
  }

  return json(200, parseBucketRow(row));
}

export async function updateBucket(event, deps) {
  const body = JSON.parse(event.body || '{}');
  const { pool, params } = deps;

  const fields = {};
  if ('public' in body) fields.public = body.public;
  if ('file_size_limit' in body) {
    fields.file_size_limit = body.file_size_limit;
  }
  if ('allowed_mime_types' in body) {
    fields.allowed_mime_types = body.allowed_mime_types;
  }

  await dbBuckets.updateBucket(pool, params.id, fields);

  return json(200, { message: 'Successfully updated' });
}

export async function deleteBucket(event, deps) {
  const { pool, params } = deps;
  const empty = await dbBuckets.isBucketEmpty(pool, params.id);

  if (!empty) {
    throw conflict('Bucket is not empty');
  }

  await dbBuckets.deleteBucket(pool, params.id);

  return json(200, { message: 'Successfully deleted' });
}

export async function emptyBucket(event, deps) {
  const { pool, params, s3Client, bucketName } = deps;
  const keys = await getKeysByBucket(pool, params.id);

  if (keys.length > 0) {
    await deleteObjects({ s3Client, bucketName }, keys);
  }

  await dbBuckets.emptyBucket(pool, params.id);

  return json(200, { message: 'Successfully emptied' });
}

export async function listBuckets(event, deps) {
  const { pool } = deps;
  const rows = await dbBuckets.listBuckets(pool);

  return json(200, rows.map(parseBucketRow));
}

export { BUCKET_NAME_RE };
