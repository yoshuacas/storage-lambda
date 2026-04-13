# Task 06: Upload Endpoint

Agent: implementer
Design: docs/design/storage-api.md
Depends on: Task 02, Task 03, Task 04

## Objective

Implement the standard upload endpoint for POST and
PUT `/storage/v1/object/:bucketName/*path`.

## Target Tests

From `test/e2e/upload.test.mjs`:
- uploads new object via POST
- upserts object via PUT
- allows POST upsert with x-upsert header
- rejects POST duplicate without x-upsert
- returns 404 for non-existent bucket
- uses UUID-based S3 key, not user filename
- stores metadata row in _storage_objects

## Implementation

### `src/objects/upload.mjs`

Export `handleUpload({ event, params, pool, s3,
bucketName })`:

1. Extract `userId` from `extractUser(event)`.
2. Look up bucket via `db.buckets.getBucket()`.
   If null → 404 "Bucket not found".
3. Determine upsert mode:
   - PUT method → always upsert.
   - POST with `x-upsert: true` header → upsert.
   - POST without header → create only.
4. Parse request body to get file bytes:
   - If `content-type` starts with `multipart/`,
     parse multipart form data to extract `file` field.
     Use a lightweight parser (e.g., manual boundary
     parsing or `busboy` — see Open Question 1 in
     design).
   - Otherwise, treat body as binary (base64-decode
     if `isBase64Encoded` is true in the event).
5. Get `content-type` from the file or request header.
6. Get `cache-control` from request header (optional).
7. Get `x-metadata` header — if present, base64-decode
   to JSON string for `user_metadata` column.
8. If not upsert mode, check if object exists at
   this path via `db.metadata.findByPath()`.
   If exists → 409 "Object already exists at
   {bucketName}/{path}".
9. Generate S3 key via `generateKey(bucketName,
   userId, filename)`.
10. Compute MD5 of file bytes via `computeMD5()`.
11. Call `s3.operations.putObject()` with key, body,
    contentType, contentMD5, and metadata
    `{ 'original-name': objectPath }`.
12. Insert or upsert metadata via
    `db.metadata.insertObject()` or
    `db.metadata.upsertObject()`.
13. Return 200 `{ Id: row.id,
    Key: '{bucketName}/{objectPath}' }`.

The `Key` in the response is the user-visible path
(`{bucketName}/{objectPath}`), NOT the internal S3
key.

### Wire into router

Update `src/router.mjs` to connect POST/PUT
`/object/:bucket/*` routes to `handleUpload`.

## Test Requirements

Unit tests in `src/objects/upload.test.mjs`:
- Multipart body parsing extracts file bytes.
- Binary body base64 decoding.
- Upsert logic: POST without header → create-only,
  POST with x-upsert → upsert, PUT → upsert.

## Acceptance Criteria

- All upload E2E tests pass.
- Unit tests pass.
- S3 key stored in metadata is UUID-based, never
  the user filename.
- Response `Key` field is user-visible path.
- ContentMD5 is included in PutObject call.
- Existing tests still pass.

## Conflict Criteria

- If all target tests already pass before any code
  changes are made, investigate whether the tests
  are true positives before marking the task complete.
