# Task 13: Object Info and HEAD Endpoints

Agent: implementer
Design: docs/design/storage-api.md
Depends on: Task 02, Task 03, Task 04

## Objective

Implement GET object info (JSON metadata) and HEAD
requests (metadata as HTTP headers).

## Target Tests

From `test/e2e/info-head.test.mjs`:
- returns JSON metadata for authenticated path
- returns JSON metadata for public path
- returns 404 for non-existent object (info)
- returns metadata as HTTP headers (HEAD)
- HEAD works on /authenticated/ path
- HEAD works on /public/ path for public bucket
- HEAD returns 404 for missing object

## Implementation

### `src/objects/info.mjs`

Export two handlers:

**`handleInfo({ event, params, pool, bucketName,
objectPath, isPublic })`** — GET JSON info:

1. Look up bucket. If null → 404.
2. If `isPublic`, verify `bucket.public === true`.
   If not → 404.
3. Look up object via `db.metadata.findByPath()`.
   If null → 404.
4. Return 200 with JSON:
   ```json
   {
     "id": row.id,
     "name": row.name,
     "version": "1",
     "size": row.size_bytes,
     "content_type": row.content_type,
     "metadata": JSON.parse(row.user_metadata || '{}'),
     "created_at": row.created_at,
     "updated_at": row.updated_at
   }
   ```

**`handleHead({ event, params, pool, s3, bucketName,
objectPath, isPublic })`** — HEAD metadata headers:

1. Same bucket and object lookup as `handleInfo`.
2. Call `s3.operations.headObject()` with the
   object's S3 key to get fresh metadata from S3.
3. Return 200 with empty body and headers:
   - `Content-Type`: from S3 HeadObject
   - `Content-Length`: from S3 HeadObject
   - `ETag`: from S3 HeadObject
   - `Last-Modified`: from S3 HeadObject
   - `Cache-Control`: from DB row `cache_control`
     (or omit if null)

### Router changes

The info routes:
- `GET /object/info/authenticated/:bucket/*` →
  `handleInfo` with `isPublic: false`
- `GET /object/info/public/:bucket/*` →
  `handleInfo` with `isPublic: true`

The HEAD routes:
- `HEAD /object/:bucket/*` → `handleHead` with
  `isPublic: false`
- `HEAD /object/authenticated/:bucket/*` →
  `handleHead` with `isPublic: false`
- `HEAD /object/public/:bucket/*` → `handleHead`
  with `isPublic: true`

### Wire into router

Update `src/router.mjs` to connect info and HEAD
routes.

## Acceptance Criteria

- All info/HEAD E2E tests pass.
- Info returns JSON with Supabase-compatible fields.
- HEAD returns metadata as HTTP headers, empty body.
- Public paths work without auth.
- Existing tests still pass.

## Conflict Criteria

- If all target tests already pass before any code
  changes are made, investigate whether the tests
  are true positives before marking the task complete.
