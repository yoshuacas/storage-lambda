# Task 12: Move and Copy Endpoints

Agent: implementer
Design: docs/design/storage-api.md
Depends on: Task 02, Task 03, Task 04

## Objective

Implement move and copy object endpoints.

## Target Tests

From `test/e2e/move-copy.test.mjs`:
- moves object to new path
- returns 404 for non-existent source (move)
- returns 409 if destination exists (move)
- moves across buckets
- copies object to new path
- returns 404 for non-existent source (copy)
- returns 409 if destination exists (copy)
- copies across buckets

## Implementation

### `src/objects/move.mjs`

Export `handleMove({ event, params, pool, s3 })`:

1. Parse body: `{ bucketId, sourceKey, destinationKey,
   destinationBucket }`. Default `destinationBucket`
   to `bucketId`.
2. Look up source bucket, verify exists.
3. Look up source object via `db.metadata.findByPath(
   pool, bucketId, sourceKey)`. If null → 404
   "Object not found".
4. Look up destination bucket if different.
5. Check destination path does not exist via
   `db.metadata.findByPath(pool, destBucket,
   destinationKey)`. If exists → 409 "Object already
   exists at destination".
6. Generate new UUID S3 key for destination.
7. S3 `copyObject` from source S3 key to new key.
8. S3 `deleteObject` (single) on source S3 key.
   Use `DeleteObjectsCommand` with one key, or add
   a single-delete helper to `s3/operations.mjs`.
9. Update metadata row: set `name` to
   `destinationKey`, `key` to new S3 key,
   `bucket_id` to `destinationBucket`.
10. Return 200 `{ message: 'Successfully moved',
    Id: row.id,
    Key: '{destBucket}/{destinationKey}' }`.

### `src/objects/copy.mjs`

Export `handleCopy({ event, params, pool, s3 })`:

1. Parse body: same as move.
2. Same validation as move (steps 2–5).
3. Generate new UUID S3 key for destination.
4. S3 `copyObject` from source S3 key to new key.
5. Insert new metadata row with destination path,
   new S3 key, same content_type, size_bytes from
   source.
6. Return 200 `{ Id: newRow.id,
   Key: '{destBucket}/{destinationKey}' }`.

### Wire into router

Update `src/router.mjs`:
- `POST /object/move` → `handleMove`
- `POST /object/copy` → `handleCopy`

## Acceptance Criteria

- All move/copy E2E tests pass.
- Move: source path gone, destination path exists.
- Copy: both paths exist with separate S3 keys.
- Cross-bucket operations work.
- Existing tests still pass.

## Notes

- Cedar action for both move and copy is
  `storage.move` (not separate `storage.copy`).
  This is intentional per design — separate copy
  action adds no security benefit. Cedar integration
  is wired in Task 15.

## Conflict Criteria

- If all target tests already pass before any code
  changes are made, investigate whether the tests
  are true positives before marking the task complete.
