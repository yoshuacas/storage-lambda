# Storage API

## Overview

A serverless storage API that provides Supabase
Storage-compatible REST endpoints backed by Amazon S3.
Deployed as an AWS Lambda function behind API Gateway,
it lets `@supabase/supabase-js` storage methods
(`upload`, `download`, `list`, `remove`,
`createSignedUrl`, etc.) work against S3 with no
client changes.

The library is ~500 lines of Node.js 20.x, published
as an npm package. Files go directly to/from S3 via
presigned URLs. Metadata lives in PostgreSQL (Aurora
DSQL or standard PG). Authorization uses Cedar
policies.

## Current CX / Concepts

This is a greenfield project. No storage endpoints
exist today. The companion project pgrest-lambda
provides PostgREST-compatible REST + GoTrue-compatible
auth. This project adds file storage to the same
stack using the same authorizer, same database, and
same Cedar policy engine.

**Existing infrastructure this project integrates
with:**

- **Lambda authorizer** — already deployed by
  pgrest-lambda. Passes `role`, `userId`, and `email`
  in `event.requestContext.authorizer`.
- **Cedar policy engine** — same `@cedar-policy/
  cedar-wasm` evaluation used by pgrest-lambda.
- **DSQL or standard PostgreSQL** — same dual-mode
  database connection (DSQL with IAM auth tokens, or
  standard PG with connection string).

## Proposed CX / CX Specification

### Client Usage

Developers use `@supabase/supabase-js` with no
modifications:

```javascript
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(apiUrl, anonKey);

// Upload
const { data, error } = await supabase.storage
  .from('avatars')
  .upload('profile.jpg', file, {
    contentType: 'image/jpeg',
    upsert: false,
  });

// Download (private bucket)
const { data } = await supabase.storage
  .from('documents')
  .download('report.pdf');

// Public URL (no server call)
const { data: { publicUrl } } = supabase.storage
  .from('avatars')
  .getPublicUrl('profile.jpg');

// List files
const { data: files } = await supabase.storage
  .from('avatars')
  .list('folder', { limit: 100, offset: 0 });

// Signed download URL
const { data: { signedUrl } } = await supabase.storage
  .from('avatars')
  .createSignedUrl('profile.jpg', 3600);

// Signed upload URL (no auth header needed on upload)
const { data: { signedUrl, token } } = await supabase
  .storage.from('avatars')
  .createSignedUploadUrl('large-video.mp4');

// Delete
await supabase.storage
  .from('avatars')
  .remove(['profile.jpg', 'banner.jpg']);
```

### Server Setup

```javascript
import { createStorage } from 'storage-lambda';

const storage = createStorage({
  bucket: process.env.BUCKET_NAME,
  region: process.env.REGION_NAME,
});

export const handler = (event) => storage.handler(event);
```

### Object Endpoints

All paths are prefixed with `/storage/v1`.

#### Upload Object

```
POST /storage/v1/object/:bucketName/*path
PUT  /storage/v1/object/:bucketName/*path
```

Supabase uses POST for creating new objects and PUT
for updating (upserting) existing ones. Our endpoint
accepts both: POST creates a new object (with
optional `x-upsert: true` header to allow overwrite),
and PUT always upserts.

**Request:**
- Body: multipart form data with `file` field, or
  binary stream with `Content-Type` header
- Headers:
  - `authorization: Bearer <jwt>` (required)
  - `content-type` (required)
  - `cache-control` (optional)
  - `x-upsert: true` (optional, POST only — allows
    overwrite; PUT always upserts)
  - `x-metadata: <base64-encoded JSON>` (optional)

**Response (200):**
```json
{
  "Id": "uuid-string",
  "Key": "avatars/profile.jpg"
}
```

The `Key` field is the user-visible path prefixed
with the bucket name (`{bucketName}/{objectPath}`),
matching Supabase's response format. This is not
the internal S3 key (which uses UUID-based paths).

**Implementation note:** The standard upload endpoint
accepts file bytes through Lambda for supabase-js wire
compatibility. API Gateway has a 10 MB payload limit,
but the Lambda synchronous invocation payload limit is
6 MB, which is the effective constraint. For files
larger than this limit, clients use
`createSignedUploadUrl()` for direct-to-S3 upload with
no size constraint. Downloads always use presigned URL
redirects — file bytes never touch Lambda on the read
path.

**Validation rules:**

1. Bucket must exist in `_storage_buckets`.
   Error (404): `{"statusCode":"404","error":"Not Found","message":"Bucket not found"}`
2. If bucket has `file_size_limit`, request
   `Content-Length` must not exceed it.
   Error (413): `{"statusCode":"413","error":"Payload Too Large","message":"File size exceeds bucket limit of <limit> bytes"}`
3. If bucket has `allowed_mime_types`, request
   `Content-Type` must match one.
   Error (415): `{"statusCode":"415","error":"Unsupported Media Type","message":"Content type <type> is not allowed. Allowed types: <types>"}`
4. If object already exists and `x-upsert` is not
   `true`, reject.
   Error (409): `{"statusCode":"409","error":"Conflict","message":"Object already exists at <path>"}`
5. Cedar policy `storage.upload` must permit the
   principal for the bucket resource.
   Error (403): `{"statusCode":"403","error":"Forbidden","message":"Access denied"}`

**Upload flow:**

1. Lambda validates JWT, extracts `userId`.
2. Lambda validates bucket exists, checks size limit,
   MIME type, and upsert rules.
3. Lambda evaluates Cedar policy `storage.upload`.
4. Lambda generates UUID-based S3 key:
   `{bucketName}/{userId}/{uuid}.{ext}`.
5. Lambda PutObject to S3 with the file bytes,
   ContentMD5 checksum, Content-Type, and
   `x-amz-meta-original-name` user metadata.
6. Lambda inserts/upserts metadata row in
   `_storage_objects`.
7. Lambda returns `{Id, Key}`.

#### Download Object (Authenticated)

```
GET /storage/v1/object/:bucketName/*path
GET /storage/v1/object/authenticated/:bucketName/*path
```

Both paths behave identically — they require a
valid JWT and evaluate Cedar policy. The supabase-js
`download()` method hits the first path (without
`/authenticated/`). The `/authenticated/` path exists
for explicit clarity and is used by supabase-js when
requesting image transformations (which we do not
implement, but we accept the path for compatibility).

**Request:**
- Headers: `authorization: Bearer <jwt>` (required)
- Query params: `download` (optional, forces
  `Content-Disposition: attachment`; value is
  optional custom filename)

**Response (302):** Redirect to presigned GET URL.

The presigned URL embeds a dynamic TTL calculated
from the file size. The supabase-js client follows
the redirect transparently. When the `download`
query parameter is present, the presigned URL
includes `response-content-disposition=attachment`
(with optional filename) so S3 serves the file as
a download rather than inline.

**Validation rules:**

1. Bucket must exist.
   Error (404): `{"statusCode":"404","error":"Not Found","message":"Bucket not found"}`
2. Object must exist in `_storage_objects` for the
   given bucket and path.
   Error (404): `{"statusCode":"404","error":"Not Found","message":"Object not found"}`
3. Cedar policy `storage.download` must permit the
   principal for the object resource.
   Error (403): `{"statusCode":"403","error":"Forbidden","message":"Access denied"}`

#### Download Object (Public)

```
GET /storage/v1/object/public/:bucketName/*path
```

**Request:**
- No authentication required.
- Query params: `download` (optional, same as above)

**Response (302):** Redirect to presigned GET URL.

**Validation rules:**

1. Bucket must exist and `public` must be `true`.
   Error (404): `{"statusCode":"404","error":"Not Found","message":"Bucket not found"}`
2. Object must exist in `_storage_objects`.
   Error (404): `{"statusCode":"404","error":"Not Found","message":"Object not found"}`

No Cedar policy check for public buckets.

#### Delete Objects

```
DELETE /storage/v1/object/:bucketName
```

**Request:**
- Headers: `authorization: Bearer <jwt>` (required)
- Body:
```json
{
  "prefixes": ["path/to/file1.jpg", "path/to/file2.jpg"]
}
```

**Response (200):** Array of deleted object metadata:
```json
[
  {
    "name": "path/to/file1.jpg",
    "bucket_id": "avatars",
    "id": "uuid"
  }
]
```

**Validation rules:**

1. Bucket must exist.
   Error (404): same as above.
2. `prefixes` must be a non-empty array of strings.
   Error (400): `{"statusCode":"400","error":"Bad Request","message":"prefixes must be a non-empty array"}`
3. Cedar policy `storage.delete` must permit the
   principal for each object resource.
   Error (403): `{"statusCode":"403","error":"Forbidden","message":"Access denied"}`

**Delete flow (synchronous):**

1. Lambda validates JWT, bucket, Cedar policy.
2. Lambda looks up S3 keys from `_storage_objects`
   for each prefix.
3. Lambda calls S3 `DeleteObjects` (batch).
4. Lambda deletes rows from `_storage_objects`.
5. Returns deleted object metadata.

S3 `ObjectRemoved` events fire as a safety net but
metadata is already removed.

#### List Objects

```
POST /storage/v1/object/list/:bucketName
```

**Request:**
- Headers: `authorization: Bearer <jwt>` (required)
- Body:
```json
{
  "prefix": "folder/",
  "limit": 100,
  "offset": 0,
  "sortBy": {
    "column": "name",
    "order": "asc"
  },
  "search": "profile"
}
```

**Response (200):** Array of objects:
```json
[
  {
    "name": "profile.jpg",
    "id": "uuid",
    "updated_at": "2024-01-01T00:00:00Z",
    "created_at": "2024-01-01T00:00:00Z",
    "last_accessed_at": null,
    "metadata": {
      "eTag": "\"abc123\"",
      "size": 12345,
      "mimetype": "image/jpeg",
      "cacheControl": "max-age=3600",
      "lastModified": "2024-01-01T00:00:00Z",
      "contentLength": 12345,
      "httpStatusCode": 200
    }
  }
]
```

The `metadata` object contains S3 object metadata
populated during upload. The `eTag`, `cacheControl`,
`lastModified`, `contentLength`, and `httpStatusCode`
fields match Supabase's format (which exposes S3
HeadObject response fields). We store `size_bytes`,
`content_type`, and `cache_control` in the database
and construct the metadata object from these columns
at query time, adding the `eTag` from S3 if
available.

Folder entries (virtual prefixes) return `null` for
`id`, `updated_at`, `created_at`, `last_accessed_at`,
and `metadata` fields.

**Validation rules:**

1. Bucket must exist.
2. `limit` must be >= 1 if provided (default: 100).
3. `offset` must be >= 0 if provided (default: 0).
4. `sortBy.column` must be one of: `name`,
   `updated_at`, `created_at`, `last_accessed_at`.
5. `sortBy.order` must be `asc` or `desc`.
6. Cedar policy `storage.list` must permit the
   principal for the bucket resource.
   Error (403): same as above.

#### Create Signed Download URL

```
POST /storage/v1/object/sign/:bucketName/*path
```

**Request:**
- Headers: `authorization: Bearer <jwt>` (required)
- Body:
```json
{
  "expiresIn": 3600
}
```

**Response (200):**
```json
{
  "signedURL": "/storage/v1/object/sign/avatars/profile.jpg?token=<jwt>"
}
```

**Validation rules:**

1. Bucket and object must exist.
2. `expiresIn` must be >= 1 (seconds).
   Error (400): `{"statusCode":"400","error":"Bad Request","message":"expiresIn must be a positive integer"}`
3. Cedar policy `storage.download` must permit
   the principal.

The returned URL is relative. The client prepends
the storage base URL.

#### Create Multiple Signed URLs

```
POST /storage/v1/object/sign/:bucketName
```

**Request:**
- Headers: `authorization: Bearer <jwt>` (required)
- Body:
```json
{
  "paths": ["file1.jpg", "folder/file2.jpg"],
  "expiresIn": 3600
}
```

**Response (200):** Array of signed URL objects:
```json
[
  {
    "path": "file1.jpg",
    "signedURL": "/storage/v1/object/sign/avatars/file1.jpg?token=<jwt>",
    "error": null
  },
  {
    "path": "folder/file2.jpg",
    "signedURL": "/storage/v1/object/sign/avatars/folder/file2.jpg?token=<jwt>",
    "error": null
  }
]
```

If an object doesn't exist, its entry has
`"signedURL": null` and `"error": "Object not found"`.

#### Create Signed Upload URL

```
POST /storage/v1/object/upload/sign/:bucketName/*path
```

**Request:**
- Headers:
  - `authorization: Bearer <jwt>` (required)
  - `x-upsert: true` (optional)

**Response (200):**
```json
{
  "url": "/storage/v1/object/upload/sign/avatars/large.mp4?token=<jwt>",
  "token": "<jwt>"
}
```

The returned token is a short-lived JWT (2 hours)
that authorizes a single upload to the specified
path. The upload goes through our endpoint (not
directly to S3) so we can validate and record
metadata.

**Validation rules:**

1. Bucket must exist.
2. Cedar policy `storage.upload` must permit
   the principal.

#### Upload via Signed URL

```
PUT /storage/v1/object/upload/sign/:bucketName/*path?token=<jwt>
```

**Request:**
- Query: `token` (required, JWT from
  `createSignedUploadUrl`)
- Body: multipart form data with file
- No `Authorization` header required.

**Response (200):**
```json
{
  "Key": "avatars/large.mp4"
}
```

**Validation rules:**

1. Token must be valid and not expired.
   Error (401): `{"statusCode":"401","error":"Unauthorized","message":"Invalid or expired token"}`
2. Token path must match request path.
   Error (403): `{"statusCode":"403","error":"Forbidden","message":"Token path mismatch"}`
3. Bucket size/MIME validation applies.

#### Move Object

```
POST /storage/v1/object/move
```

**Request:**
- Headers: `authorization: Bearer <jwt>` (required)
- Body:
```json
{
  "bucketId": "avatars",
  "sourceKey": "old/path.jpg",
  "destinationKey": "new/path.jpg",
  "destinationBucket": "avatars"
}
```

`destinationBucket` is optional; defaults to
`bucketId`.

**Response (200):**
```json
{
  "message": "Successfully moved",
  "Id": "uuid",
  "Key": "avatars/new/path.jpg"
}
```

**Validation rules:**

1. Source bucket and object must exist.
   Error (404): `{"statusCode":"404","error":"Not Found","message":"Object not found"}`
2. Destination must not already exist (unless
   upsert).
   Error (409): `{"statusCode":"409","error":"Conflict","message":"Object already exists at destination"}`
3. Cedar policy `storage.move` must permit the
   principal for the source object.

**Move flow:**

1. S3 `CopyObject` from source key to new UUID key.
2. S3 `DeleteObject` on source key.
3. Update `_storage_objects` row: set `name` to
   `destinationKey`, generate new `key`.

#### Copy Object

```
POST /storage/v1/object/copy
```

**Request:**
- Headers: `authorization: Bearer <jwt>` (required)
- Body:
```json
{
  "bucketId": "avatars",
  "sourceKey": "original.jpg",
  "destinationKey": "copy.jpg",
  "destinationBucket": "avatars"
}
```

**Response (200):**
```json
{
  "Id": "uuid",
  "Key": "avatars/copy.jpg"
}
```

**Validation rules:** Same as move. Cedar action is
`storage.move` — copy and move share the same
permission because both require write access to the
destination path. A separate `storage.copy` action
would add policy complexity with no practical
security benefit, since anyone who can copy can
effectively create new objects.

#### Object Info

```
GET /storage/v1/object/info/authenticated/:bucketName/*path
GET /storage/v1/object/info/public/:bucketName/*path
```

The `/authenticated/` path requires a valid JWT and
Cedar policy check. The `/public/` path requires no
auth but the bucket must be public.

**Request:**
- Headers: `authorization: Bearer <jwt>` (required
  for authenticated path only)

**Response (200):**
```json
{
  "id": "uuid",
  "name": "profile.jpg",
  "version": "1",
  "size": 12345,
  "content_type": "image/jpeg",
  "user_metadata": {},
  "metadata": {
    "eTag": "\"abc123\"",
    "size": 12345,
    "mimetype": "image/jpeg",
    "cacheControl": "max-age=3600"
  },
  "created_at": "2024-01-01T00:00:00Z",
  "updated_at": "2024-01-01T00:00:00Z"
}
```

The `version` field is always `"1"` since we do
not use S3 versioning. The `user_metadata` field
is the custom metadata passed via `x-metadata` on
upload. The `metadata` object contains S3-derived
system metadata (same fields as list response).

#### Object Metadata via HEAD

```
HEAD /storage/v1/object/:bucketName/*path
HEAD /storage/v1/object/authenticated/:bucketName/*path
HEAD /storage/v1/object/public/:bucketName/*path
```

The base path (`/object/:bucket/*`) is included
because supabase-js sends HEAD requests to it. It
requires authentication, same as the `/authenticated/`
variant. The `/public/` variant requires no auth but
the bucket must be public.

Returns metadata as HTTP headers:
- `Content-Type`
- `Content-Length`
- `ETag`
- `Last-Modified`
- `Cache-Control`

### Bucket Endpoints

All paths prefixed with `/storage/v1`.

#### List Buckets

```
GET /storage/v1/bucket
```

**Response (200):** Array of bucket objects:
```json
[
  {
    "id": "avatars",
    "name": "avatars",
    "public": false,
    "file_size_limit": 5242880,
    "allowed_mime_types": ["image/jpeg", "image/png"],
    "created_at": "2024-01-01T00:00:00Z",
    "updated_at": "2024-01-01T00:00:00Z"
  }
]
```

#### Create Bucket

```
POST /storage/v1/bucket
```

**Request:**
```json
{
  "name": "documents",
  "id": "documents",
  "public": false,
  "file_size_limit": 10485760,
  "allowed_mime_types": ["application/pdf"]
}
```

Only `name` is required. `id` defaults to `name`.
`public` defaults to `false`.

**Response (200):**
```json
{
  "name": "documents"
}
```

**Validation rules:**

1. `name` must be a non-empty string matching
   `^[a-z0-9][a-z0-9._-]{1,62}$`.
   Error (400): `{"statusCode":"400","error":"Bad Request","message":"Bucket name must be 2-63 characters, start with a letter or number, and contain only lowercase letters, numbers, hyphens, periods, and underscores"}`
2. Bucket with same `id` must not already exist.
   Error (409): `{"statusCode":"409","error":"Conflict","message":"Bucket already exists"}`
3. `file_size_limit` must be a positive integer
   if provided.
4. `allowed_mime_types` must be an array of strings
   if provided.

#### Get Bucket

```
GET /storage/v1/bucket/:bucketId
```

**Response (200):** Single bucket object.

Error (404): `{"statusCode":"404","error":"Not Found","message":"Bucket not found"}`

#### Update Bucket

```
PUT /storage/v1/bucket/:bucketId
```

**Request:**
```json
{
  "public": true,
  "file_size_limit": null,
  "allowed_mime_types": null
}
```

Pass `null` to remove a limit.

**Response (200):**
```json
{
  "message": "Successfully updated"
}
```

#### Delete Bucket

```
DELETE /storage/v1/bucket/:bucketId
```

Bucket must be empty (no objects in
`_storage_objects` for this bucket).

**Response (200):**
```json
{
  "message": "Successfully deleted"
}
```

Error (409): `{"statusCode":"409","error":"Conflict","message":"Bucket is not empty"}`

#### Empty Bucket

```
POST /storage/v1/bucket/:bucketId/empty
```

Deletes all objects in the bucket from both S3 and
`_storage_objects`.

**Response (200):**
```json
{
  "message": "Successfully emptied"
}
```

### Error Response Format

All errors follow this shape:

```json
{
  "statusCode": "404",
  "error": "Not Found",
  "message": "Human-readable description"
}
```

The `statusCode` field is a string (matching
Supabase's format), and the HTTP status code matches.
Supabase's newer storage server also returns a `code`
field (error code enum) in addition to `error`
(human-readable name). For v1, we include `error`
only. The supabase-js client does not read the `code`
field from storage error responses, so omitting it
does not break compatibility.

### Intentionally Not Implemented

| Feature | Reason |
|---------|--------|
| Image transformations | Requires imgproxy or Lambda@Edge. Out of scope for v1. |
| Resumable uploads (TUS) | S3 handles up to 5 GB via presigned URLs. TUS adds stateful server complexity. |
| S3-compatible API | No developer needs raw S3 when supabase-js abstracts it. |
| Render endpoints | Image transformation/optimization out of scope. |
| List V2 (cursor-based) | Offset-based pagination is sufficient and matches supabase-js client. |

## Technical Design

### Architecture

```
Client (@supabase/supabase-js)
    │
    ▼
API Gateway (REST)
    │
    ├── Lambda Authorizer (JWT → role, userId, email)
    │
    ├── /storage/v1/*  ──→  StorageHandler Lambda
    │                           │
    │                           ├── S3: PutObject for uploads,
    │                           │       presigned GET URLs for
    │                           │       downloads
    │                           ├── PostgreSQL: metadata in
    │                           │   _storage_objects and
    │                           │   _storage_buckets
    │                           └── Cedar: policy evaluation
    │
    └── S3 Bucket (private, no public access)
            │
            └── s3:ObjectCreated → StorageTrigger Lambda
                    └── Confirms metadata in PostgreSQL
```

### Upload Strategy

Two upload paths, both supabase-js compatible:

**Standard upload** (`supabase.storage.from(b).upload(path, file)`):
Lambda receives file bytes via API Gateway, puts
them to S3 using the AWS SDK `PutObject` command
with `ContentMD5` checksum and S3 user metadata
(`x-amz-meta-original-name` for reconciliation by
the trigger Lambda). Writes metadata to
`_storage_objects` synchronously. Returns `{Id, Key}`.
The effective upload size limit is 6 MB (Lambda
synchronous invocation payload limit).

**Signed upload** (`createSignedUploadUrl` +
`uploadToSignedUrl`):
Lambda generates a short-lived JWT token
authorizing upload to a specific path. The client
sends the file to our endpoint with the token as a
query parameter. Lambda receives the bytes and puts
them to S3, same as standard upload. This path
exists for compatibility with the supabase-js
signed upload flow.

For both paths, the S3 `ObjectCreated` event fires
after successful upload. The StorageTrigger Lambda
uses this as a confirmation/reconciliation
mechanism — if metadata was already written by the
handler, the trigger upserts (no-op update). If
the handler failed after S3 put but before DB write,
the trigger catches the orphan.

**Race condition note:** The trigger could fire and
insert the metadata row before the handler writes
it (S3 events can be fast). Both the handler and
trigger must use `ON CONFLICT (bucket_id, name) DO
UPDATE` for their inserts. This makes the race
harmless — whichever runs second performs a no-op
update.

### Download Strategy

All downloads redirect to presigned GET URLs.
File bytes never pass through Lambda on the read
path.

1. Lambda looks up the S3 key from
   `_storage_objects`.
2. Lambda generates a presigned GET URL with
   dynamic TTL.
3. Lambda returns 302 redirect.
4. Client follows redirect, downloads from S3.

Dynamic TTL formula:
```javascript
const expiresIn = Math.max(
  60,
  Math.min(3600, Math.ceil(sizeBytes / 500_000) * 30)
);
```

Minimum 60 seconds, maximum 3600 seconds. Scales
with file size at ~30 seconds per 500 KB.

### Delete Strategy

Deletes are synchronous — Lambda handles both S3
and metadata in the same request.

1. Look up S3 keys from `_storage_objects`.
2. S3 `DeleteObjects` (batch, up to 1000 keys).
3. `DELETE FROM _storage_objects` matching rows.
4. Return deleted object metadata.

The `s3:ObjectRemoved` event fires as a safety net
but metadata is already gone. If step 3 fails after
step 2 succeeds, the S3 objects are deleted but
metadata rows remain orphaned. The `ObjectRemoved`
trigger handles this — it deletes metadata by S3
key, cleaning up the orphans.

### S3 Event Trigger

A separate Lambda (~30 lines) triggered by S3 event
notifications. Handles metadata
confirmation/reconciliation:

**ObjectCreated:**
```sql
INSERT INTO _storage_objects
  (bucket_id, name, key, owner_id, content_type,
   size_bytes)
VALUES ($1, $2, $3, $4, $5, $6)
ON CONFLICT (bucket_id, name) DO UPDATE SET
  size_bytes = EXCLUDED.size_bytes,
  updated_at = NOW()
```

**ObjectRemoved:**
```sql
DELETE FROM _storage_objects WHERE key = $1
```

The trigger parses the S3 key to extract bucket
name and owner ID. The S3 event record provides
`size` but does NOT include `contentType` — the
trigger calls `HeadObject` to retrieve both
`Content-Type` and custom user metadata. The key
format `{bucket}/{userId}/{uuid}.{ext}` does not
contain the original filename — the handler stores
the original name as S3 user metadata
(`x-amz-meta-original-name`) during PutObject. The
trigger reads all of this via `HeadObject` when
creating a metadata row from scratch
(reconciliation case where the handler wrote to S3
but crashed before writing to the database). The
S3 event `key` field is URL-encoded and must be
decoded with `decodeURIComponent()`.

### Database Schema

Two tables, DSQL-compatible (TEXT PKs, no foreign
keys, no triggers, no JSONB or array column types —
DSQL supports these only at query runtime):

```sql
CREATE TABLE IF NOT EXISTS _storage_buckets (
  id TEXT PRIMARY KEY,
  name TEXT UNIQUE NOT NULL,
  public BOOLEAN DEFAULT FALSE,
  file_size_limit BIGINT,
  allowed_mime_types TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS _storage_objects (
  id TEXT PRIMARY KEY
    DEFAULT gen_random_uuid()::text,
  bucket_id TEXT NOT NULL,
  name TEXT NOT NULL,
  key TEXT NOT NULL,
  owner_id TEXT,
  content_type TEXT,
  size_bytes BIGINT,
  cache_control TEXT,
  user_metadata TEXT DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(bucket_id, name)
);

CREATE INDEX ASYNC IF NOT EXISTS
  idx_storage_objects_bucket
  ON _storage_objects(bucket_id);
CREATE INDEX ASYNC IF NOT EXISTS
  idx_storage_objects_owner
  ON _storage_objects(owner_id);
CREATE INDEX ASYNC IF NOT EXISTS
  idx_storage_objects_key
  ON _storage_objects(key);
```

**Column notes:**

- `_storage_buckets.allowed_mime_types`: Stored as
  `TEXT` (JSON array string, e.g.,
  `'["image/jpeg","image/png"]'`) for DSQL
  compatibility — DSQL does not support `TEXT[]` as
  a stored column type. Parse with
  `JSON.parse(allowed_mime_types)` in application
  code, or use `allowed_mime_types::jsonb` in SQL.
  The API accepts and returns a JSON array of strings.
- `_storage_objects.name`: The user-visible path
  (e.g., `folder/profile.jpg`). Used for list,
  lookup, and display.
- `_storage_objects.key`: The actual S3 object key
  (e.g., `avatars/user-uuid/obj-uuid.jpg`). Never
  exposed to clients.
- `_storage_objects.cache_control`: The
  `Cache-Control` header value from the upload
  request. Used to populate the `cacheControl` field
  in list response metadata.
- `_storage_objects.user_metadata`: Custom user
  metadata passed via `x-metadata` header (base64
  JSON). Stored as `TEXT` (not `JSONB`) for DSQL
  compatibility — DSQL supports JSON/JSONB only at
  query runtime, not as a stored column type. Use
  `user_metadata::jsonb` to cast when querying. On
  standard PostgreSQL this works identically.
- `UNIQUE(bucket_id, name)`: Prevents duplicate
  paths within a bucket. Upsert uses this
  constraint.
- `CREATE INDEX ASYNC`: DSQL-specific syntax for
  non-blocking index creation.

### S3 Key Format

```
{bucketName}/{userId}/{uuid}.{ext}
```

- `bucketName`: from the request path.
- `userId`: from the JWT (authorizer context).
  Empty string for anonymous uploads to public
  buckets.
- `uuid`: generated via `crypto.randomUUID()`.
- `ext`: extracted from the original filename.
  Defaults to `bin` if no extension.

User-supplied filenames are never used as S3 keys.
This prevents path traversal attacks entirely.

### Security

**Content-MD5 checksums:** Lambda computes MD5 of
the file bytes and passes it as `ContentMD5` to
the S3 SDK `PutObjectCommand`. S3 validates the
checksum and rejects mismatches. This ensures
integrity even if the request is intercepted.

**Dynamic URL expiration:** Presigned GET URLs use
a TTL calculated from file size (see formula above)
rather than a fixed long window. S3 validates at
HTTP request start — in-progress downloads continue
past expiration.

**UUID object keys:** S3 keys are always
`{bucket}/{userId}/{uuid}.{ext}`. The original
filename is stored in metadata only.

**Scoped IAM:** The StorageHandler Lambda has its
own IAM role scoped to the specific S3 bucket:

```yaml
- Effect: Allow
  Action:
    - s3:PutObject
    - s3:GetObject
    - s3:DeleteObject
    - s3:ListBucket
  Resource:
    - arn:aws:s3:::${BucketName}
    - arn:aws:s3:::${BucketName}/*
```

The StorageTrigger Lambda needs a separate IAM role
with `s3:GetObject` (for `HeadObject` calls during
reconciliation) scoped to the same bucket. It does
not need `s3:PutObject` or `s3:DeleteObject`.

**S3 bucket policy:** Denies all access except from
the Lambda execution role:

```json
{
  "Effect": "Deny",
  "Principal": "*",
  "Action": "s3:*",
  "Resource": ["arn:aws:s3:::BUCKET/*"],
  "Condition": {
    "StringNotEquals": {
      "aws:PrincipalArn": "LAMBDA_ROLE_ARN"
    }
  }
}
```

### Authorization (Cedar)

Storage operations map to Cedar actions:

| Operation | Cedar Action | Resource Type |
|-----------|-------------|---------------|
| Upload | `storage.upload` | `StorageBucket` |
| Download (private) | `storage.download` | `StorageObject` |
| Download (public) | No check | (bucket.public) |
| Delete | `storage.delete` | `StorageObject` |
| List | `storage.list` | `StorageBucket` |
| Move/Copy | `storage.move` | `StorageObject` |

Cedar entity types use the `PgrestLambda::` namespace
to share the policy store with pgrest-lambda.

Service role (`service_role`) bypasses all Cedar
checks. Public bucket downloads bypass Cedar checks
(checked in code via `bucket.public === true`).

### Database Connection

Same dual-mode as pgrest-lambda:

- **DSQL mode:** `DSQL_ENDPOINT` + `REGION_NAME` env
  vars. Generates IAM auth tokens for connection.
- **Standard mode:** `DATABASE_URL` or `PG_*` env
  vars. Direct connection string.

The `REGION_NAME` env var is used instead of
`AWS_REGION` because `AWS_REGION` is reserved by the
Lambda runtime.

### Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `BUCKET_NAME` | Yes | S3 bucket name |
| `REGION_NAME` | Yes | AWS region |
| `JWT_SECRET` | Yes | Secret for signing/verifying signed URL tokens |
| `DSQL_ENDPOINT` | DSQL mode | Aurora DSQL endpoint |
| `DATABASE_URL` | Standard mode | PostgreSQL connection string |
| `PG_HOST`, `PG_PORT`, `PG_USER`, `PG_PASSWORD`, `PG_DATABASE` | Standard mode (alt) | Individual PG connection params |

## Code Architecture / File Changes

### Directory Structure

```
src/
├── index.mjs              # createStorage() factory
├── router.mjs             # /storage/v1/* route matching
├── objects/
│   ├── upload.mjs         # POST/PUT /object/:bucket/*
│   ├── download.mjs       # GET /object[/authenticated|/public]/:bucket/*
│   ├── delete.mjs         # DELETE /object/:bucket
│   ├── list.mjs           # POST /object/list/:bucket
│   ├── move.mjs           # POST /object/move
│   ├── copy.mjs           # POST /object/copy
│   ├── info.mjs           # GET /object/info/:bucket/*
│   │                        HEAD /object/:bucket/*
│   └── sign.mjs           # POST /object/sign/:bucket/*
│                            POST /object/upload/sign/:bucket/*
│                            PUT  /object/upload/sign/:bucket/*?token
├── buckets/
│   └── handler.mjs        # Bucket CRUD
├── trigger/
│   └── index.mjs          # S3 event → metadata sync
├── s3/
│   ├── presign.mjs        # Presigned URL generation
│   └── operations.mjs     # PutObject, DeleteObjects,
│                            CopyObject, HeadObject
├── db/
│   ├── metadata.mjs       # _storage_objects CRUD
│   └── buckets.mjs        # _storage_buckets CRUD
└── shared/
    ├── auth.mjs           # Extract user from authorizer
    ├── keys.mjs           # UUID key generation, parsing
    └── errors.mjs         # StorageError class, codes
```

### File Details

**`src/index.mjs`** — Entry point. Exports
`createStorage({ bucket, region })` which returns
`{ handler }`. Initializes S3 client, DB pool, and
router.

**`src/router.mjs`** — Maps API Gateway events to
handler functions. Parses path parameters (bucket
name, object path). Handles CORS preflight. Returns
`{ statusCode, headers, body }` responses.

**`src/objects/upload.mjs`** — Handles standard
upload and signed URL upload. Parses multipart form
data or binary body. Validates bucket constraints.
Generates UUID key. Calls S3 PutObject. Writes
metadata. Returns `{Id, Key}`.

**`src/objects/download.mjs`** — Handles all three
download paths (`/object/:bucket/*`,
`/object/authenticated/:bucket/*`, and
`/object/public/:bucket/*`). Looks up S3 key.
Generates presigned GET URL with dynamic TTL.
Returns 302 redirect.

**`src/objects/delete.mjs`** — Parses `prefixes`
array from body. Looks up S3 keys. Calls S3
DeleteObjects. Deletes metadata rows. Returns
deleted object list.

**`src/objects/list.mjs`** — Queries
`_storage_objects` with prefix matching, pagination,
sorting, and search. Returns array of file/folder
entries with Supabase-compatible field names.

**`src/objects/move.mjs`** — S3 CopyObject + S3
DeleteObject + metadata update. Returns
`{message, Id, Key}`.

**`src/objects/copy.mjs`** — S3 CopyObject +
new metadata row. Returns `{Id, Key}`.

**`src/objects/info.mjs`** — GET returns JSON
metadata from `_storage_objects`. HEAD returns
metadata as HTTP headers via S3 HeadObject.

**`src/objects/sign.mjs`** — Generates signed
download URLs (JWT-based, not S3 presigned).
Handles single and batch signing. Also handles
`createSignedUploadUrl` (generate JWT) and
`uploadToSignedUrl` (validate JWT, accept upload).

**`src/buckets/handler.mjs`** — CRUD operations
on `_storage_buckets` table. Validates bucket names,
enforces empty-before-delete.

**`src/trigger/index.mjs`** — S3 event handler.
Parses S3 key. On ObjectCreated: upsert metadata
(reads `x-amz-meta-original-name` via HeadObject
for reconciliation). On ObjectRemoved: delete
metadata.

**`src/s3/presign.mjs`** — Generates presigned GET
URLs using `@aws-sdk/s3-request-presigner`. Computes
dynamic TTL from file size.

**`src/s3/operations.mjs`** — Thin wrappers around
S3 client commands: `PutObject` (with ContentMD5 and
`x-amz-meta-original-name` user metadata),
`DeleteObjects`, `CopyObject`, `HeadObject`.

**`src/db/metadata.mjs`** — Parameterized SQL for
`_storage_objects`: insert, upsert, findByPath,
findByKey, deleteByPaths, listByPrefix.

**`src/db/buckets.mjs`** — Parameterized SQL for
`_storage_buckets`: create, get, update, delete,
list, empty.

**`src/shared/auth.mjs`** — Extracts `role`,
`userId`, `email` from
`event.requestContext.authorizer`. Evaluates Cedar
policies.

**`src/shared/keys.mjs`** — `generateKey(bucket,
userId, filename)` → UUID-based S3 key.
`parseKey(key)` → `{bucket, userId, uuid, ext}`.

**`src/shared/errors.mjs`** — `StorageError` class
with `statusCode`, `error`, `message` fields.
Factory functions: `notFound()`, `unauthorized()`,
`forbidden()`, `conflict()`, `badRequest()`,
`payloadTooLarge()`, `unsupportedMediaType()`.

### Migration

**`migrations/001_storage_tables.sql`** — Creates
`_storage_buckets` and `_storage_objects` tables
with indexes. Idempotent (`CREATE IF NOT EXISTS`).

## Testing Strategy

### Unit Tests

Each module gets a co-located test file
(`*.test.mjs`) using Node.js built-in test runner.

**`src/shared/keys.test.mjs`:**
- `generateKey` produces correct format
  `{bucket}/{userId}/{uuid}.{ext}`
- `generateKey` handles filenames with no extension
  (defaults to `.bin`)
- `generateKey` handles filenames with multiple dots
- `parseKey` round-trips with `generateKey`
- `parseKey` extracts bucket, userId, uuid, ext

**`src/shared/errors.test.mjs`:**
- Each factory returns correct statusCode, error
  name, and message
- `StorageError` serializes to expected JSON shape

**`src/objects/list.test.mjs`:**
- Builds correct SQL for prefix, limit, offset
- Handles sortBy column validation
- Returns folder entries with null metadata fields

**`src/s3/presign.test.mjs`:**
- Dynamic TTL: 60s for small files, scales up,
  caps at 3600s
- TTL boundary values: 0 bytes → 60s,
  60 MB → 3600s

**`src/objects/sign.test.mjs`:**
- Signed download URL contains correct path and
  token
- Batch signing returns array with per-path errors
- Signed upload URL token validates correctly
- Expired tokens are rejected

**`src/router.test.mjs`:**
- Routes map to correct handlers
- Unknown paths return 404
- CORS preflight returns correct headers

### Integration Tests

Integration tests run against real S3 and
PostgreSQL (local or test instances).

**`test/integration/upload.test.mjs`:**
- POST upload creates new object, verify S3 object
  exists with correct content
- PUT upload upserts object (always overwrites)
- POST upload with `x-upsert: true` header
  overwrites existing object
- Upload with MD5 checksum, verify integrity
- Upload to non-existent bucket returns 404
- Upload exceeding size limit returns 413
- Upload with wrong MIME type returns 415
- POST upload duplicate without upsert returns 409
- Response `Key` field is `{bucket}/{path}` format
  (not the internal UUID-based S3 key)

**`test/integration/download.test.mjs`:**
- Download via `/object/:bucket/*` returns 302
  redirect to valid presigned URL (this is the path
  supabase-js `download()` uses)
- Download via `/object/authenticated/:bucket/*`
  also returns 302 (alternative path)
- Follow redirect, verify file content matches
- Download from public bucket without auth succeeds
  (via `/object/public/:bucket/*`)
- Download from private bucket without auth returns
  403
- Download non-existent object returns 404
- Download with `?download` query param sets
  Content-Disposition: attachment on presigned URL
- Download with `?download=custom.pdf` sets custom
  filename in Content-Disposition

**`test/integration/delete.test.mjs`:**
- Delete file, verify removed from S3 and metadata
- Batch delete multiple files
- Delete non-existent file is a no-op (no error)

**`test/integration/list.test.mjs`:**
- List returns files matching prefix
- Pagination with limit and offset
- Sort by name, created_at
- Search filter
- Folder entries have null metadata

**`test/integration/buckets.test.mjs`:**
- Create bucket, get bucket, list buckets
- Update bucket settings
- Delete empty bucket succeeds
- Delete non-empty bucket returns 409
- Empty bucket removes all objects

**`test/integration/signed-urls.test.mjs`:**
- Create signed download URL, access it, verify
  redirect
- Batch sign returns per-path URLs with errors
  for missing objects
- Expired signed URL returns error
- Create signed upload URL, upload via token,
  verify object exists
- Signed upload with invalid token returns 401

**`test/integration/move-copy.test.mjs`:**
- Move object, verify old path gone, new path exists
- Copy object, verify both paths exist
- Move to existing destination returns 409
- Move/copy across buckets (if destinationBucket
  specified)

**`test/integration/trigger.test.mjs`:**
- S3 ObjectCreated event inserts metadata
- S3 ObjectCreated for existing path upserts
- S3 ObjectRemoved event deletes metadata
- Trigger handles missing metadata gracefully

### Compatibility Tests

**`test/compat/supabase-js.test.mjs`:**
- Use `@supabase/supabase-js` client against a
  running local instance.
- Verify `upload()`, `download()`, `list()`,
  `remove()`, `createSignedUrl()`,
  `createSignedUploadUrl()` + `uploadToSignedUrl()`
  all work with no client modifications.

## Implementation Order

### Phase 1: Core (P0 Endpoints)

1. **Project scaffold** — entry point, router,
   error handling, shared utilities.
2. **Database layer** — connection pool, migrations,
   `_storage_objects` and `_storage_buckets` CRUD.
3. **S3 layer** — S3 client, PutObject with MD5,
   presigned GET URLs, DeleteObjects.
4. **Upload endpoint** — POST/PUT `/object/:bucket/*`
   with validation, S3 put, metadata write.
5. **Download endpoints** — GET authenticated and
   public paths with presigned URL redirect.
6. **Delete endpoint** — DELETE with batch S3 +
   metadata removal.
7. **List endpoint** — POST with prefix, pagination,
   sort, search.
8. **Signed URL endpoints** — download signing,
   batch signing, upload signing.
9. **S3 trigger Lambda** — ObjectCreated and
   ObjectRemoved metadata sync.

### Phase 2: File Management (P1 Endpoints)

10. **Move and Copy** — S3 CopyObject + metadata
    operations.
11. **Object Info** — GET JSON metadata and HEAD
    with headers.
12. **Bucket CRUD** — create, get, update, delete,
    empty, list.

### Phase 3: Hardening

13. **Bucket constraints** — file size limits, MIME
    type restrictions enforced on upload.
14. **Cedar authorization** — policy evaluation for
    all protected endpoints.
15. **S3 bucket policy** — deny-all-except-role.
16. **Integration tests** — full test suite against
    real S3 + PostgreSQL.
17. **Compatibility tests** — supabase-js client
    end-to-end.

## Open Questions

1. **Multipart form parsing library.** API Gateway
   delivers the body as a base64-encoded string.
   Options: `busboy` (lightweight, streaming),
   `lambda-multipart-parser` (Lambda-specific), or
   manual boundary parsing. Need to evaluate which
   adds the least weight.

2. **Content-Type enforcement.** S3 presigned PUT
   URLs CAN constrain `Content-Type` when using SDK
   v3's `unhoistableHeaders` option (which keeps
   `content-type` as a signed header instead of a
   query parameter). However, since standard uploads
   go through Lambda and we validate Content-Type
   before calling PutObject, this is only relevant
   for a future direct-to-S3 presigned upload flow.
   For signed upload URLs that route through our
   endpoint, we validate on our endpoint before
   forwarding to S3.

3. **Signed URL secret.** The design uses JWTs for
   signed URLs (matching Supabase's approach), signed
   with `JWT_SECRET`. Should this be the same secret
   as the Lambda authorizer or a separate one? Using
   the same secret simplifies configuration but means
   a leaked authorizer secret compromises signed URLs.
   For v1, use a dedicated `JWT_SECRET` env var.

4. **Large file support beyond API Gateway limit.**
   The 6–10 MB API Gateway payload limit constrains
   standard uploads. The `createSignedUploadUrl`
   flow works around this but still routes through
   Lambda. For truly large files (> 100 MB), we
   could generate S3 presigned PUT URLs that bypass
   Lambda entirely, but this would require a custom
   client wrapper. For v1, the API Gateway limit is
   acceptable.

5. **`last_accessed_at` column.** Supabase returns
   `last_accessed_at` in list results. Adding this
   column requires updating it on every download,
   which adds write load. For v1, return `null` for
   this field (matching Supabase's behavior for
   folders). Revisit if clients depend on it.

6. **S3 event deduplication.** S3 event notifications
   are at-least-once delivery and not strictly
   ordered. The `ON CONFLICT ... DO UPDATE` approach
   handles duplicate events for creates. The
   `sequencer` field in the event record can detect
   out-of-order events if needed. For v1, the upsert
   approach should be sufficient.
