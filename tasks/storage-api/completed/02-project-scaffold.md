# Task 02: Project Scaffold

Agent: implementer
Design: docs/design/storage-api.md

## Objective

Build the project foundation: error types, key
generation, auth extraction, router, and entry point.

## Target Tests

From `test/e2e/router.test.mjs`:
- returns 404 for unknown path
- returns 404 for root path
- handles CORS preflight

## Implementation

### `src/shared/errors.mjs`

Create `StorageError` class extending `Error` with
`statusCode` (string), `error` (name), `message`
fields. Serializes to the Supabase error format:
`{ statusCode, error, message }`.

Export factory functions:
- `notFound(message)` — 404 / "Not Found"
- `unauthorized(message)` — 401 / "Unauthorized"
- `forbidden(message)` — 403 / "Forbidden"
- `conflict(message)` — 409 / "Conflict"
- `badRequest(message)` — 400 / "Bad Request"
- `payloadTooLarge(message)` — 413 / "Payload Too Large"
- `unsupportedMediaType(message)` — 415 / "Unsupported Media Type"

### `src/shared/keys.mjs`

Export:
- `generateKey(bucket, userId, filename)` — returns
  `{bucket}/{userId}/{uuid}.{ext}`. UUID via
  `crypto.randomUUID()`. Extension from filename,
  defaults to `bin`.
- `parseKey(key)` — returns
  `{ bucket, userId, uuid, ext }`.

### `src/shared/auth.mjs`

Export:
- `extractUser(event)` — reads
  `event.requestContext.authorizer` and returns
  `{ role, userId, email }`.

Cedar policy evaluation will be added in Task 15.
For now, export a placeholder `authorize()` that
always resolves (permits).

### `src/router.mjs`

Route matching for `/storage/v1/*` paths. Parse
`httpMethod` and `path` from the API Gateway event.
Extract `:bucketName` and `*path` parameters.

Route table (stubbed handlers return 501 for now):
- `POST /storage/v1/object/:bucket/*` → upload
- `PUT /storage/v1/object/:bucket/*` → upload
- `GET /storage/v1/object/public/:bucket/*` → download
- `GET /storage/v1/object/authenticated/:bucket/*` → download
- `GET /storage/v1/object/info/authenticated/:bucket/*` → info
- `GET /storage/v1/object/info/public/:bucket/*` → info
- `GET /storage/v1/object/:bucket/*` → download
- `HEAD /storage/v1/object/public/:bucket/*` → head
- `HEAD /storage/v1/object/authenticated/:bucket/*` → head
- `HEAD /storage/v1/object/:bucket/*` → head
- `DELETE /storage/v1/object/:bucket` → delete
- `POST /storage/v1/object/list/:bucket` → list
- `POST /storage/v1/object/sign/:bucket/*` → sign (single)
- `POST /storage/v1/object/sign/:bucket` → sign (batch)
- `POST /storage/v1/object/upload/sign/:bucket/*` → createSignedUpload
- `PUT /storage/v1/object/upload/sign/:bucket/*` → uploadViaSigned
- `POST /storage/v1/object/move` → move
- `POST /storage/v1/object/copy` → copy
- `GET /storage/v1/bucket` → listBuckets
- `POST /storage/v1/bucket` → createBucket
- `GET /storage/v1/bucket/:id` → getBucket
- `PUT /storage/v1/bucket/:id` → updateBucket
- `DELETE /storage/v1/bucket/:id` → deleteBucket
- `POST /storage/v1/bucket/:id/empty` → emptyBucket
- `OPTIONS *` → CORS preflight (204)

Return 404 for unmatched paths.

CORS preflight response (204):
- `Access-Control-Allow-Origin: *`
- `Access-Control-Allow-Methods: GET, POST, PUT, DELETE, HEAD, OPTIONS`
- `Access-Control-Allow-Headers: authorization, content-type, x-upsert, x-metadata, cache-control, range`

All non-OPTIONS responses should include
`Access-Control-Allow-Origin: *` header.

### `src/index.mjs`

Export `createStorage({ bucket, region,
cedarEvaluator })`. Returns `{ handler }` where
handler:
1. Initializes dependencies on first call (lazy):
   DB pool via `createPool()` (from Task 03 — stub
   as null until Task 03 is complete), S3 client
   via `createS3Client(region)` (from Task 04 —
   stub as null until Task 04 is complete).
2. Calls `router.route(event, { pool, s3Client,
   bucketName: bucket, cedarEvaluator })`.
3. Catches `StorageError` and returns the error
   response with matching HTTP status code.
4. Catches unexpected errors and returns 500.

The deps object (`{ pool, s3Client, bucketName,
cedarEvaluator }`) is passed through the router to
each handler. This is how all handlers receive their
dependencies.

Validate required env vars at initialization:
- `JWT_SECRET` must be set (needed by Task 10+).
  Throw if missing.

Replace the minimal stub from Task 01 with this
real implementation.

## Test Requirements

Add unit tests:
- `src/shared/keys.test.mjs` — generateKey format,
  no-extension default, multi-dot filenames, parseKey
  round-trip.
- `src/shared/errors.test.mjs` — each factory
  returns correct shape, StorageError JSON
  serialization.
- `src/router.test.mjs` — routes map to correct
  handler names, unknown path returns 404, CORS
  preflight returns 204.

## Acceptance Criteria

- Router E2E tests pass (404 for unknown, CORS).
- Unit tests for keys, errors, router pass.
- Existing tests still pass.
- `npm test` runs unit tests cleanly.

## Conflict Criteria

- If all target tests already pass before any code
  changes are made, investigate whether the tests
  are true positives before marking the task complete.
