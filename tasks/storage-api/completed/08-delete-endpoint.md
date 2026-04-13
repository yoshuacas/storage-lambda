# Task 08: Delete Endpoint

Agent: implementer
Design: docs/design/storage-api.md
Depends on: Task 02, Task 03, Task 04

## Objective

Implement the batch delete endpoint for
`DELETE /storage/v1/object/:bucketName`.

## Target Tests

From `test/e2e/delete.test.mjs`:
- deletes objects and returns metadata
- returns 404 for non-existent bucket
- returns 400 for empty prefixes
- returns 400 for missing prefixes field

## Implementation

### `src/objects/delete.mjs`

Export `handleDelete({ event, params, pool, s3,
bucketName })`:

1. Parse body: `{ prefixes }`.
2. Validate `prefixes` is a non-empty array of
   strings. If missing or empty → 400 "prefixes must
   be a non-empty array".
3. Look up bucket via `db.buckets.getBucket()`.
   If null → 404 "Bucket not found".
4. Look up S3 keys for all paths via
   `db.metadata.deleteByPaths(pool, bucketName,
   prefixes)`. This returns the deleted rows.
5. If any rows had S3 keys, call
   `s3.operations.deleteObjects()` with the keys.
6. Return 200 with array of deleted objects:
   `[{ name, bucket_id, id }]`.

Note: deleting a non-existent object path is a no-op.
The response array only contains objects that actually
existed and were deleted.

### Wire into router

Update `src/router.mjs` to connect
`DELETE /object/:bucket` to `handleDelete`.

## Acceptance Criteria

- All delete E2E tests pass.
- Both S3 objects and metadata rows are removed.
- Response includes only actually-deleted objects.
- Existing tests still pass.

## Conflict Criteria

- If all target tests already pass before any code
  changes are made, investigate whether the tests
  are true positives before marking the task complete.
