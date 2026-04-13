# Task 07: Download Endpoints

Agent: implementer
Design: docs/design/storage-api.md
Depends on: Task 02, Task 03, Task 04

## Objective

Implement authenticated and public download endpoints
that redirect to presigned S3 GET URLs.

## Target Tests

From `test/e2e/download.test.mjs`:
- returns 302 redirect for authenticated download
- authenticated path works via /authenticated/
- sets content-disposition with ?download param
- sets custom filename with ?download=name
- returns 404 for non-existent bucket
- returns 404 for non-existent object
- succeeds without auth for public bucket
- returns 404 for non-public bucket
- returns 404 for missing object in public bucket

## Implementation

### `src/objects/download.mjs`

Export `handleDownload({ event, params, pool, s3,
bucketName, objectPath, isPublic })`:

1. Look up bucket via `db.buckets.getBucket()`.
   If null → 404 "Bucket not found".
2. If `isPublic`:
   - Bucket must have `public === true`. If not →
     404 "Bucket not found" (do not reveal private
     bucket existence).
3. Look up object via
   `db.metadata.findByPath(pool, bucketName, objectPath)`.
   If null → 404 "Object not found".
4. Parse `download` query parameter:
   - If present with value → filename for disposition.
   - If present without value → attachment disposition.
   - If absent → no disposition override.
5. Generate presigned GET URL via
   `s3.presign.generatePresignedGetUrl()` with the
   object's S3 key, size_bytes, and download filename.
6. Return 302 with `Location` header set to the
   presigned URL.

### Router changes

The router must distinguish three download paths:

- `GET /object/public/:bucket/*` → `isPublic: true`,
  no auth required.
- `GET /object/authenticated/:bucket/*` →
  `isPublic: false`, auth required.
- `GET /object/:bucket/*` → `isPublic: false`, auth
  required (same as authenticated).

The `/authenticated/` and base paths behave
identically — both require JWT. The path variant
exists for supabase-js compatibility.

### Wire into router

Update `src/router.mjs` to connect download routes
to `handleDownload` with appropriate `isPublic` flag.

## Acceptance Criteria

- All download E2E tests pass.
- Downloads return 302, never file bytes.
- Presigned URL has dynamic TTL based on file size.
- `?download` param triggers content-disposition.
- Public path requires no auth but bucket must be
  public.
- Existing tests still pass.

## Conflict Criteria

- If all target tests already pass before any code
  changes are made, investigate whether the tests
  are true positives before marking the task complete.
