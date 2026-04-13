import { notFound } from './shared/errors.mjs';
import {
  createBucket,
  getBucket,
  updateBucket,
  deleteBucket,
  emptyBucket,
  listBuckets,
} from './buckets/handler.mjs';
import { handleUpload } from './objects/upload.mjs';
import { handleDownload } from './objects/download.mjs';
import { handleDelete } from './objects/delete.mjs';
import { handleList } from './objects/list.mjs';
import { handleMove } from './objects/move.mjs';
import { handleCopy } from './objects/copy.mjs';
import { handleInfo, handleHead } from './objects/info.mjs';
import {
  handleSign,
  handleSignBatch,
  handleCreateSignedUpload,
  handleUploadViaSigned,
} from './objects/sign.mjs';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, HEAD, OPTIONS',
  'Access-Control-Allow-Headers':
    'authorization, content-type, x-upsert, x-metadata, cache-control, range',
};

const PREFIX = '/storage/v1';

/**
 * Stub handler that returns 501 Not Implemented.
 * Replaced by real handlers in later tasks.
 */
function stub(name) {
  return async (_event, _deps) => ({
    statusCode: 501,
    body: JSON.stringify({ error: 'Not implemented', handler: name }),
  });
}

// Ordered route definitions. More specific paths come before
// generic ones so that e.g. /object/public/:bucket/* matches
// before /object/:bucket/*.
const ROUTES = [
  // Upload via signed URL
  { method: 'POST', pattern: '/object/upload/sign/:bucket/(.*)', handler: handleCreateSignedUpload },
  { method: 'PUT', pattern: '/object/upload/sign/:bucket/(.*)', handler: handleUploadViaSigned },

  // Object info
  { method: 'GET', pattern: '/object/info/authenticated/:bucket/(.*)', handler: handleInfo },
  { method: 'GET', pattern: '/object/info/public/:bucket/(.*)', handler: (e, d) => handleInfo(e, { ...d, params: { ...d.params, isPublic: true } }) },

  // Download — specific access modes before generic
  { method: 'GET', pattern: '/object/public/:bucket/(.*)', handler: (e, d) => handleDownload(e, { ...d, params: { ...d.params, isPublic: true } }) },
  { method: 'GET', pattern: '/object/authenticated/:bucket/(.*)', handler: handleDownload },

  // HEAD — specific access modes before generic
  { method: 'HEAD', pattern: '/object/public/:bucket/(.*)', handler: (e, d) => handleHead(e, { ...d, params: { ...d.params, isPublic: true } }) },
  { method: 'HEAD', pattern: '/object/authenticated/:bucket/(.*)', handler: handleHead },

  // Sign — single (with path) before batch (no path)
  { method: 'POST', pattern: '/object/sign/:bucket/(.*)', handler: handleSign },
  { method: 'POST', pattern: '/object/sign/:bucket', handler: handleSignBatch },

  // List
  { method: 'POST', pattern: '/object/list/:bucket', handler: handleList },

  // Move / Copy
  { method: 'POST', pattern: '/object/move', handler: handleMove },
  { method: 'POST', pattern: '/object/copy', handler: handleCopy },

  // Delete (no wildcard path — bucket only)
  { method: 'DELETE', pattern: '/object/:bucket', handler: handleDelete },

  // Upload — generic (after all more-specific /object/ routes)
  { method: 'POST', pattern: '/object/:bucket/(.*)', handler: handleUpload },
  { method: 'PUT', pattern: '/object/:bucket/(.*)', handler: handleUpload },

  // Download — generic (after specific access modes)
  { method: 'GET', pattern: '/object/:bucket/(.*)', handler: handleDownload },

  // HEAD — generic
  { method: 'HEAD', pattern: '/object/:bucket/(.*)', handler: handleHead },

  // Bucket CRUD
  { method: 'POST', pattern: '/bucket/:id/empty', handler: emptyBucket },
  { method: 'GET', pattern: '/bucket/:id', handler: getBucket },
  { method: 'PUT', pattern: '/bucket/:id', handler: updateBucket },
  { method: 'DELETE', pattern: '/bucket/:id', handler: deleteBucket },
  { method: 'GET', pattern: '/bucket', handler: listBuckets },
  { method: 'POST', pattern: '/bucket', handler: createBucket },
];

// Compile route patterns into RegExp objects once at load time.
const compiledRoutes = ROUTES.map((route) => {
  // Convert :param to named groups, and (.*) to a named path group
  let re = route.pattern
    .replace(/:(\w+)/g, '(?<$1>[^/]+)')
    .replace('(.*)', '(?<path>.*)');
  return {
    method: route.method,
    regex: new RegExp(`^${re}$`),
    handler: route.handler,
  };
});

/**
 * Matches an event to a route and invokes the handler.
 *
 * @param {object} event - API Gateway event
 * @param {object} deps - { pool, s3Client, bucketName, cedarEvaluator }
 * @returns {object} Lambda response { statusCode, headers, body }
 */
export async function route(event, deps) {
  const method = event.httpMethod;
  const fullPath = event.path || '';

  // CORS preflight — match any path
  if (method === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: { ...CORS_HEADERS },
      body: '',
    };
  }

  // Strip the /storage/v1 prefix
  if (!fullPath.startsWith(PREFIX)) {
    throw notFound(`Not found: ${fullPath}`);
  }
  const path = fullPath.slice(PREFIX.length) || '';

  for (const compiled of compiledRoutes) {
    if (compiled.method !== method) continue;
    const match = path.match(compiled.regex);
    if (match) {
      const params = { ...match.groups };
      const result = await compiled.handler(event, { ...deps, params });
      // Attach CORS header to all non-OPTIONS responses
      result.headers = { 'Access-Control-Allow-Origin': '*', ...result.headers };
      return result;
    }
  }

  throw notFound(`Not found: ${fullPath}`);
}

/**
 * Returns the handler name for a given method/path combo.
 * Used by unit tests to verify route mapping.
 */
export function resolveHandlerName(method, relativePath) {
  for (const compiled of compiledRoutes) {
    if (compiled.method !== method) continue;
    if (compiled.regex.test(relativePath)) {
      // Extract handler name from the stub's response body
      return compiled.handler;
    }
  }
  return null;
}

// Export for testing
export { ROUTES, CORS_HEADERS };
