# storage-lambda

Supabase-compatible file storage API backed by Amazon S3. Deploy as an AWS Lambda function behind API Gateway, and `@supabase/supabase-js` storage methods work out of the box against your own S3 bucket.

## Quick Start

### Install

```bash
npm install storage-lambda
```

### Lambda Handler

```javascript
import { createStorage } from 'storage-lambda';

const storage = createStorage({
  bucket: process.env.BUCKET_NAME,
  region: process.env.REGION_NAME,
});

export const handler = (event) => storage.handler(event);
```

### Client Usage

```javascript
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(apiGatewayUrl, anonKey);

// Upload a file
const { data, error } = await supabase.storage
  .from('avatars')
  .upload('profile.jpg', file, { contentType: 'image/jpeg' });

// Download a file
const { data } = await supabase.storage
  .from('documents')
  .download('report.pdf');

// List files in a folder
const { data: files } = await supabase.storage
  .from('avatars')
  .list('photos', { limit: 50 });

// Create a signed download URL (1 hour)
const { data: { signedUrl } } = await supabase.storage
  .from('avatars')
  .createSignedUrl('profile.jpg', 3600);

// Delete files
await supabase.storage
  .from('avatars')
  .remove(['profile.jpg', 'banner.jpg']);
```

No client modifications required. All standard `@supabase/supabase-js` storage methods are supported.

## How It Works

Files are stored in a private S3 bucket. Metadata lives in PostgreSQL. Authorization uses Cedar policies.

- **Uploads** go through Lambda (up to 6 MB) or via signed upload URLs for larger files. Lambda writes to S3 with Content-MD5 checksums, then stores metadata in the database.
- **Downloads** redirect to presigned S3 GET URLs. File bytes never touch Lambda on the read path.
- **Deletes** are synchronous -- Lambda removes both S3 objects and metadata in one request.
- **S3 event trigger** (optional separate Lambda) confirms upload metadata and cleans up orphans.

```
Client (@supabase/supabase-js)
  |
  v
API Gateway --> Lambda Authorizer (JWT)
  |
  v
StorageHandler Lambda
  |--- S3: presigned URLs for downloads, PutObject for uploads
  |--- PostgreSQL: metadata in _storage_objects, _storage_buckets
  |--- Cedar: policy evaluation for access control
  |
  v
S3 Bucket (private)
  |
  v (event notification)
StorageTrigger Lambda --> confirms/reconciles metadata
```

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `BUCKET_NAME` | Yes | S3 bucket name |
| `REGION_NAME` | Yes | AWS region (not `AWS_REGION` -- that's reserved by Lambda) |
| `JWT_SECRET` | Yes | Secret for signing/verifying signed URL tokens |
| `DSQL_ENDPOINT` | DSQL mode | Aurora DSQL cluster endpoint |
| `DATABASE_URL` | Standard mode | PostgreSQL connection string |
| `PG_HOST`, `PG_PORT`, `PG_USER`, `PG_PASSWORD`, `PG_DATABASE` | Standard mode (alt) | Individual connection parameters |

## Database Setup

Run the migration to create the required tables:

```bash
psql $DATABASE_URL -f migrations/001_storage_tables.sql
```

Or call it programmatically on cold start:

```javascript
import { createPool } from 'storage-lambda/db/connection.mjs';
import { runMigration } from 'storage-lambda/db/connection.mjs';

const pool = createPool();
await runMigration(pool);
```

Tables created: `_storage_buckets` and `_storage_objects`. Both use DSQL-compatible DDL (TEXT primary keys, no foreign keys, no triggers).

## API Endpoints

All paths are prefixed with `/storage/v1`.

### Objects

| Method | Path | Description |
|--------|------|-------------|
| POST | `/object/:bucket/*path` | Upload a file |
| PUT | `/object/:bucket/*path` | Upload (upsert) a file |
| GET | `/object/:bucket/*path` | Download (authenticated) |
| GET | `/object/authenticated/:bucket/*path` | Download (authenticated, explicit) |
| GET | `/object/public/:bucket/*path` | Download (public bucket, no auth) |
| DELETE | `/object/:bucket` | Delete files (batch) |
| POST | `/object/list/:bucket` | List files |
| POST | `/object/move` | Move a file |
| POST | `/object/copy` | Copy a file |
| GET | `/object/info/authenticated/:bucket/*path` | File metadata (JSON) |
| GET | `/object/info/public/:bucket/*path` | File metadata (public, JSON) |
| HEAD | `/object/:bucket/*path` | File metadata (headers) |

### Signed URLs

| Method | Path | Description |
|--------|------|-------------|
| POST | `/object/sign/:bucket/*path` | Create signed download URL |
| POST | `/object/sign/:bucket` | Create signed download URLs (batch) |
| POST | `/object/upload/sign/:bucket/*path` | Create signed upload URL |
| PUT | `/object/upload/sign/:bucket/*path?token=` | Upload via signed URL |

### Buckets

| Method | Path | Description |
|--------|------|-------------|
| GET | `/bucket` | List all buckets |
| POST | `/bucket` | Create a bucket |
| GET | `/bucket/:id` | Get bucket details |
| PUT | `/bucket/:id` | Update bucket settings |
| DELETE | `/bucket/:id` | Delete a bucket (must be empty) |
| POST | `/bucket/:id/empty` | Empty a bucket |

## Security

Based on [AWS best practices for presigned URLs](https://aws.amazon.com/blogs/compute/securing-amazon-s3-presigned-urls-for-serverless-applications/):

- **Content-MD5 checksums** -- uploads are verified by S3. Tampered uploads are rejected.
- **Dynamic expiration** -- presigned URL TTL scales with file size (60s--3600s), not a fixed window.
- **UUID object keys** -- S3 keys are `{bucket}/{userId}/{uuid}.{ext}`. User filenames go in metadata only. Path traversal is impossible.
- **Scoped IAM** -- Lambda role restricted to `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject`, `s3:ListBucket` on one bucket.
- **Cedar authorization** -- same policy engine as pgrest-lambda. One auth model for data and files.

## Authorization

Storage operations map to Cedar actions:

| Operation | Cedar Action | Resource Type |
|-----------|-------------|---------------|
| Upload | `storage.upload` | `StorageBucket` |
| Download (private) | `storage.download` | `StorageObject` |
| Download (public) | No check | -- |
| Delete | `storage.delete` | `StorageObject` |
| List | `storage.list` | `StorageBucket` |
| Move | `storage.move` | `StorageObject` |
| Copy | `storage.copy` | `StorageObject` |

Pass a `cedarEvaluator` function to `createStorage()`:

```javascript
const storage = createStorage({
  bucket: process.env.BUCKET_NAME,
  region: process.env.REGION_NAME,
  cedarEvaluator: async ({ principal, action, resource }) => {
    // Evaluate Cedar policy and return { allowed: true/false }
    return { allowed: true };
  },
});
```

Service role (`service_role`) bypasses all Cedar checks. Public bucket downloads bypass Cedar checks.

## S3 Event Trigger

A separate Lambda handles S3 event notifications for metadata consistency:

```javascript
import { createTrigger } from 'storage-lambda/trigger';

const trigger = createTrigger({
  region: process.env.REGION_NAME,
});

export const handler = trigger.handler;
```

Configure S3 event notifications for `s3:ObjectCreated:*` and `s3:ObjectRemoved:*` to invoke this Lambda.

## Companion Project

This is the storage counterpart to [pgrest-lambda](https://github.com/yoshuacas/pgrest-lambda), which provides PostgREST-compatible REST API and GoTrue-compatible auth. Together they form a complete Supabase-equivalent backend on AWS.

```javascript
import { createPgrest } from 'pgrest-lambda';
import { createStorage } from 'storage-lambda';

const pgrest = createPgrest();
const storage = createStorage({
  bucket: process.env.BUCKET_NAME,
  region: process.env.REGION_NAME,
});

export async function handler(event) {
  if (event.path?.startsWith('/storage/v1/')) return storage.handler(event);
  return pgrest.handler(event);
}
```

## License

Apache License 2.0
