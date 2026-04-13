import { extractUser, authorize } from '../shared/auth.mjs';
import { generateKey } from '../shared/keys.mjs';
import {
  notFound,
  conflict,
  payloadTooLarge,
  unsupportedMediaType,
} from '../shared/errors.mjs';
import * as dbBuckets from '../db/buckets.mjs';
import * as dbMetadata from '../db/metadata.mjs';
import { putObject, computeMD5 } from '../s3/operations.mjs';

/**
 * Extracts the boundary string from a multipart content-type.
 */
function getBoundary(contentType) {
  const match = contentType.match(
    /boundary=(?:"([^"]+)"|([^\s;]+))/i,
  );
  return match ? (match[1] || match[2]) : null;
}

/**
 * Extracts the file field from multipart form data.
 * Returns { buffer, contentType } or null.
 */
export function parseMultipart(body, boundary) {
  const delimiter = `--${boundary}`;
  const raw = body.toString('binary');
  const parts = raw.split(delimiter);

  for (const part of parts) {
    if (part === '--\r\n' || part === '--' || !part.trim()) {
      continue;
    }

    const headerEnd = part.indexOf('\r\n\r\n');
    if (headerEnd === -1) continue;

    const headers = part.slice(0, headerEnd);
    if (
      !headers.includes('name="file"')
      && !headers.includes("name='file'")
    ) {
      continue;
    }

    const ctMatch = headers.match(/Content-Type:\s*(.+)/i);
    const partContentType = ctMatch ? ctMatch[1].trim() : null;

    let fileBody = part.slice(headerEnd + 4);
    if (fileBody.endsWith('\r\n')) {
      fileBody = fileBody.slice(0, -2);
    }

    return {
      buffer: Buffer.from(fileBody, 'binary'),
      contentType: partContentType,
    };
  }

  return null;
}

/**
 * Extracts file bytes from the event body.
 * Handles base64-encoded bodies and multipart form data.
 */
export function parseFileBody(event) {
  const contentType = event.headers?.['content-type']
    || event.headers?.['Content-Type']
    || '';

  let body = event.body;

  if (body == null) {
    body = Buffer.alloc(0);
  } else if (typeof body === 'string' && event.isBase64Encoded) {
    body = Buffer.from(body, 'base64');
  } else if (typeof body === 'string') {
    body = Buffer.from(body);
  }

  if (contentType.startsWith('multipart/')) {
    const boundary = getBoundary(contentType);
    if (boundary) {
      const result = parseMultipart(body, boundary);
      if (result) {
        return {
          buffer: result.buffer,
          contentType: result.contentType || 'application/octet-stream',
        };
      }
    }
    return { buffer: body, contentType };
  }

  return { buffer: body, contentType };
}

/**
 * Returns true when the request is an upsert.
 * PUT always upserts. POST upserts only with x-upsert: true.
 */
export function isUpsert(event) {
  if (event.httpMethod === 'PUT') return true;
  const header = event.headers?.['x-upsert']
    || event.headers?.['X-Upsert']
    || '';
  return header === 'true';
}

/**
 * Returns true if contentType matches any entry in allowedTypes.
 * Supports exact matches and wildcard subtypes (e.g., image/*).
 */
export function matchesMimeType(contentType, allowedTypes) {
  for (const allowed of allowedTypes) {
    if (allowed === contentType) return true;
    if (allowed.endsWith('/*')) {
      const prefix = allowed.slice(0, allowed.indexOf('/'));
      const actual = contentType.split('/')[0];
      if (prefix === actual) return true;
    }
  }
  return false;
}

/**
 * Core upload logic shared by standard upload and signed upload.
 *
 * @param {object} opts
 * @param {object} opts.event - API Gateway event
 * @param {object} opts.deps - { pool, s3Client, bucketName }
 * @param {string} opts.bucketId - logical bucket name
 * @param {string} opts.objectPath - object path within bucket
 * @param {string} opts.userId - owner user ID
 * @param {boolean} opts.upsert - whether to allow overwrite
 * @returns {{ statusCode, body }} Lambda response
 */
export async function coreUpload({ event, deps, bucketId, objectPath, userId, upsert }) {
  const { pool, s3Client, bucketName: s3Bucket } = deps;

  const bucket = await dbBuckets.getBucket(pool, bucketId);
  if (!bucket) throw notFound('Bucket not found');

  const requestContentType = event.headers?.['content-type']
    || event.headers?.['Content-Type']
    || 'application/octet-stream';

  const parsed = parseFileBody(event);
  const fileBuffer = parsed.buffer;

  // For multipart uploads use the part's content-type;
  // for binary uploads use the request content-type.
  const contentType = requestContentType.startsWith('multipart/')
    ? parsed.contentType
    : requestContentType;

  // Bucket constraint: file size limit
  if (bucket.file_size_limit != null) {
    const limit = Number(bucket.file_size_limit);
    const headerLen = parseInt(
      event.headers?.['content-length']
        || event.headers?.['Content-Length']
        || '0',
      10,
    );
    const size = headerLen || fileBuffer.length;
    if (size > limit) {
      throw payloadTooLarge(
        `File size exceeds bucket limit of ${limit} bytes`,
      );
    }
  }

  // Bucket constraint: allowed MIME types
  if (bucket.allowed_mime_types) {
    const allowed = typeof bucket.allowed_mime_types === 'string'
      ? JSON.parse(bucket.allowed_mime_types)
      : bucket.allowed_mime_types;
    if (allowed.length > 0 && !matchesMimeType(contentType, allowed)) {
      throw unsupportedMediaType(
        `Content type ${contentType} is not allowed. Allowed types: ${allowed.join(', ')}`,
      );
    }
  }

  if (!upsert) {
    const existing = await dbMetadata.findByPath(
      pool, bucketId, objectPath,
    );
    if (existing) {
      throw conflict(
        `Object already exists at ${bucketId}/${objectPath}`,
      );
    }
  }

  const s3Key = generateKey(bucketId, userId, objectPath);
  const md5 = computeMD5(fileBuffer);

  const cacheControl = event.headers?.['cache-control']
    || event.headers?.['Cache-Control']
    || null;

  let userMetadata = '{}';
  const xMeta = event.headers?.['x-metadata']
    || event.headers?.['X-Metadata'];
  if (xMeta) {
    userMetadata = Buffer.from(xMeta, 'base64').toString('utf-8');
  }

  await putObject(
    { s3Client, bucketName: s3Bucket },
    {
      key: s3Key,
      body: fileBuffer,
      contentType,
      contentMD5: md5,
      metadata: { 'original-name': objectPath },
    },
  );

  const dbFn = upsert
    ? dbMetadata.upsertObject
    : dbMetadata.insertObject;

  const row = await dbFn(pool, {
    bucket_id: bucketId,
    name: objectPath,
    key: s3Key,
    owner_id: userId,
    content_type: contentType,
    size_bytes: fileBuffer.length,
    cache_control: cacheControl,
    user_metadata: userMetadata,
  });

  return {
    statusCode: 200,
    body: JSON.stringify({
      Id: row.id,
      Key: `${bucketId}/${objectPath}`,
    }),
  };
}

/**
 * Handles POST/PUT /storage/v1/object/:bucket/*path
 */
export async function handleUpload(event, deps) {
  const { params, cedarEvaluator } = deps;
  const bucketId = params.bucket;
  const objectPath = params.path;
  const user = extractUser(event);
  const upsert = isUpsert(event);

  await authorize({
    user,
    action: 'storage.upload',
    resource: { bucket: bucketId },
    cedarEvaluator,
  });

  return coreUpload({ event, deps, bucketId, objectPath, userId: user.userId, upsert });
}
