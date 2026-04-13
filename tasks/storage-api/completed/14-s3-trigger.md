# Task 14: S3 Event Trigger Lambda

Agent: implementer
Design: docs/design/storage-api.md
Depends on: Task 03, Task 04

## Objective

Implement the S3 event trigger Lambda that syncs
metadata on ObjectCreated and ObjectRemoved events.

## Target Tests

From `test/e2e/trigger.test.mjs`:
- ObjectCreated inserts metadata row
- ObjectCreated upserts for existing path
- ObjectRemoved deletes metadata row
- handles URL-encoded S3 key

## Implementation

### `src/trigger/index.mjs`

Export `createTrigger({ region })` returning
`{ handler }`. This is a separate Lambda entry point
from the storage API handler.

**Handler:**

1. Parse S3 event records from
   `event.Records`.
2. For each record:
   - Extract `eventName` (e.g.,
     `s3:ObjectCreated:Put`).
   - Extract S3 key from `record.s3.object.key`.
     URL-decode with `decodeURIComponent()`.
   - Extract bucket from `record.s3.bucket.name`.
   - Parse key via `parseKey()` to get
     `{ bucket, userId, uuid, ext }`.

3. **ObjectCreated** (eventName starts with
   `ObjectCreated`):
   - Call `s3.operations.headObject()` to get
     `contentType`, `contentLength`, and `metadata`
     (including `original-name`).
   - Extract original filename from
     `metadata['original-name']` (S3 returns metadata
     keys in lowercase).
   - Upsert into `_storage_objects`:
     ```sql
     INSERT INTO _storage_objects
       (bucket_id, name, key, owner_id, content_type,
        size_bytes)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (bucket_id, name) DO UPDATE SET
       size_bytes = EXCLUDED.size_bytes,
       updated_at = NOW()
     ```
   - `bucket_id`: parsed from key
   - `name`: from `x-amz-meta-original-name`
   - `key`: the full S3 key
   - `owner_id`: parsed `userId` from key
   - `content_type`: from HeadObject
   - `size_bytes`: from HeadObject `contentLength`

4. **ObjectRemoved** (eventName starts with
   `ObjectRemoved`):
   - Delete from `_storage_objects` by S3 key:
     `DELETE FROM _storage_objects WHERE key = $1`

### Database connection

The trigger needs its own DB pool. Use the same
`createPool` from `src/db/connection.mjs`.

### Wire as separate entry point

The trigger is a separate Lambda, not part of the
storage API handler. The entry point is
`src/trigger/index.mjs`. Users configure it as:

```javascript
import { createTrigger } from 'storage-lambda/trigger';
const trigger = createTrigger({
  region: process.env.REGION_NAME,
});
export const handler = trigger.handler;
```

Add `"./trigger"` export to `package.json` `exports`:
```json
{
  "exports": {
    ".": "./src/index.mjs",
    "./trigger": "./src/trigger/index.mjs"
  }
}
```

## Test Requirements

The trigger tests in `test/e2e/trigger.test.mjs`
call the trigger handler directly with mock S3 event
records. The mock should include:
- `Records[0].eventName`
- `Records[0].s3.bucket.name`
- `Records[0].s3.object.key`
- `Records[0].s3.object.size`

The test must mock `headObject` to return controlled
metadata (contentType, original-name).

## Acceptance Criteria

- All trigger E2E tests pass.
- ObjectCreated upserts metadata correctly.
- ObjectRemoved deletes metadata by S3 key.
- URL-encoded keys are decoded.
- `package.json` exports `./trigger` path.
- Existing tests still pass.

## Notes

If the trigger fails to upsert/delete (e.g., database
unavailable), the S3 object may become orphaned. For
v1, log the error and let the Lambda retry (S3 event
notifications have built-in retry). The upsert logic
(`ON CONFLICT DO UPDATE`) ensures duplicate
ObjectCreated events are handled safely.

## Conflict Criteria

- If all target tests already pass before any code
  changes are made, investigate whether the tests
  are true positives before marking the task complete.
