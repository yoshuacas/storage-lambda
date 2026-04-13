# storage-lambda Developer Guide

This guide covers setup, configuration, deployment, and usage of storage-lambda in detail.

## Table of Contents

- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [Configuration](#configuration)
- [Database Setup](#database-setup)
- [Lambda Deployment](#lambda-deployment)
- [API Gateway Setup](#api-gateway-setup)
- [S3 Bucket Setup](#s3-bucket-setup)
- [S3 Event Trigger](#s3-event-trigger)
- [Client Integration](#client-integration)
- [Bucket Management](#bucket-management)
- [File Operations](#file-operations)
- [Signed URLs](#signed-urls)
- [Authorization with Cedar](#authorization-with-cedar)
- [Error Handling](#error-handling)
- [Architecture Details](#architecture-details)
- [Troubleshooting](#troubleshooting)

---

## Prerequisites

- Node.js 20.x
- An AWS account with permissions to create Lambda, API Gateway, S3, and IAM resources
- PostgreSQL 14+ (or Aurora DSQL)
- `@supabase/supabase-js` v2+ on the client side

## Installation

```bash
npm install storage-lambda
```

Dependencies are minimal:
- `@aws-sdk/client-s3` -- S3 operations
- `@aws-sdk/s3-request-presigner` -- presigned URL generation
- `@aws-sdk/dsql-signer` -- DSQL IAM auth tokens (only used in DSQL mode)
- `@cedar-policy/cedar-wasm` -- Cedar policy evaluation
- `pg` -- PostgreSQL client

## Configuration

### Environment Variables

storage-lambda is configured entirely through environment variables and the `createStorage()` options object.

**Required variables:**

| Variable | Example | Description |
|----------|---------|-------------|
| `BUCKET_NAME` | `my-app-storage` | The S3 bucket where files are stored |
| `REGION_NAME` | `us-east-1` | AWS region. Use `REGION_NAME`, not `AWS_REGION` (reserved by Lambda runtime) |
| `JWT_SECRET` | `my-secret-key-here` | HMAC secret for signing/verifying signed URL tokens. Must be set -- the library throws on startup if missing |

**Database variables (choose one mode):**

DSQL mode:

| Variable | Example | Description |
|----------|---------|-------------|
| `DSQL_ENDPOINT` | `abc123.dsql.us-east-1.on.aws` | Aurora DSQL cluster endpoint |
| `REGION_NAME` | `us-east-1` | Used for IAM auth token generation |

Standard PostgreSQL mode (connection string):

| Variable | Example | Description |
|----------|---------|-------------|
| `DATABASE_URL` | `postgresql://user:pass@host:5432/db` | Full connection string |

Standard PostgreSQL mode (individual params):

| Variable | Default | Description |
|----------|---------|-------------|
| `PG_HOST` | -- | PostgreSQL host |
| `PG_PORT` | `5432` | PostgreSQL port |
| `PG_USER` | -- | Database user |
| `PG_PASSWORD` | -- | Database password |
| `PG_DATABASE` | -- | Database name |

### createStorage() Options

```javascript
import { createStorage } from 'storage-lambda';

const storage = createStorage({
  // Required
  bucket: process.env.BUCKET_NAME,   // S3 bucket name
  region: process.env.REGION_NAME,   // AWS region

  // Optional
  cedarEvaluator: myEvaluator,       // Cedar policy function
  pool: existingPgPool,              // Reuse an existing pg.Pool
  s3Client: existingS3Client,        // Reuse an existing S3Client
});
```

The `pool` and `s3Client` options let you share connections with other parts of your application (e.g., pgrest-lambda). If not provided, storage-lambda creates its own on first request.

## Database Setup

### Creating the Tables

Run the included migration:

```bash
psql $DATABASE_URL -f migrations/001_storage_tables.sql
```

This creates two tables:

**`_storage_buckets`** -- bucket configuration:
```
id               TEXT PRIMARY KEY
name             TEXT UNIQUE NOT NULL
public           BOOLEAN DEFAULT FALSE
file_size_limit  BIGINT (null = no limit)
allowed_mime_types TEXT (JSON array, null = all types)
created_at       TIMESTAMPTZ
updated_at       TIMESTAMPTZ
```

**`_storage_objects`** -- file metadata:
```
id               TEXT PRIMARY KEY (auto-generated UUID)
bucket_id        TEXT NOT NULL
name             TEXT NOT NULL (user-visible path, e.g. "photos/cat.jpg")
key              TEXT NOT NULL (S3 key, e.g. "photos/user-id/uuid.jpg")
owner_id         TEXT (user ID from JWT)
content_type     TEXT
size_bytes       BIGINT
cache_control    TEXT
user_metadata    TEXT (JSON string)
created_at       TIMESTAMPTZ
updated_at       TIMESTAMPTZ
UNIQUE(bucket_id, name)
```

### Programmatic Migration

You can also run the migration on Lambda cold start:

```javascript
import { createPool, runMigration } from 'storage-lambda/db/connection.mjs';

const pool = createPool();
await runMigration(pool);  // Idempotent -- safe to call every cold start
```

### DSQL Compatibility

The schema uses DSQL-compatible DDL:
- TEXT primary keys (no serial/uuid type)
- No foreign keys (DSQL doesn't support them)
- No triggers
- `CREATE INDEX ASYNC` for non-blocking index creation

The same schema works on standard PostgreSQL.

## Lambda Deployment

### Standalone Storage Lambda

```javascript
// handler.mjs
import { createStorage } from 'storage-lambda';

const storage = createStorage({
  bucket: process.env.BUCKET_NAME,
  region: process.env.REGION_NAME,
});

export const handler = (event) => storage.handler(event);
```

### Combined with pgrest-lambda

```javascript
// handler.mjs
import { createPgrest } from 'pgrest-lambda';
import { createStorage } from 'storage-lambda';

const pgrest = createPgrest();
const storage = createStorage({
  bucket: process.env.BUCKET_NAME,
  region: process.env.REGION_NAME,
});

export async function handler(event) {
  if (event.path?.startsWith('/storage/v1/')) {
    return storage.handler(event);
  }
  return pgrest.handler(event);
}
```

### IAM Role

The Lambda execution role needs these permissions:

```yaml
- Effect: Allow
  Action:
    - s3:PutObject
    - s3:GetObject
    - s3:DeleteObject
    - s3:ListBucket
    - s3:HeadObject
  Resource:
    - arn:aws:s3:::${BucketName}
    - arn:aws:s3:::${BucketName}/*
```

For DSQL mode, also add:

```yaml
- Effect: Allow
  Action:
    - dsql:DbConnectAdmin
  Resource:
    - arn:aws:dsql:${Region}:${AccountId}:cluster/${ClusterId}
```

## API Gateway Setup

Configure a REST API with a catch-all proxy:

```
ANY /storage/v1/{proxy+} --> StorageHandler Lambda
```

If you use a Lambda authorizer (recommended), it should pass these fields:

```javascript
event.requestContext.authorizer.role     // 'anon' | 'authenticated' | 'service_role'
event.requestContext.authorizer.userId   // user UUID or '' for anon
event.requestContext.authorizer.email    // user email or ''
```

This is the same authorizer contract used by pgrest-lambda.

### CORS

storage-lambda handles CORS internally. OPTIONS requests return 204 with:
- `Access-Control-Allow-Origin: *`
- `Access-Control-Allow-Methods: GET, POST, PUT, DELETE, HEAD, OPTIONS`
- `Access-Control-Allow-Headers: authorization, content-type, x-upsert, x-metadata, cache-control, range`

All other responses include `Access-Control-Allow-Origin: *`.

## S3 Bucket Setup

### Bucket Policy

Lock down the bucket to only allow access from the Lambda execution role:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Deny",
      "Principal": "*",
      "Action": "s3:*",
      "Resource": [
        "arn:aws:s3:::YOUR-BUCKET",
        "arn:aws:s3:::YOUR-BUCKET/*"
      ],
      "Condition": {
        "StringNotEquals": {
          "aws:PrincipalArn": "arn:aws:iam::ACCOUNT:role/StorageHandlerRole"
        }
      }
    }
  ]
}
```

### Block Public Access

Enable all "Block Public Access" settings on the bucket. All access goes through presigned URLs generated by Lambda.

## S3 Event Trigger

The trigger Lambda handles metadata reconciliation. It catches cases where:
- The storage handler wrote to S3 but crashed before writing to the database
- Objects are deleted outside the API

### Setup

```javascript
// trigger.mjs
import { createTrigger } from 'storage-lambda/trigger';

const trigger = createTrigger({
  region: process.env.REGION_NAME,
});

export const handler = trigger.handler;
```

### S3 Event Configuration

Configure the S3 bucket to send event notifications to this Lambda for:
- `s3:ObjectCreated:*`
- `s3:ObjectRemoved:*`

### What the Trigger Does

**On ObjectCreated:** Calls `HeadObject` to get content type and the `x-amz-meta-original-name` user metadata (set by the storage handler during PutObject). Upserts a row in `_storage_objects`. If the handler already wrote the row, this is a no-op update.

**On ObjectRemoved:** Deletes the metadata row from `_storage_objects` by S3 key. This is a safety net -- the delete handler already removes metadata synchronously.

**On partial failure:** The trigger throws an error so Lambda retries the batch. All successfully processed records are idempotent (upsert/delete), so retries are safe.

## Client Integration

### supabase-js Setup

```javascript
import { createClient } from '@supabase/supabase-js';

// Point supabase-js at your API Gateway URL
const supabase = createClient(
  'https://your-api-gateway-url.execute-api.us-east-1.amazonaws.com/prod',
  'your-anon-key',
);
```

The `anonKey` is passed to your Lambda authorizer as the `apikey` header. Configure your authorizer to accept it.

### Upload

```javascript
// Upload a file (up to 6 MB via Lambda)
const { data, error } = await supabase.storage
  .from('avatars')
  .upload('photos/profile.jpg', file, {
    contentType: 'image/jpeg',
    upsert: false,  // Set true to overwrite existing
  });
// data = { Id: 'uuid', Key: 'avatars/photos/profile.jpg' }

// Upload with custom metadata
const { data } = await supabase.storage
  .from('avatars')
  .upload('profile.jpg', file, {
    contentType: 'image/jpeg',
    // Custom metadata via x-metadata header (base64 JSON)
  });
```

**Size limits:** Standard uploads go through API Gateway and Lambda, which limits the payload to ~6 MB. For larger files, use signed upload URLs (see below).

**Upsert behavior:** POST creates a new object. If the object already exists, it returns 409 Conflict unless the `x-upsert: true` header is set (supabase-js sends this when `upsert: true`). PUT always upserts.

### Download

```javascript
// Download from a private bucket (requires auth)
const { data, error } = await supabase.storage
  .from('documents')
  .download('report.pdf');

// Get a public URL (bucket must be marked public)
const { data: { publicUrl } } = supabase.storage
  .from('avatars')
  .getPublicUrl('profile.jpg');

// Force download disposition
const { data } = await supabase.storage
  .from('documents')
  .download('report.pdf');
```

Downloads return a 302 redirect to a presigned S3 GET URL. The supabase-js client follows the redirect automatically. Presigned URL TTL scales with file size (60s for small files, up to 3600s for large files).

### List

```javascript
const { data, error } = await supabase.storage
  .from('avatars')
  .list('photos', {
    limit: 100,
    offset: 0,
    sortBy: { column: 'name', order: 'asc' },
    search: 'profile',
  });
```

Returns an array of file and folder entries. Folders have `null` for `id`, `metadata`, and timestamp fields.

Sortable columns: `name`, `updated_at`, `created_at`.

### Delete

```javascript
const { data, error } = await supabase.storage
  .from('avatars')
  .remove(['photos/profile.jpg', 'photos/banner.jpg']);
// data = [{ name: 'photos/profile.jpg', bucket_id: 'avatars', id: 'uuid' }, ...]
```

Deletes are synchronous. Both S3 objects and metadata rows are removed in the same request.

### Move and Copy

```javascript
// Move a file
const { data, error } = await supabase.storage
  .from('avatars')
  .move('old/path.jpg', 'new/path.jpg');

// Copy a file
const { data, error } = await supabase.storage
  .from('avatars')
  .copy('original.jpg', 'backup.jpg');
```

Move performs S3 CopyObject + DeleteObject + metadata update with rollback on failure. Copy creates a new S3 object and metadata row.

## Bucket Management

Buckets are managed via the `/storage/v1/bucket` endpoints or through supabase-js:

```javascript
// Create a bucket
const { data, error } = await supabase.storage.createBucket('documents', {
  public: false,
  fileSizeLimit: 10 * 1024 * 1024,  // 10 MB
  allowedMimeTypes: ['application/pdf', 'image/*'],
});

// List all buckets
const { data } = await supabase.storage.listBuckets();

// Get bucket details
const { data } = await supabase.storage.getBucket('documents');

// Update bucket settings
const { data } = await supabase.storage.updateBucket('documents', {
  public: true,
  fileSizeLimit: null,  // Remove limit
});

// Empty a bucket (deletes all objects)
const { data } = await supabase.storage.emptyBucket('documents');

// Delete an empty bucket
const { data } = await supabase.storage.deleteBucket('documents');
```

### Bucket Constraints

**File size limit:** Set `file_size_limit` (in bytes) on a bucket. Uploads exceeding this size are rejected with 413.

**Allowed MIME types:** Set `allowed_mime_types` as an array of strings. Supports exact types (`image/jpeg`) and wildcards (`image/*`). Uploads with non-matching types are rejected with 415.

**Bucket naming rules:** Names must be 2-63 characters, start with a letter or number, and contain only lowercase letters, numbers, hyphens, periods, and underscores. Regex: `^[a-z0-9][a-z0-9._-]{1,62}$`.

## Signed URLs

### Signed Download URLs

Generate a temporary URL for sharing a file:

```javascript
// Single signed URL
const { data: { signedUrl } } = await supabase.storage
  .from('documents')
  .createSignedUrl('report.pdf', 3600);  // Expires in 1 hour

// Multiple signed URLs in one request
const { data } = await supabase.storage
  .from('documents')
  .createSignedUrls(['file1.pdf', 'file2.pdf'], 3600);
// data = [{ path, signedUrl, error }, ...]
```

Signed URLs use a JWT token signed with `JWT_SECRET`. The token contains the bucket, path, user ID, and expiration. When accessed, the token is verified and the client is redirected to a presigned S3 GET URL.

### Signed Upload URLs

For files larger than the 6 MB Lambda payload limit:

```javascript
// 1. Get a signed upload URL
const { data: { signedUrl, token } } = await supabase.storage
  .from('videos')
  .createSignedUploadUrl('large-video.mp4');

// 2. Upload the file using the signed URL
const { data } = await supabase.storage
  .from('videos')
  .uploadToSignedUrl('large-video.mp4', token, largeFile);
```

The signed upload URL token is valid for 2 hours. The upload still goes through Lambda (not directly to S3), but this flow separates authorization from upload so they can happen at different times.

## Authorization with Cedar

storage-lambda uses Cedar policies for access control, the same engine as pgrest-lambda.

### Passing the Evaluator

```javascript
import { createStorage } from 'storage-lambda';

const storage = createStorage({
  bucket: process.env.BUCKET_NAME,
  region: process.env.REGION_NAME,
  cedarEvaluator: async ({ principal, action, resource }) => {
    // principal: 'PgrestLambda::User::"user-uuid"'
    // action:    'PgrestLambda::Action::"storage.upload"'
    // resource:  'PgrestLambda::StorageBucket::"avatars"'
    //   or:      'PgrestLambda::StorageObject::"avatars/photos/cat.jpg"'

    const result = cedar.isAuthorized({ principal, action, resource });
    return { allowed: result };
  },
});
```

### Cedar Actions

| Action | When Checked | Resource |
|--------|-------------|----------|
| `storage.upload` | Upload (standard + signed) | `StorageBucket` |
| `storage.download` | Download, info, HEAD, signed download URL | `StorageObject` |
| `storage.delete` | Delete (each file individually) | `StorageObject` |
| `storage.list` | List files in a bucket | `StorageBucket` |
| `storage.move` | Move a file | `StorageObject` |
| `storage.copy` | Copy a file | `StorageObject` |

### Bypass Rules

- **`service_role`** bypasses all Cedar checks. This is checked in code before evaluating Cedar.
- **Public buckets** bypass Cedar for download, info, and HEAD operations. Upload/delete/list still require authorization.
- **No evaluator** -- if `cedarEvaluator` is not provided, all operations are allowed (useful for development).

### Example Cedar Policies

```cedar
// Users can upload to any bucket
permit(
    principal is PgrestLambda::User,
    action == PgrestLambda::Action::"storage.upload",
    resource is PgrestLambda::StorageBucket
);

// Users can download and delete their own files
permit(
    principal is PgrestLambda::User,
    action in [
      PgrestLambda::Action::"storage.download",
      PgrestLambda::Action::"storage.delete"
    ],
    resource is PgrestLambda::StorageObject
) when {
    resource has owner_id && resource.owner_id == principal
};

// Service role can do everything
permit(principal is PgrestLambda::ServiceRole, action, resource);
```

## Error Handling

All errors follow this format:

```json
{
  "statusCode": "404",
  "error": "Not Found",
  "message": "Object not found"
}
```

The `statusCode` field is a string (matching Supabase's format). The HTTP status code matches.

### Error Codes

| HTTP Status | Error | When |
|-------------|-------|------|
| 400 | Bad Request | Invalid request body, missing required fields |
| 401 | Unauthorized | Invalid or expired signed URL token |
| 403 | Forbidden | Cedar policy denied the operation |
| 404 | Not Found | Bucket or object doesn't exist |
| 409 | Conflict | Object already exists (no upsert), bucket not empty on delete |
| 413 | Payload Too Large | File exceeds bucket's `file_size_limit` |
| 415 | Unsupported Media Type | Content type not in bucket's `allowed_mime_types` |
| 500 | Internal Server Error | Unexpected error (details logged, not exposed) |

## Architecture Details

### S3 Key Format

```
{bucketName}/{userId}/{uuid}.{ext}
```

- `bucketName`: from the request path
- `userId`: from the JWT (authorizer context). Empty string for anonymous uploads
- `uuid`: `crypto.randomUUID()`
- `ext`: from the original filename. Defaults to `bin` if none

User-supplied filenames are never used as S3 keys. The original name is stored in `_storage_objects.name` and as S3 user metadata (`x-amz-meta-original-name`).

### Presigned URL TTL

```javascript
const ttl = Math.max(60, Math.min(3600, Math.ceil(sizeBytes / 500_000) * 30));
```

- 0 bytes: 60 seconds
- 1 MB: 60 seconds
- 10 MB: 600 seconds
- 60+ MB: 3600 seconds (maximum)

S3 validates the TTL at HTTP request start. In-progress downloads continue past expiration.

### Upload Integrity

Lambda computes the MD5 hash of file bytes and passes it as `ContentMD5` to S3's `PutObjectCommand`. S3 independently computes the hash and rejects the upload if they don't match. This catches corruption in transit.

### Lazy Initialization

The S3 client and database pool are created on first request, not at import time. This keeps cold starts fast and lets you inject custom clients via `createStorage()` options.

## Troubleshooting

**"JWT_SECRET environment variable is required"** -- Set the `JWT_SECRET` environment variable on your Lambda. This is required for signed URL functionality.

**"Bucket not found"** -- The bucket must exist in `_storage_buckets` before you can upload to it. Create it via the API or insert directly into the database.

**Uploads failing with 413** -- Check the bucket's `file_size_limit`. Also check API Gateway payload limits (default 10 MB) and Lambda payload limits (6 MB for synchronous invocation). For larger files, use `createSignedUploadUrl()`.

**Downloads returning empty** -- Downloads return 302 redirects. Make sure your client follows redirects. If using `fetch()` directly, use `redirect: 'follow'` (the default).

**CORS errors** -- storage-lambda handles CORS internally with `Access-Control-Allow-Origin: *`. If you're still seeing CORS errors, check that API Gateway isn't adding conflicting CORS headers.

**DSQL connection errors** -- Verify `DSQL_ENDPOINT` and `REGION_NAME` are set. The Lambda role needs `dsql:DbConnectAdmin` permission. DSQL auth tokens expire after 15 minutes -- the pool handles token refresh automatically.

**`CREATE INDEX ASYNC` errors on standard PostgreSQL** -- This is DSQL-specific syntax. On standard PostgreSQL, change `CREATE INDEX ASYNC` to `CREATE INDEX` in the migration file.
