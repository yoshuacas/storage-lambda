# Task 05: Bucket CRUD Endpoints

Agent: implementer
Design: docs/design/storage-api.md
Depends on: Task 02, Task 03

## Objective

Wire up bucket management endpoints: create, get,
update, delete, empty, and list buckets.

## Target Tests

From `test/e2e/buckets.test.mjs`:
- creates bucket with name only
- creates bucket with all options
- rejects invalid bucket name
- rejects duplicate bucket id
- lists all buckets
- returns single bucket
- returns 404 for missing bucket
- updates bucket settings
- removes limit with null
- deletes empty bucket
- rejects delete of non-empty bucket
- empties bucket

## Implementation

### `src/buckets/handler.mjs`

Export handler functions that receive
`{ event, params, pool }`:

**`createBucket`:**
1. Parse body: `{ name, id, public, file_size_limit,
   allowed_mime_types }`.
2. Default `id` to `name`, `public` to `false`.
3. Validate `name` matches `^[a-z0-9][a-z0-9._-]{1,62}$`.
   Error 400: "Bucket name must be 2-63 characters,
   start with a letter or number, and contain only
   lowercase letters, numbers, hyphens, periods, and
   underscores"
4. Validate `file_size_limit` is positive integer
   if provided.
5. Validate `allowed_mime_types` is array of strings
   if provided.
6. Call `db.buckets.createBucket(pool, ...)`.
7. Catch unique constraint violation → 409
   "Bucket already exists".
8. Return 200 `{ name }`.

**`getBucket`:**
1. `params.bucketId` from path.
2. Call `db.buckets.getBucket(pool, id)`.
3. If null → 404 "Bucket not found".
4. Return 200 with bucket object.

**`updateBucket`:**
1. Parse body for updatable fields: `public`,
   `file_size_limit`, `allowed_mime_types`.
2. Call `db.buckets.updateBucket(pool, id, fields)`.
3. Return 200 `{ message: 'Successfully updated' }`.

**`deleteBucket`:**
1. Check `db.buckets.isBucketEmpty(pool, id)`.
2. If not empty → 409 "Bucket is not empty".
3. Call `db.buckets.deleteBucket(pool, id)`.
4. Return 200 `{ message: 'Successfully deleted' }`.

**`emptyBucket`:**
1. Look up all object S3 keys for this bucket.
2. Call S3 `deleteObjects` for all keys.
3. Call `db.buckets.emptyBucket(pool, id)`.
4. Return 200 `{ message: 'Successfully emptied' }`.

**`listBuckets`:**
1. Call `db.buckets.listBuckets(pool)`.
2. Return 200 with array.

### Wire into router

Update `src/router.mjs` to connect bucket routes
to these handlers instead of 501 stubs.

## Test Requirements

Unit tests in `src/buckets/handler.test.mjs`:
- Bucket name regex validation (valid/invalid cases).
- Default values for optional fields.

## Acceptance Criteria

- All bucket E2E tests pass.
- Unit tests pass.
- Existing router tests still pass.

## Conflict Criteria

- If all target tests already pass before any code
  changes are made, investigate whether the tests
  are true positives before marking the task complete.
