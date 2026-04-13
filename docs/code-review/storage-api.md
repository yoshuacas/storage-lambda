# Code Review: storage-api

## Correctness

### Copy handler authorizes with wrong Cedar action

**File:** `src/objects/copy.mjs` (line 27)

The copy handler authorizes using `storage.move` instead of
a copy-specific action. The design document lists
`storage.move` as a Cedar action but does not list
`storage.copy`. This means a user who should only be
authorized for move operations can also copy, and a Cedar
policy that denies `storage.move` would also deny copies
even if that is not the administrator's intent. If
`storage.copy` is intentionally the same as `storage.move`,
this should be documented. Otherwise, this is a bug.

**Proposed test:**

> Given a Cedar evaluator that allows `storage.copy` but
> denies `storage.move`
> When a user calls POST /object/copy
> Then the copy should succeed (200)

> Given a Cedar evaluator that denies `storage.copy` but
> allows `storage.move`
> When a user calls POST /object/copy
> Then the copy should be denied (403)

**Test location:** `test/e2e/authorization.test.mjs`
**Function:** `test_copy_uses_correct_cedar_action`

---

### Move operation is not atomic: partial failure leaves orphaned S3 object

**File:** `src/objects/move.mjs` (lines 54-64)

The move operation performs three sequential steps:
(1) S3 CopyObject, (2) S3 DeleteObject, (3) DB update.
If step 2 or step 3 fails after step 1 succeeds, the
object exists in both the old and new S3 locations but
the metadata row is not updated. There is no rollback
or compensation logic. This creates orphaned S3 objects
that consume storage but are unreachable via the API.

**Proposed test:**

> Given a bucket with object "a.jpg"
> When a move is initiated to "b.jpg" and the S3 delete
> fails (e.g., due to a transient error)
> Then the source object should still be retrievable at
> "a.jpg" (metadata unchanged)
> And the orphaned copy at the new S3 key should
> eventually be cleaned up (or flagged)

**Test location:** `test/e2e/move-copy.test.mjs`
**Function:** `test_move_rollback_on_delete_failure`

---

### `deleteObjects` does not chunk requests exceeding AWS 1000-key limit

**File:** `src/s3/operations.mjs` (lines 49-61)

The `deleteObjects` function passes all keys to a single
`DeleteObjectsCommand`. AWS S3 limits batch deletes to
1000 objects per request. If `keys.length > 1000`, the
API call will fail. This can occur when emptying large
buckets via `emptyBucket` in `src/buckets/handler.mjs`
(line 112), which calls `getKeysByBucket` (no limit)
followed by `deleteObjects` with the full key list.

**Proposed test:**

> Given a bucket containing 1500 objects
> When the bucket is emptied via POST /bucket/:id/empty
> Then all 1500 objects should be deleted from S3
> And the bucket should be empty

**Test location:** `src/s3/operations.test.mjs`
**Function:** `test_deleteObjects_chunks_over_1000_keys`

---

### `updateBucket` interpolates column names from caller input into SQL

**File:** `src/db/buckets.mjs` (lines 36-44)

The `updateBucket` function iterates `Object.entries(fields)`
and interpolates the column name directly into the SQL
string: `` setClauses.push(`${col} = $${idx}`) ``. While
the values are parameterized, the column names are not.
The caller (`src/buckets/handler.mjs` line 89-96) passes
keys directly from the parsed JSON body (`'public'`,
`'file_size_limit'`, `'allowed_mime_types'`). A malicious
request body with a key like
`"public = true, name = 'hacked' --"` would inject SQL
into the SET clause.

**Proposed test:**

> Given a bucket "test-bucket"
> When an update request is sent with body key
> `"id = 'injected' --"` set to some value
> Then the update should either reject the invalid column
> name or the bucket's id should remain unchanged

**Test location:** `src/db/buckets.test.mjs`
**Function:** `test_updateBucket_rejects_invalid_column_names`

---

### `handleInfo` does not enforce authorization for non-public authenticated access

**File:** `src/objects/info.mjs` (lines 12-41)

The `handleInfo` function never calls `authorize()`.
For authenticated (non-public) paths, any authenticated
user can retrieve metadata for any object in any bucket.
This bypasses Cedar policies that control download access.
Compare with `handleDownload` which does call `authorize`.

**Proposed test:**

> Given a Cedar evaluator that denies `storage.download`
> When an authenticated user calls
> GET /object/info/authenticated/:bucket/:path
> Then the response should be 403 Forbidden

**Test location:** `test/e2e/authorization.test.mjs`
**Function:** `test_info_endpoint_enforces_cedar_authorization`

---

### `handleHead` does not enforce authorization for non-public authenticated access

**File:** `src/objects/info.mjs` (lines 50-89)

Same issue as `handleInfo` above. The `handleHead` function
does not call `authorize()`, allowing any authenticated
user to retrieve S3 metadata headers for any object.

**Proposed test:**

> Given a Cedar evaluator that denies `storage.download`
> When an authenticated user calls
> HEAD /object/authenticated/:bucket/:path
> Then the response should be 403 Forbidden

**Test location:** `test/e2e/authorization.test.mjs`
**Function:** `test_head_endpoint_enforces_cedar_authorization`

---

### `handleSignBatch` does not validate `paths` is an array

**File:** `src/objects/sign.mjs` (lines 78-79, 87)

The `handleSignBatch` function destructures `paths` from
the body and immediately iterates it with `for (const p
of paths)`. If `paths` is `undefined` or not iterable,
this throws a `TypeError` rather than a controlled 400
error. The `handleDelete` in `delete.mjs` does validate
this pattern.

**Proposed test:**

> Given a valid bucket with objects
> When POST /object/sign/:bucket is called with body `{}`
> (no `paths` field)
> Then the response should be 400 Bad Request
> And the message should describe the expected format

> Given a valid bucket
> When POST /object/sign/:bucket is called with
> `{ paths: "not-an-array", expiresIn: 3600 }`
> Then the response should be 400 Bad Request

**Test location:** `test/e2e/signed-urls.test.mjs`
**Function:** `test_signBatch_rejects_missing_paths`
**Function:** `test_signBatch_rejects_non_array_paths`

---

### Upload size check can be bypassed via Content-Length header

**File:** `src/objects/upload.mjs` (lines 161-175)

The file size limit check uses `Content-Length` header
first, falling back to `fileBuffer.length`. A client can
send a small `Content-Length` header with a larger body.
API Gateway may truncate or reject size mismatches, but
the code itself trusts the header over the actual buffer
size. The check should always include `fileBuffer.length`.

**Proposed test:**

> Given a bucket with file_size_limit of 100 bytes
> When a POST upload is sent with Content-Length: 50 but
> actual body of 200 bytes
> Then the response should be 413 Payload Too Large

**Test location:** `test/e2e/upload.test.mjs`
**Function:** `test_upload_size_check_uses_actual_body_length`

---

### `JSON.parse` of `user_metadata` in `handleInfo` can crash on malformed data

**File:** `src/objects/info.mjs` (line 36)

`JSON.parse(obj.user_metadata || '{}')` will throw if the
stored `user_metadata` value is a non-empty string that is
not valid JSON. This would cause a 500 error. While the
upload path serializes metadata correctly, direct database
modifications or trigger-inserted rows could store invalid
JSON.

**Proposed test:**

> Given an object with `user_metadata` set to `'not-json'`
> in the database
> When GET /object/info/authenticated/:bucket/:path is called
> Then the response should not be 500 (either return `{}`
> or the raw value)

**Test location:** `test/e2e/info-head.test.mjs`
**Function:** `test_info_handles_malformed_user_metadata`

---

### Trigger processes records serially and silently swallows errors

**File:** `src/trigger/index.mjs` (lines 57-64)

The trigger handler processes each S3 event record serially
and catches all errors with `console.error`. If a record
fails (e.g., database unreachable), the trigger returns
`{ processed: N }` with status 200. Lambda considers this
success and does not retry. The failed record's metadata
is permanently lost unless the trigger is re-invoked.

**Proposed test (speculative):**

> Given an S3 ObjectCreated event with 3 records where
> the second record causes a database error
> When the trigger processes the event
> Then records 1 and 3 should be processed successfully
> And the trigger should report partial failure (not 200)
> or the response should indicate how many failed

**Test location:** `test/e2e/trigger.test.mjs`
**Function:** `test_trigger_reports_partial_failures`

---

## Sustainability

### No column whitelist in `updateBucket`

**File:** `src/db/buckets.mjs` (lines 31-55)

Beyond the SQL injection concern noted above, the lack of
a column whitelist means any new field added to the bucket
request body automatically becomes updatable. Future
fields that should be immutable (e.g., `id`, `name`,
`created_at`) could be accidentally exposed. A whitelist
like `const ALLOWED = new Set(['public', 'file_size_limit',
'allowed_mime_types'])` makes the contract explicit.

---

### Move and copy share identical authorization, validation, and destination-check code

**Files:** `src/objects/move.mjs`, `src/objects/copy.mjs`

These two files duplicate ~30 lines of logic: bucket
lookup, user extraction, authorization, source lookup,
destination bucket lookup, destination existence check,
and key generation. When a validation rule changes (e.g.,
allowing overwrites on copy), both files must be updated.
A shared `validateMoveOrCopy(event, deps)` helper would
reduce this coupling.

---

### JWT secret fallback to hardcoded test value

**File:** `src/objects/sign.mjs` (line 13)

`const JWT_SECRET = process.env.JWT_SECRET ||
'test-jwt-secret'` falls back to a hardcoded value if the
environment variable is missing. In production, if
`JWT_SECRET` is not set, all signed URLs use a known
secret. This should fail loudly at startup rather than
silently using a default.

**Proposed test:**

> Given JWT_SECRET environment variable is not set
> When the storage API starts
> Then it should throw an error or log a warning
> indicating JWT_SECRET is not configured

**Test location:** `src/objects/sign.mjs` (unit test
alongside or in `test/e2e/signed-urls.test.mjs`)
**Function:** `test_jwt_secret_required_in_production`

---

### `emptyBucket` fetches all keys without pagination

**File:** `src/db/metadata.mjs` (lines 115-121)

`getKeysByBucket` runs `SELECT key FROM _storage_objects
WHERE bucket_id = $1` with no LIMIT. For buckets with
millions of objects, this loads all keys into memory. The
empty-bucket flow should paginate and delete in batches.

---

## Idiomatic Usage

### Use `crypto.timingSafeEqual` instead of manual XOR loop

**File:** `src/shared/jwt.mjs` (lines 63-69)

Node.js provides `crypto.timingSafeEqual(a, b)` for
constant-time buffer comparison. The manual XOR loop is
correct but reinvents a standard library function. Using
`timingSafeEqual` is more idiomatic and avoids subtle
timing bugs in future modifications. Note that
`timingSafeEqual` throws if buffers differ in length, so
the length check on line 63 should remain.

```javascript
// Before
let diff = 0;
for (let i = 0; i < expected.length; i++) {
  diff |= expected[i] ^ actual[i];
}
if (diff !== 0) return null;

// After
import { timingSafeEqual } from 'node:crypto';
if (!timingSafeEqual(expected, actual)) return null;
```

---

### CopySource should be URI-encoded per AWS SDK v3 docs

**File:** `src/s3/operations.mjs` (line 75)

The `CopySource` is constructed as
`` `${bucketName}/${sourceKey}` ``. Per AWS S3 API docs,
the `CopySource` must be URL-encoded when the key contains
special characters (spaces, unicode, `+`, etc.). The
AWS SDK v3 `CopyObjectCommand` does not auto-encode this
value. Keys generated by `generateKey` use UUIDs and are
safe, but if keys are ever constructed from user input or
contain encoded characters, this would fail.

---

### Header lookup pattern should use a helper

**Files:** `src/objects/upload.mjs` (lines 70-72, 107-109,
147-149, 163-166, 203-205, 208-209),
`src/objects/sign.mjs` (lines 154-156)

The pattern of looking up both lowercase and title-case
header names appears many times:
```javascript
event.headers?.['content-type']
  || event.headers?.['Content-Type']
  || ''
```

API Gateway normalizes headers to lowercase, so the
title-case fallback is defensive. An idiomatic approach
is a single `getHeader(event, name)` helper that does
a case-insensitive lookup once. This reduces duplication
and risk of inconsistency.

---

## Test Quality

### Missing: non-integer `expiresIn` values for signed URLs

The `validateExpiresIn` function in `sign.mjs` (line 15)
checks `typeof expiresIn !== 'number'` but doesn't check
for non-integer numbers like `3.5`. `Number.isInteger()`
would be stricter. The existing tests cover `0` and
missing value but not floats or negative numbers.

**Proposed test:**

> Given a valid bucket and object
> When POST /object/sign/:bucket/:path is called with
> `{ expiresIn: 3.5 }`
> Then the response should be 400 Bad Request

> Given a valid bucket and object
> When POST /object/sign/:bucket/:path is called with
> `{ expiresIn: -10 }`
> Then the response should be 400 Bad Request

**Test location:** `test/e2e/signed-urls.test.mjs`
**Function:** `test_sign_rejects_float_expiresIn`
**Function:** `test_sign_rejects_negative_expiresIn`

---

### Missing: authorization test for copy endpoint

The e2e authorization tests cover upload, download, delete,
list, and move. Copy is absent. Given the Cedar action
bug noted above, this gap is significant.

**Proposed test:**

> Given a Cedar evaluator that denies all actions
> When an authenticated user calls POST /object/copy
> Then the response should be 403 Forbidden

**Test location:** `test/e2e/authorization.test.mjs`
**Function:** `test_copy_denied_without_cedar_permission`

---

### Missing: concurrent upload conflict test

The upload handler checks for existing objects with
`findByPath` before inserting. This is a TOCTOU race:
two concurrent uploads to the same path could both pass
the check and one would fail at the database UNIQUE
constraint. The test should verify the second upload
gets a proper 409 (not a 500 from unhandled DB error).

**Proposed test:**

> Given a bucket "avatars"
> When two POST uploads to "avatars/same.jpg" are sent
> concurrently
> Then one should succeed with 200
> And the other should return 409 Conflict (not 500)

**Test location:** `test/e2e/upload.test.mjs`
**Function:** `test_concurrent_upload_returns_409_not_500`

---

### Missing: upload with `x-metadata` header

The upload handler reads `x-metadata` header and base64
decodes it (upload.mjs line 208-212). No e2e test covers
this path.

**Proposed test:**

> Given a bucket "avatars"
> When a POST upload includes header `x-metadata` with
> base64-encoded JSON `{"custom":"value"}`
> Then the stored object's metadata should include
> `{"custom":"value"}`
> And GET /object/info should return it in the
> `metadata` field

**Test location:** `test/e2e/upload.test.mjs`
**Function:** `test_upload_with_custom_metadata_header`

---

### Missing: trigger with non-UUID S3 key format

The trigger handler parses S3 keys using `parseKey` which
assumes the format `{bucket}/{userId}/{uuid}.{ext}`. If
an object is uploaded directly to S3 (outside the API),
`parseKey` would produce garbage for `bucket`, `userId`,
and `uuid`. The trigger should handle this gracefully.

**Proposed test:**

> Given an S3 ObjectCreated event with key "arbitrary-key"
> (not matching the expected format)
> When the trigger processes the event
> Then the trigger should not crash
> And the record should be logged/skipped gracefully

**Test location:** `test/e2e/trigger.test.mjs`
**Function:** `test_trigger_handles_non_uuid_key_format`

---

### Missing: `emptyBucket` deletes S3 objects

The e2e test for bucket empty (`buckets.test.mjs` line
198) inserts a test row directly into the database but
does not put a corresponding object into S3. This means
the test only validates database deletion, not S3 object
deletion. Since `emptyBucket` in `handler.mjs` calls
`deleteObjects` on S3, the test should verify the S3 mock
store is also emptied.

**Proposed test:**

> Given a bucket with objects uploaded via the API
> (present in both DB and S3)
> When POST /bucket/:id/empty is called
> Then the S3 mock store should no longer contain
> those object keys

**Test location:** `test/e2e/buckets.test.mjs`
**Function:** `test_empty_bucket_deletes_s3_objects`

---

### Missing: `cache-control` header propagation on upload

The upload handler reads `cache-control` from request
headers (upload.mjs line 203). No test verifies this
value is stored and returned in list/info responses.

**Proposed test:**

> Given a bucket "avatars"
> When a file is uploaded with header
> `cache-control: max-age=3600`
> Then GET /object/info should include `cacheControl`
> in the metadata
> And POST /object/list should return `cacheControl:
> "max-age=3600"` in the metadata

**Test location:** `test/e2e/upload.test.mjs`
**Function:** `test_upload_stores_cache_control_header`

---

### Bucket CRUD tests share state without isolation

**File:** `test/e2e/buckets.test.mjs`

All bucket tests in this file share one handler instance
and create buckets with fixed names. Tests that run
concurrently or in different orders may collide on bucket
names like "avatars" (also used in upload, download, etc.).
The `before` hook does not clean up prior state. If the
test database persists between runs, duplicate key errors
will cause false test failures.

**Proposed test (harness improvement):**

> Given a fresh test database
> When the bucket CRUD test suite runs
> Then each test should use unique bucket names or the
> suite should truncate tables in a `before` hook

**Test location:** `test/e2e/buckets.test.mjs`
**Function:** N/A (harness change)

---

## Test Harness Gaps

### No S3 error injection capability

**Needed by:** `test_move_rollback_on_delete_failure`,
`test_trigger_reports_partial_failures`
**Description:** The mock S3 client in `test/e2e/helpers.mjs`
always succeeds. To test partial failure scenarios (S3
delete fails after copy succeeds, HeadObject returns
error), the mock needs a way to inject errors per
operation. Add an `errors` map to the mock client:
```javascript
client.injectError = (operation, error) => { ... };
```
When `send()` is called, check the injected error map
before executing the normal mock logic.

---

### No database error injection capability

**Needed by:** `test_concurrent_upload_returns_409_not_500`,
`test_trigger_reports_partial_failures`
**Description:** The test harness uses a real `pg.Pool`
(from `createPool()`). To test database error scenarios
(unique constraint violations from concurrent writes,
connection timeouts), the harness needs either: (a) a
mock pool that can be configured to throw on specific
queries, or (b) an actual database with test data that
triggers constraint violations. Currently neither exists.

---

### No per-test database cleanup

**Needed by:** All e2e tests
**Description:** Tests create buckets and objects with
fixed names ("avatars", "public-imgs", etc.) but never
clean up after themselves. If tests share a database
(e.g., a local PostgreSQL instance), subsequent test
runs will fail on duplicate key errors. Add a `beforeEach`
or `before` hook that truncates `_storage_buckets` and
`_storage_objects` tables, or generate unique bucket names
per test run using a timestamp or random suffix.

---

### No helper for asserting S3 mock store contents

**Needed by:** `test_empty_bucket_deletes_s3_objects`,
`test_move_cleans_up_source_key`
**Description:** The mock S3 client exposes `client._store`
(a `Map`), but no helper function exists to assert on its
contents. Add a helper like:
```javascript
export function assertS3Contains(s3Client, key) { ... }
export function assertS3Empty(s3Client) { ... }
```

---

## Documentation

### `.kiro/steering/` files should document the Cedar action set

The diff introduces Cedar actions (`storage.upload`,
`storage.download`, `storage.delete`, `storage.list`,
`storage.move`) but there is no steering file that
documents the complete set of Cedar actions and resources.
Future implementers may introduce inconsistent action
names (as seen with the copy handler using `storage.move`).

### `CLAUDE.md` should document the test infrastructure

The `CLAUDE.md` references `npm test` but does not
describe the e2e test harness, mock S3 client, or how
to run e2e tests (`npm run test:e2e`). Adding a Testing
section would help future contributors understand the
test setup.

### Design document open questions remain unresolved

The design document lists 6 open questions (multipart
parsing strategy, Content-Type enforcement, signed URL
secrets, large file support, `last_accessed_at` tracking,
S3 event deduplication). The implementation made implicit
decisions on these (e.g., multipart parsing is done
in-Lambda, `last_accessed_at` is always null) but the
design doc was not updated. The resolved decisions should
be documented.
