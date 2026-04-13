# storage-lambda Agent Guide

This document is for AI agents and automated tools integrating with or extending storage-lambda. It covers the library's API surface, internal structure, conventions, and worked examples.

## Overview

storage-lambda is a Node.js 20.x library that implements the Supabase Storage REST API backed by S3 and PostgreSQL. It runs on AWS Lambda behind API Gateway. The library exports a single factory function `createStorage()` that returns a Lambda handler.

The library is wire-compatible with `@supabase/supabase-js` storage methods. All endpoints match Supabase's request/response format exactly.

## Entry Point

```javascript
import { createStorage } from 'storage-lambda';
```

### createStorage(config)

Returns `{ handler, triggerHandler }`.

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `config.bucket` | string | Yes | S3 bucket name |
| `config.region` | string | Yes | AWS region (use `REGION_NAME` env var, not `AWS_REGION`) |
| `config.cedarEvaluator` | async function | No | `({ principal, action, resource }) => { allowed: boolean }` |
| `config.pool` | pg.Pool | No | Reuse existing PostgreSQL connection pool |
| `config.s3Client` | S3Client | No | Reuse existing AWS S3 client |

**Returns:**

| Field | Type | Description |
|-------|------|-------------|
| `handler` | async function | Lambda handler for API Gateway events. Routes `/storage/v1/*` requests |
| `triggerHandler` | async function | Lambda handler for S3 event notifications |

**Example: standalone Lambda**

```javascript
import { createStorage } from 'storage-lambda';

const storage = createStorage({
  bucket: process.env.BUCKET_NAME,
  region: process.env.REGION_NAME,
});

export const handler = (event) => storage.handler(event);
```

**Example: combined with pgrest-lambda**

```javascript
import { createPgrest } from 'pgrest-lambda';
import { createStorage } from 'storage-lambda';

const pgrest = createPgrest();
const storage = createStorage({
  bucket: process.env.BUCKET_NAME,
  region: process.env.REGION_NAME,
});

export async function handler(event) {
  if (event.path?.startsWith('/storage/v1/')) return storage.handler(event);
  return pgrest.handler(event);
}
```

**Example: with Cedar authorization**

```javascript
import { createStorage } from 'storage-lambda';

const storage = createStorage({
  bucket: process.env.BUCKET_NAME,
  region: process.env.REGION_NAME,
  cedarEvaluator: async ({ principal, action, resource }) => {
    // principal: 'PgrestLambda::User::"user-uuid"'
    // action:    'PgrestLambda::Action::"storage.upload"'
    // resource:  'PgrestLambda::StorageBucket::"avatars"'
    //        or: 'PgrestLambda::StorageObject::"avatars/path/to/file.jpg"'
    return { allowed: true };
  },
});

export const handler = (event) => storage.handler(event);
```

**Example: shared pool with pgrest-lambda**

```javascript
import { createPool } from 'storage-lambda/db/connection.mjs';
import { createStorage } from 'storage-lambda';
import { createPgrest } from 'pgrest-lambda';

const pool = createPool({ region: process.env.REGION_NAME });
const storage = createStorage({ bucket: process.env.BUCKET_NAME, region: process.env.REGION_NAME, pool });
const pgrest = createPgrest({ pool });

export async function handler(event) {
  if (event.path?.startsWith('/storage/v1/')) return storage.handler(event);
  return pgrest.handler(event);
}
```

## Required Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `BUCKET_NAME` | Yes | S3 bucket name |
| `REGION_NAME` | Yes | AWS region |
| `JWT_SECRET` | Yes | HMAC secret for signed URL tokens. Library throws on import if missing |
| `DSQL_ENDPOINT` | If DSQL | Aurora DSQL endpoint |
| `DATABASE_URL` | If standard PG | PostgreSQL connection string |
| `PG_HOST` | If standard PG (alt) | PostgreSQL host |
| `PG_PORT` | If standard PG (alt) | PostgreSQL port (default: 5432) |
| `PG_USER` | If standard PG (alt) | PostgreSQL user |
| `PG_PASSWORD` | If standard PG (alt) | PostgreSQL password |
| `PG_DATABASE` | If standard PG (alt) | PostgreSQL database |

## Event Format

The handler expects API Gateway REST API (v1) proxy integration events:

```javascript
{
  httpMethod: 'POST',
  path: '/storage/v1/object/avatars/profile.jpg',
  headers: {
    'authorization': 'Bearer eyJ...',
    'content-type': 'image/jpeg',
    // optional:
    'x-upsert': 'true',
    'x-metadata': 'eyJjdXN0b20iOiJ2YWx1ZSJ9',  // base64 JSON
    'cache-control': 'max-age=3600',
  },
  body: '<base64-encoded-file-bytes>',
  isBase64Encoded: true,
  queryStringParameters: {},
  requestContext: {
    authorizer: {
      role: 'authenticated',    // 'anon' | 'authenticated' | 'service_role'
      userId: 'user-uuid-here', // '' for anon
      email: 'user@example.com', // '' for anon
    },
  },
}
```

## Response Format

All responses follow this structure:

```javascript
{
  statusCode: 200,       // HTTP status code (number)
  headers: {
    'Access-Control-Allow-Origin': '*',
    // Additional headers vary by endpoint
  },
  body: '{"json":"string"}',  // Always a JSON string
}
```

Error responses:

```javascript
{
  statusCode: 404,
  headers: { 'Access-Control-Allow-Origin': '*' },
  body: '{"statusCode":"404","error":"Not Found","message":"Object not found"}',
}
```

Note: the `statusCode` inside the body is a string (matching Supabase's format).

## Complete API Reference

All paths are prefixed with `/storage/v1`.

### POST /object/:bucket/*path -- Upload

Upload a file. POST creates new (or upserts with `x-upsert: true`). PUT always upserts.

**Request headers:**
- `authorization: Bearer <jwt>` (required)
- `content-type: <mime>` (required)
- `x-upsert: true` (optional, POST only)
- `x-metadata: <base64-json>` (optional, custom metadata)
- `cache-control: <value>` (optional)

**Request body:** File bytes (binary or base64) or multipart form data with `file` field.

**Response 200:**
```json
{ "Id": "generated-uuid", "Key": "avatars/profile.jpg" }
```

`Key` is `{bucket}/{path}` (user-visible), not the internal S3 key.

**Errors:** 404 (bucket not found), 409 (exists, no upsert), 413 (size limit), 415 (mime type)

**Example -- programmatic upload test:**
```javascript
const event = {
  httpMethod: 'POST',
  path: '/storage/v1/object/avatars/profile.jpg',
  headers: {
    'authorization': 'Bearer test-token',
    'content-type': 'image/jpeg',
  },
  body: Buffer.from('fake-image-bytes').toString('base64'),
  isBase64Encoded: true,
  requestContext: {
    authorizer: { role: 'authenticated', userId: 'user-1', email: '' },
  },
};

const result = await storage.handler(event);
// result.statusCode === 200
// JSON.parse(result.body) === { Id: '...', Key: 'avatars/profile.jpg' }
```

### GET /object/:bucket/*path -- Download (authenticated)

Also matches `/object/authenticated/:bucket/*path`.

**Response 302:** Redirects to presigned S3 GET URL.

**Query params:** `download` (optional) -- forces `Content-Disposition: attachment`. Value is optional custom filename.

**Example:**
```javascript
const event = {
  httpMethod: 'GET',
  path: '/storage/v1/object/avatars/profile.jpg',
  headers: { 'authorization': 'Bearer test-token' },
  queryStringParameters: { download: 'my-photo.jpg' },
  requestContext: {
    authorizer: { role: 'authenticated', userId: 'user-1', email: '' },
  },
};

const result = await storage.handler(event);
// result.statusCode === 302
// result.headers.Location === 'https://s3...presigned-url'
```

### GET /object/public/:bucket/*path -- Download (public)

No authorization required. Bucket must have `public = true`.

**Response 302:** Redirects to presigned S3 GET URL.

### DELETE /object/:bucket -- Delete files

**Request body:**
```json
{ "prefixes": ["file1.jpg", "folder/file2.jpg"] }
```

**Response 200:**
```json
[
  { "name": "file1.jpg", "bucket_id": "avatars", "id": "uuid" }
]
```

**Example:**
```javascript
const event = {
  httpMethod: 'DELETE',
  path: '/storage/v1/object/avatars',
  headers: { 'authorization': 'Bearer test-token' },
  body: JSON.stringify({ prefixes: ['profile.jpg'] }),
  requestContext: {
    authorizer: { role: 'authenticated', userId: 'user-1', email: '' },
  },
};

const result = await storage.handler(event);
// result.statusCode === 200
```

### POST /object/list/:bucket -- List files

**Request body:**
```json
{
  "prefix": "photos/",
  "limit": 100,
  "offset": 0,
  "sortBy": { "column": "name", "order": "asc" },
  "search": "profile"
}
```

All fields optional. Defaults: prefix `""`, limit `100`, offset `0`, sort by name asc.

**Response 200:** Array of file and folder entries.

File entry:
```json
{
  "name": "profile.jpg",
  "id": "uuid",
  "updated_at": "2024-01-01T00:00:00Z",
  "created_at": "2024-01-01T00:00:00Z",
  "last_accessed_at": null,
  "metadata": {
    "eTag": "\"uuid\"",
    "size": 12345,
    "mimetype": "image/jpeg",
    "cacheControl": "max-age=3600",
    "lastModified": "2024-01-01T00:00:00Z",
    "contentLength": 12345,
    "httpStatusCode": 200
  }
}
```

Folder entry:
```json
{
  "name": "subfolder",
  "id": null,
  "updated_at": null,
  "created_at": null,
  "last_accessed_at": null,
  "metadata": null
}
```

### POST /object/sign/:bucket/*path -- Signed download URL

**Request body:**
```json
{ "expiresIn": 3600 }
```

`expiresIn` must be a positive integer (seconds).

**Response 200:**
```json
{ "signedURL": "/storage/v1/object/sign/avatars/profile.jpg?token=eyJ..." }
```

### POST /object/sign/:bucket -- Batch signed URLs

**Request body:**
```json
{ "paths": ["file1.jpg", "file2.jpg"], "expiresIn": 3600 }
```

**Response 200:**
```json
[
  { "path": "file1.jpg", "signedURL": "/storage/v1/object/sign/avatars/file1.jpg?token=...", "error": null },
  { "path": "missing.jpg", "signedURL": null, "error": "Object not found" }
]
```

### POST /object/upload/sign/:bucket/*path -- Create signed upload URL

**Request headers:** `authorization`, optionally `x-upsert: true`.

**Response 200:**
```json
{
  "url": "/storage/v1/object/upload/sign/avatars/large.mp4?token=eyJ...",
  "token": "eyJ..."
}
```

Token is valid for 2 hours.

### PUT /object/upload/sign/:bucket/*path?token= -- Upload via signed URL

**Query params:** `token` (required, from `createSignedUploadUrl`).

**Request body:** File bytes (same format as standard upload).

No `authorization` header required.

**Response 200:**
```json
{ "Key": "avatars/large.mp4" }
```

### POST /object/move -- Move file

**Request body:**
```json
{
  "bucketId": "avatars",
  "sourceKey": "old/path.jpg",
  "destinationKey": "new/path.jpg",
  "destinationBucket": "other-bucket"
}
```

`destinationBucket` optional, defaults to `bucketId`.

**Response 200:**
```json
{ "message": "Successfully moved", "Id": "uuid", "Key": "other-bucket/new/path.jpg" }
```

### POST /object/copy -- Copy file

Same request/response format as move, without the `message` field:

**Response 200:**
```json
{ "Id": "uuid", "Key": "avatars/copy.jpg" }
```

### GET /object/info/authenticated/:bucket/*path -- File info (JSON)

**Response 200:**
```json
{
  "id": "uuid",
  "name": "profile.jpg",
  "version": "1",
  "size": 12345,
  "content_type": "image/jpeg",
  "metadata": {},
  "created_at": "2024-01-01T00:00:00Z",
  "updated_at": "2024-01-01T00:00:00Z"
}
```

Also available at `/object/info/public/:bucket/*path` (no auth, bucket must be public).

### HEAD /object/:bucket/*path -- File metadata (headers)

Returns metadata as HTTP headers with empty body:
- `Content-Type`
- `Content-Length`
- `ETag`
- `Last-Modified`
- `Cache-Control` (if set during upload)

Also available at `/object/authenticated/:bucket/*path` and `/object/public/:bucket/*path`.

### Bucket Endpoints

**GET /bucket** -- List all buckets. Returns array.

**POST /bucket** -- Create bucket.
```json
{
  "name": "documents",
  "id": "documents",
  "public": false,
  "file_size_limit": 10485760,
  "allowed_mime_types": ["application/pdf"]
}
```
Only `name` required. `id` defaults to `name`. Returns `{ "name": "documents" }`.

**GET /bucket/:id** -- Get bucket. Returns bucket object.

**PUT /bucket/:id** -- Update bucket.
```json
{ "public": true, "file_size_limit": null, "allowed_mime_types": null }
```
Pass `null` to remove a limit. Returns `{ "message": "Successfully updated" }`.

**DELETE /bucket/:id** -- Delete bucket (must be empty). Returns `{ "message": "Successfully deleted" }`.

**POST /bucket/:id/empty** -- Empty bucket. Returns `{ "message": "Successfully emptied" }`.

## Project Structure

```
src/
  index.mjs              # createStorage() factory, lazy init, error boundary
  router.mjs             # Route matching, CORS, path parsing
  objects/
    upload.mjs           # POST/PUT /object/:bucket/* -- file parsing, validation, S3 put
    download.mjs         # GET /object/* -- presigned URL redirect
    delete.mjs           # DELETE /object/:bucket -- batch delete
    list.mjs             # POST /object/list/:bucket -- prefix query, pagination, sort
    move.mjs             # POST /object/move -- S3 copy+delete with rollback
    copy.mjs             # POST /object/copy -- S3 copy + new metadata
    info.mjs             # GET /object/info/*, HEAD /object/* -- metadata
    sign.mjs             # Signed URL create/verify/upload
  buckets/
    handler.mjs          # Bucket CRUD (create, get, update, delete, empty, list)
  trigger/
    index.mjs            # S3 event handler (ObjectCreated/Removed)
  s3/
    client.mjs           # createS3Client(region)
    operations.mjs       # putObject, deleteObjects (chunked), copyObject, headObject
    presign.mjs          # generatePresignedGetUrl, calculateTTL
  db/
    connection.mjs       # createPool (DSQL/standard), runMigration
    metadata.mjs         # _storage_objects CRUD (insert, upsert, find, delete, list)
    buckets.mjs          # _storage_buckets CRUD (create, get, update, delete, list)
  shared/
    auth.mjs             # extractUser, buildCedarRequest, authorize
    keys.mjs             # generateKey, parseKey
    errors.mjs           # StorageError class, factory functions
    jwt.mjs              # signToken, verifyToken (HMAC-SHA256)
migrations/
  001_storage_tables.sql # DDL for _storage_buckets and _storage_objects
```

## Internal Conventions

### Error Handling

All handlers throw `StorageError` instances. The error boundary in `src/index.mjs` catches them and converts to the Supabase error JSON format. Unknown errors return 500 with a generic message (details logged, not exposed).

```javascript
import { notFound, badRequest, conflict, forbidden } from './shared/errors.mjs';

throw notFound('Object not found');
// Produces: { statusCode: '404', error: 'Not Found', message: 'Object not found' }
```

Available factories: `notFound()`, `unauthorized()`, `forbidden()`, `conflict()`, `badRequest()`, `payloadTooLarge()`, `unsupportedMediaType()`.

### SQL Safety

All SQL uses parameterized queries. The `updateBucket` function uses a column whitelist (`UPDATABLE_COLUMNS`) to prevent SQL injection through column names.

### S3 Key Generation

```javascript
import { generateKey, parseKey } from './shared/keys.mjs';

const key = generateKey('avatars', 'user-123', 'photo.jpg');
// 'avatars/user-123/a1b2c3d4-e5f6-7890-abcd-ef1234567890.jpg'

const parts = parseKey(key);
// { bucket: 'avatars', userId: 'user-123', uuid: 'a1b2c3d4-...', ext: 'jpg' }
```

### Authorization Flow

1. `extractUser(event)` reads `role`, `userId`, `email` from `event.requestContext.authorizer`
2. `authorize({ user, action, resource, cedarEvaluator })` checks:
   - If `user.role === 'service_role'`, allow immediately
   - If no `cedarEvaluator` provided, allow (no-op)
   - Otherwise, build Cedar request and evaluate
3. On denial, throws `forbidden('Access denied')`

### Database Connection

`createPool()` auto-detects mode:
1. If `DSQL_ENDPOINT` is set, uses DSQL with IAM auth tokens
2. If `DATABASE_URL` is set, uses direct connection string
3. Otherwise, uses `PG_HOST`/`PG_PORT`/`PG_USER`/`PG_PASSWORD`/`PG_DATABASE`

## Testing

### Running Tests

```bash
JWT_SECRET=test-secret npm test
```

`JWT_SECRET` must be set or the sign module throws on import.

### Test Structure

Tests use Node.js built-in test runner (`node:test`). Co-located with source:

```
src/shared/keys.test.mjs
src/shared/errors.test.mjs
src/shared/jwt.test.mjs
src/db/buckets.test.mjs
src/s3/presign.test.mjs
src/objects/upload.test.mjs
test/e2e/*.test.mjs           # End-to-end tests with mock S3 + mock DB
```

E2E tests use mock S3 client and mock database pool. The mock S3 client stores objects in a `Map` (`client._store`).

### Writing New Tests

```javascript
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';

describe('myFeature', () => {
  it('does the thing', async () => {
    // Arrange
    const event = {
      httpMethod: 'GET',
      path: '/storage/v1/object/my-bucket/file.txt',
      headers: { 'authorization': 'Bearer token' },
      requestContext: {
        authorizer: { role: 'authenticated', userId: 'u1', email: '' },
      },
    };

    // Act
    const result = await storage.handler(event);

    // Assert
    assert.equal(result.statusCode, 200);
  });
});
```

## Complete Setup Example (End-to-End)

This walkthrough sets up storage-lambda from scratch.

### 1. Install

```bash
mkdir my-storage-api && cd my-storage-api
npm init -y
npm install storage-lambda
```

### 2. Create the database

```bash
# Start a local PostgreSQL (or use an existing one)
createdb storage_dev

# Run the migration
psql storage_dev -f node_modules/storage-lambda/migrations/001_storage_tables.sql
```

### 3. Create a bucket

```bash
psql storage_dev -c "INSERT INTO _storage_buckets (id, name, public) VALUES ('avatars', 'avatars', false);"
```

### 4. Write the Lambda handler

```javascript
// handler.mjs
import { createStorage } from 'storage-lambda';

const storage = createStorage({
  bucket: process.env.BUCKET_NAME,
  region: process.env.REGION_NAME,
});

export const handler = (event) => storage.handler(event);
```

### 5. Set environment variables

```bash
export BUCKET_NAME=my-app-storage-bucket
export REGION_NAME=us-east-1
export JWT_SECRET=change-me-in-production
export DATABASE_URL=postgresql://localhost:5432/storage_dev
```

### 6. Deploy to Lambda

Package `handler.mjs` and `node_modules/` into a zip. Deploy with your preferred tool (SAM, CDK, Terraform, console).

Configure API Gateway with a catch-all route:
```
ANY /storage/v1/{proxy+} --> your Lambda
```

### 7. Test with supabase-js

```javascript
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  'https://your-api-gateway-url.execute-api.us-east-1.amazonaws.com/prod',
  'your-anon-key',
);

// Upload
const { data, error } = await supabase.storage
  .from('avatars')
  .upload('test.txt', new Blob(['hello world']), {
    contentType: 'text/plain',
  });

console.log(data); // { Id: 'uuid', Key: 'avatars/test.txt' }

// Download
const { data: blob } = await supabase.storage
  .from('avatars')
  .download('test.txt');

console.log(await blob.text()); // 'hello world'

// List
const { data: files } = await supabase.storage
  .from('avatars')
  .list();

console.log(files); // [{ name: 'test.txt', id: '...', ... }]

// Delete
await supabase.storage.from('avatars').remove(['test.txt']);
```

### 8. Set up the S3 trigger (optional)

```javascript
// trigger.mjs
import { createTrigger } from 'storage-lambda/trigger';

const trigger = createTrigger({
  region: process.env.REGION_NAME,
});

export const handler = trigger.handler;
```

Deploy as a separate Lambda. Configure S3 bucket notifications to invoke it on `ObjectCreated` and `ObjectRemoved` events.

## Extending storage-lambda

### Custom Middleware

Wrap the handler to add custom logic:

```javascript
import { createStorage } from 'storage-lambda';

const storage = createStorage({
  bucket: process.env.BUCKET_NAME,
  region: process.env.REGION_NAME,
});

export async function handler(event) {
  // Custom pre-processing
  console.log(`${event.httpMethod} ${event.path}`);

  const result = await storage.handler(event);

  // Custom post-processing
  result.headers['X-Custom-Header'] = 'value';

  return result;
}
```

### Custom Cedar Evaluator

```javascript
import { createStorage } from 'storage-lambda';
import { cedar } from '@cedar-policy/cedar-wasm';

const policies = `
  permit(
    principal is PgrestLambda::User,
    action == PgrestLambda::Action::"storage.upload",
    resource is PgrestLambda::StorageBucket
  );
`;

const storage = createStorage({
  bucket: process.env.BUCKET_NAME,
  region: process.env.REGION_NAME,
  cedarEvaluator: async ({ principal, action, resource }) => {
    const response = cedar.isAuthorized({
      principal,
      action,
      resource,
      policies,
      entities: [],
    });
    return { allowed: response.decision === 'Allow' };
  },
});

export const handler = (event) => storage.handler(event);
```

### Injecting Test Dependencies

For testing, pass mock S3 and database:

```javascript
import { createStorage } from 'storage-lambda';

const mockS3 = {
  _store: new Map(),
  send: async (command) => {
    // Mock implementation
  },
};

const mockPool = {
  query: async (sql, params) => {
    // Mock implementation
    return { rows: [], rowCount: 0 };
  },
};

const storage = createStorage({
  bucket: 'test-bucket',
  region: 'us-east-1',
  pool: mockPool,
  s3Client: mockS3,
});

// Now storage.handler uses your mocks
```
