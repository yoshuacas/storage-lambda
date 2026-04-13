# Task 04: S3 Operations Layer

Agent: implementer
Design: docs/design/storage-api.md

## Objective

Create the S3 client wrapper with PutObject,
DeleteObjects, CopyObject, HeadObject, and presigned
GET URL generation.

## Target Tests

No E2E tests directly — this is infrastructure.
Subsequent tasks (06–08, 12–14) depend on this layer.

## Implementation

### `src/s3/client.mjs`

Export `createS3Client(region)` that returns an
`S3Client` from `@aws-sdk/client-s3`. Use
`REGION_NAME` env var (passed as `region` param).

### `src/s3/operations.mjs`

Export functions that take `{ s3Client, bucketName }`
as first parameter:

- `putObject(deps, { key, body, contentType,
  contentMD5, metadata })` — `PutObjectCommand` with
  `ContentMD5`, `ContentType`, and `Metadata`
  (including `original-name`). The `contentMD5` is
  computed from the body as base64-encoded MD5.
  Export a helper `computeMD5(buffer)` that uses
  `crypto.createHash('md5')`.
- `deleteObjects(deps, keys)` — `DeleteObjectsCommand`
  with batch of keys (up to 1000).
- `copyObject(deps, { sourceKey, destKey })` —
  `CopyObjectCommand` with `CopySource` set to
  `{bucket}/{sourceKey}`.
- `headObject(deps, key)` — `HeadObjectCommand`.
  Returns `{ contentType, contentLength, eTag,
  lastModified, metadata }`.

### `src/s3/presign.mjs`

Export:

- `generatePresignedGetUrl(s3Client, { bucket, key,
  sizeBytes, downloadFilename })` — uses
  `@aws-sdk/s3-request-presigner` `getSignedUrl` with
  `GetObjectCommand`. TTL calculated by dynamic
  formula:
  ```
  Math.max(60, Math.min(3600,
    Math.ceil(sizeBytes / 500_000) * 30))
  ```
  If `downloadFilename` is provided (from `?download`
  query param), add `ResponseContentDisposition:
  'attachment; filename="<name>"'` to the command.
  If `download` param is present but empty, use
  `ResponseContentDisposition: 'attachment'`.

- `calculateTTL(sizeBytes)` — exported for testing.

## Test Requirements

Add unit tests:
- `src/s3/presign.test.mjs` — test `calculateTTL`:
  0 bytes → 60s, 500KB → 30s (min 60), 1MB → 60s,
  10MB → 600s, 60MB+ → 3600s (cap). Test that
  presigned URL includes download disposition when
  filename given.
- `src/s3/operations.test.mjs` — test `computeMD5`
  returns correct base64 hash. Mock S3Client to
  verify command parameters (ContentMD5, Metadata).

## Acceptance Criteria

- All S3 modules export the specified functions.
- `calculateTTL` unit tests pass with boundary values.
- `computeMD5` returns correct MD5 for known input.
- Existing tests still pass.

## Conflict Criteria

- If all target tests already pass before any code
  changes are made, investigate whether the tests
  are true positives before marking the task complete.
