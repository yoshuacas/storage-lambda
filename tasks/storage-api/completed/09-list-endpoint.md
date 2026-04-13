# Task 09: List Endpoint

Agent: implementer
Design: docs/design/storage-api.md
Depends on: Task 02, Task 03

## Objective

Implement the list objects endpoint for
`POST /storage/v1/object/list/:bucketName`.

## Target Tests

From `test/e2e/list.test.mjs`:
- lists objects with prefix
- paginates with limit and offset
- sorts by name ascending
- sorts by created_at descending
- filters by search term
- returns folder entries with null metadata
- returns object entries with metadata
- returns 404 for non-existent bucket
- uses default limit 100 and offset 0

## Implementation

### `src/objects/list.mjs`

Export `handleList({ event, params, pool,
bucketName })`:

1. Look up bucket via `db.buckets.getBucket()`.
   If null → 404 "Bucket not found".
2. Parse body: `{ prefix, limit, offset, sortBy,
   search }`.
3. Apply defaults: `prefix` → `''`, `limit` → 100,
   `offset` → 0.
4. Validate:
   - `limit` >= 1 if provided.
   - `offset` >= 0 if provided.
   - `sortBy.column` in `['name', 'updated_at',
     'created_at', 'last_accessed_at']` if provided.
   - `sortBy.order` in `['asc', 'desc']` if provided.
5. Call `db.metadata.listByPrefix(pool, bucketName,
   { prefix, limit, offset, sortBy, search })`.
6. Transform rows to Supabase-compatible format:
   - File entries: `{ name, id, updated_at,
     created_at, last_accessed_at: null, metadata: {
     eTag, size, mimetype, cacheControl, lastModified,
     contentLength, httpStatusCode: 200 } }`.
   - The `name` field is the filename only (strip
     the prefix from the full path).
   - Build `metadata` from DB columns: `size` from
     `size_bytes`, `mimetype` from `content_type`,
     `cacheControl` from `cache_control`,
     `contentLength` from `size_bytes`.
   - `last_accessed_at` is always `null` for v1
     (see Open Question 5 in design).
   - Folder entries: `{ name: folderName, id: null,
     updated_at: null, created_at: null,
     last_accessed_at: null, metadata: null }`.
   - Folder `name` is the folder path segment
     relative to the prefix, without slashes. E.g.,
     prefix='' with objects at 'folder/a.jpg' →
     folder entry `name: 'folder'`. Prefix='folder/'
     with objects at 'folder/sub/c.jpg' →
     `name: 'sub'`.
7. Return 200 with the array.

### Wire into router

Update `src/router.mjs` to connect
`POST /object/list/:bucket` to `handleList`.

## Acceptance Criteria

- All list E2E tests pass.
- Folder entries have null id, metadata, timestamps.
- File entries have populated metadata object matching
  Supabase format.
- Default limit=100, offset=0 applied.
- Existing tests still pass.

## Conflict Criteria

- If all target tests already pass before any code
  changes are made, investigate whether the tests
  are true positives before marking the task complete.
