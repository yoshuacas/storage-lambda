# Task 03: Database Layer

Agent: implementer
Design: docs/design/storage-api.md

## Objective

Create the database connection pool, migration SQL,
and CRUD modules for `_storage_objects` and
`_storage_buckets`.

## Target Tests

No E2E tests directly — this is infrastructure.
Subsequent tasks (05–09, 12–14) depend on this layer.

## Implementation

### `migrations/001_storage_tables.sql`

Create both tables and indexes exactly as specified
in the design's Database Schema section. Use
`CREATE TABLE IF NOT EXISTS` and
`CREATE INDEX ASYNC IF NOT EXISTS` for idempotency.

### `src/db/connection.mjs`

Export `createPool(config)` that returns a `pg.Pool`.
Support dual mode:

- **DSQL mode:** if `DSQL_ENDPOINT` env var is set,
  use `@aws-sdk/dsql-signer` to generate an IAM auth
  token. Connect to `DSQL_ENDPOINT` with IAM token
  as password, `admin` as user, `postgres` as
  database, SSL required.
- **Standard mode:** use `DATABASE_URL` or individual
  `PG_HOST`, `PG_PORT`, `PG_USER`, `PG_PASSWORD`,
  `PG_DATABASE` env vars.

Use `REGION_NAME` env var (never `AWS_REGION`).

Export `runMigration(pool)` that reads
`migrations/001_storage_tables.sql` and executes it.
For Lambda usage, the migration is run once on cold
start or via a separate invocation.

### `src/db/buckets.mjs`

Export functions that take a `pool` parameter:

- `createBucket(pool, { id, name, public,
  file_size_limit, allowed_mime_types })` — INSERT,
  returns `{ name }`.
- `getBucket(pool, id)` — SELECT by id, returns
  bucket row or null.
- `updateBucket(pool, id, fields)` — UPDATE, sets
  only provided fields. `null` values clear the
  column.
- `deleteBucket(pool, id)` — DELETE by id.
- `listBuckets(pool)` — SELECT all, ordered by name.
- `emptyBucket(pool, id)` — DELETE all from
  `_storage_objects` WHERE `bucket_id = id`. Returns
  deleted count.
- `isBucketEmpty(pool, id)` — SELECT EXISTS from
  `_storage_objects` WHERE `bucket_id = id`.

All SQL must be parameterized.

### `src/db/metadata.mjs`

Export functions that take a `pool` parameter:

- `insertObject(pool, { bucket_id, name, key,
  owner_id, content_type, size_bytes, cache_control,
  user_metadata })` — INSERT, returns the inserted
  row (including generated `id`).
- `upsertObject(pool, ...)` — INSERT ... ON CONFLICT
  (bucket_id, name) DO UPDATE. Returns the row.
- `findByPath(pool, bucket_id, name)` — SELECT by
  bucket_id + name. Returns row or null.
- `findByKey(pool, key)` — SELECT by S3 key. Returns
  row or null.
- `deleteByPaths(pool, bucket_id, names)` — DELETE
  WHERE bucket_id = $1 AND name = ANY($2). Returns
  deleted rows.
- `deleteByKey(pool, key)` — DELETE WHERE key = $1.
- `listByPrefix(pool, bucket_id, { prefix, limit,
  offset, sortBy, search })` — SELECT with LIKE
  prefix matching, pagination, sorting, and optional
  ILIKE search filter. Returns array of rows.

The `listByPrefix` function must also return virtual
folder entries. Extract distinct folder names from
object paths at the current prefix depth. Folder
entries have `id=null`, `metadata=null`, etc.

All SQL must be parameterized. Use `$1, $2, ...`
placeholders, never string interpolation.

## Test Requirements

Add unit tests:
- `src/db/buckets.test.mjs` — verify SQL query
  structure (mock pool that captures query text and
  params). Test that parameterized placeholders are
  used correctly.
- `src/db/metadata.test.mjs` — same approach. Verify
  listByPrefix builds correct WHERE clause for
  prefix, search, sortBy, limit, offset.

## Acceptance Criteria

- All DB modules export the specified functions.
- Unit tests for SQL construction pass.
- Migration SQL is valid and idempotent.
- No string interpolation of user input in any SQL.
- Existing tests still pass.

## Conflict Criteria

- If all target tests already pass before any code
  changes are made, investigate whether the tests
  are true positives before marking the task complete.
