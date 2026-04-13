# storage-lambda: Supabase-Compatible Storage API on S3

## Problem

`@supabase/supabase-js` storage methods (`upload`, `download`, `list`, `remove`, `createSignedUrl`, etc.) call `/storage/v1/*` REST endpoints. No existing open-source library provides these endpoints backed by S3 in a Lambda-compatible package. The official Supabase Storage server requires Node 24, Redis, Kubernetes client, and 20+ heavyweight dependencies — unusable on Lambda.

## Solution

A thin Node.js library (~500 lines) that implements the Supabase Storage REST API surface backed by S3 presigned URLs + PostgreSQL metadata. Published as an npm package. Runs on Lambda behind API Gateway.

## API Surface

### Object Endpoints (P0)

| Method | Path | Description | Supabase JS Method |
|--------|------|-------------|-------------------|
| POST | `/storage/v1/object/:bucket/*path` | Request upload (returns presigned PUT URL) | `.upload()` |
| GET | `/storage/v1/object/authenticated/:bucket/*path` | Download from private bucket (redirect to presigned GET URL) | `.download()` |
| GET | `/storage/v1/object/public/:bucket/*path` | Download from public bucket (redirect to presigned GET URL, no auth) | `.getPublicUrl()` |
| DELETE | `/storage/v1/object/:bucket` | Delete files. Body: `{prefixes: ["path1", ...]}` | `.remove()` |
| POST | `/storage/v1/object/list/:bucket` | List files. Body: `{prefix, limit, offset, sortBy, search}` | `.list()` |
| POST | `/storage/v1/object/sign/:bucket/*path` | Create signed download URL | `.createSignedUrl()` |
| POST | `/storage/v1/object/sign/:bucket` | Create multiple signed URLs. Body: `{paths, expiresIn}` | `.createSignedUrls()` |
| POST | `/storage/v1/object/upload/sign/:bucket/*path` | Create signed upload URL | `.createSignedUploadUrl()` |
| PUT | `/storage/v1/object/upload/sign/:bucket/*path?token=` | Upload via signed URL | `.uploadToSignedUrl()` |

### Object Endpoints (P1)

| Method | Path | Description | Supabase JS Method |
|--------|------|-------------|-------------------|
| POST | `/storage/v1/object/move` | Move file. Body: `{bucketId, sourceKey, destinationKey}` | `.move()` |
| POST | `/storage/v1/object/copy` | Copy file. Body: `{bucketId, sourceKey, destinationKey}` | `.copy()` |
| GET | `/storage/v1/object/info/authenticated/:bucket/*path` | File metadata as JSON | `.info()` |
| HEAD | `/storage/v1/object/authenticated/:bucket/*path` | File metadata as headers | (fetch with HEAD) |

### Bucket Endpoints (P1)

| Method | Path | Description | Supabase JS Method |
|--------|------|-------------|-------------------|
| GET | `/storage/v1/bucket` | List all buckets | `storage.listBuckets()` |
| POST | `/storage/v1/bucket` | Create bucket. Body: `{name, public?, file_size_limit?, allowed_mime_types?}` | `storage.createBucket()` |
| GET | `/storage/v1/bucket/:id` | Get bucket details | `storage.getBucket()` |
| PUT | `/storage/v1/bucket/:id` | Update bucket settings | `storage.updateBucket()` |
| DELETE | `/storage/v1/bucket/:id` | Delete bucket (must be empty) | `storage.deleteBucket()` |
| POST | `/storage/v1/bucket/:id/empty` | Empty a bucket | `storage.emptyBucket()` |

### Intentionally Not Implemented

| Feature | Reason | Future Path |
|---------|--------|-------------|
| Image transformations | Requires imgproxy or Lambda@Edge. Too much infra for v1. | CloudFront + Lambda@Edge with Sharp |
| Resumable uploads (TUS) | S3 presigned URLs handle up to 5GB. TUS adds stateful server complexity with no benefit. | S3 multipart upload API if >5GB needed |
| S3-compatible API | No developer needs raw S3 when the Supabase JS client abstracts it. | N/A |

## Database Schema

Two tables, DSQL-compatible (no foreign keys, no triggers, TEXT PKs):

```sql
CREATE TABLE IF NOT EXISTS _storage_buckets (
  id TEXT PRIMARY KEY,
  name TEXT UNIQUE NOT NULL,
  public BOOLEAN DEFAULT FALSE,
  file_size_limit BIGINT,                   -- max bytes per file, null = no limit
  allowed_mime_types TEXT[],                 -- null = all types allowed
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS _storage_objects (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  bucket_id TEXT NOT NULL,                  -- references _storage_buckets(id)
  name TEXT NOT NULL,                       -- original filename from client
  key TEXT NOT NULL,                        -- actual S3 key (UUID-based)
  owner_id TEXT,                            -- user ID from JWT
  content_type TEXT,
  size_bytes BIGINT,
  metadata JSONB DEFAULT '{}',              -- custom user metadata
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(bucket_id, name)
);

CREATE INDEX ASYNC IF NOT EXISTS idx_storage_objects_bucket ON _storage_objects(bucket_id);
CREATE INDEX ASYNC IF NOT EXISTS idx_storage_objects_owner ON _storage_objects(owner_id);
CREATE INDEX ASYNC IF NOT EXISTS idx_storage_objects_key ON _storage_objects(key);
```

## Upload Flow (Presigned URL + S3 Event)

```
1. Client → Lambda: POST /storage/v1/object/avatars/profile.jpg
   Body: file metadata (contentType, contentMD5, size)
   Headers: Authorization: Bearer <jwt>, apikey: <anon_key>

2. Lambda validates:
   a. JWT is valid, extract userId
   b. "avatars" bucket exists in _storage_buckets
   c. File size within bucket's file_size_limit
   d. Content type in bucket's allowed_mime_types
   e. Cedar policy allows this user to upload to this bucket

3. Lambda generates:
   a. UUID-based S3 key: "avatars/{userId}/{uuid}.jpg"
   b. Presigned PUT URL with constraints:
      - Content-MD5 = client-provided checksum
      - Content-Type = validated MIME type
      - Expires = dynamic TTL based on file size (min 60s, max 3600s)

4. Lambda → Client: { key, uploadUrl, expiresIn }
   (NO metadata written to DB yet)

5. Client → S3: PUT file bytes using presigned URL
   Headers: Content-MD5: <checksum>, Content-Type: <mime>

6. S3 validates checksum → accepts or rejects upload

7. S3 fires s3:ObjectCreated event → StorageTrigger Lambda

8. StorageTrigger Lambda → DSQL:
   INSERT INTO _storage_objects (bucket_id, name, key, owner_id, content_type, size_bytes)
   ON CONFLICT (bucket_id, name) DO UPDATE SET size_bytes = ..., updated_at = NOW()
```

## Download Flow

```
Private bucket:
1. Client → Lambda: GET /storage/v1/object/authenticated/documents/report.pdf
2. Lambda validates JWT + Cedar policy
3. Lambda looks up S3 key from _storage_objects
4. Lambda generates presigned GET URL (dynamic TTL)
5. Lambda → Client: 302 redirect to presigned URL

Public bucket:
1. Client → Lambda: GET /storage/v1/object/public/avatars/profile.jpg
2. Lambda verifies "avatars" bucket is marked public
3. Lambda looks up S3 key from _storage_objects
4. Lambda generates presigned GET URL (no auth required)
5. Lambda → Client: 302 redirect to presigned URL
```

## Delete Flow (Synchronous)

```
1. Client → Lambda: DELETE /storage/v1/object/avatars
   Body: { prefixes: ["profile.jpg", "banner.jpg"] }

2. Lambda validates JWT + Cedar policy for each file

3. Lambda → S3: DeleteObjects (batch)
   Lambda → DSQL: DELETE FROM _storage_objects WHERE bucket_id = 'avatars' AND name IN (...)

4. Lambda → Client: 200 OK with deleted file list
```

Deletes are synchronous — Lambda handles both S3 and metadata in the same request. The s3:ObjectRemoved event fires as a safety net but metadata is already gone.

## Security Patterns

Based on [AWS Securing Presigned URLs](https://aws.amazon.com/blogs/compute/securing-amazon-s3-presigned-urls-for-serverless-applications/):

### 1. Content-MD5 Checksums
Client computes MD5 of file before requesting upload URL. Presigned URL is constrained to that checksum. S3 rejects upload if bytes don't match. Prevents file tampering even if URL leaks.

### 2. Dynamic Expiration
TTL calculated based on file size rather than fixed 1-hour window:
```javascript
const expiresIn = Math.max(60, Math.min(3600, Math.ceil(fileSizeBytes / 500_000) * 30));
```
S3 validates at HTTP request start — in-progress uploads continue past expiration.

### 3. UUID Object Keys
S3 key is always `{bucket}/{userId}/{uuid}.{ext}`. User-supplied filename stored in metadata only. Prevents path traversal attacks entirely.

### 4. Dedicated Lambda with Scoped IAM
StorageHandler Lambda has its own IAM role scoped to:
```yaml
- Effect: Allow
  Action: [s3:PutObject, s3:GetObject, s3:DeleteObject, s3:ListBucket]
  Resource:
    - arn:aws:s3:::${BucketName}
    - arn:aws:s3:::${BucketName}/*
```
No other Lambda in the stack has S3 permissions.

### 5. S3 Bucket Policy
Bucket policy restricts all access to the Lambda execution role only:
```json
{
  "Effect": "Deny",
  "Principal": "*",
  "Action": "s3:*",
  "Resource": ["arn:aws:s3:::BUCKET/*"],
  "Condition": {
    "StringNotEquals": {
      "aws:PrincipalArn": "arn:aws:iam::ACCOUNT:role/StorageHandlerRole"
    }
  }
}
```

## Authorization (Cedar)

Storage operations map to Cedar actions:

| Storage Operation | Cedar Action | Cedar Resource |
|-------------------|-------------|----------------|
| Upload | `storage.upload` | `PgrestLambda::StorageBucket` |
| Download (private) | `storage.download` | `PgrestLambda::StorageObject` |
| Download (public) | No policy check | (bucket.public == true) |
| Delete | `storage.delete` | `PgrestLambda::StorageObject` |
| List | `storage.list` | `PgrestLambda::StorageBucket` |
| Move/Copy | `storage.move` | `PgrestLambda::StorageObject` |

Example Cedar policy:
```cedar
// Users can upload to any bucket
permit(
    principal is PgrestLambda::User,
    action == PgrestLambda::Action::"storage.upload",
    resource is PgrestLambda::StorageBucket
);

// Users can download/delete their own files
permit(
    principal is PgrestLambda::User,
    action in [PgrestLambda::Action::"storage.download", PgrestLambda::Action::"storage.delete"],
    resource is PgrestLambda::StorageObject
) when {
    resource has owner_id && resource.owner_id == principal
};

// Anyone can download from public buckets (handled in code, not Cedar)
// Service role bypasses everything
permit(principal is PgrestLambda::ServiceRole, action, resource);
```

## Dependencies

Minimal — only AWS SDK and pg:

```json
{
  "dependencies": {
    "@aws-sdk/client-s3": "^3.0.0",
    "@aws-sdk/s3-request-presigner": "^3.0.0",
    "@aws-sdk/dsql-signer": "^3.0.0",
    "@cedar-policy/cedar-wasm": "^4.9.1",
    "pg": "^8.13.0"
  }
}
```

## Entry Point

```javascript
// Usage in a Lambda handler
import { createStorage } from 'storage-lambda';

const storage = createStorage({
  bucket: process.env.BUCKET_NAME,
  region: process.env.REGION_NAME,
});

export const handler = (event) => storage.handler(event);
```

Or combined with pgrest-lambda:

```javascript
import { createPgrest } from 'pgrest-lambda';
import { createStorage } from 'storage-lambda';

const pgrest = createPgrest();
const storage = createStorage({ bucket: process.env.BUCKET_NAME, region: process.env.REGION_NAME });

export async function handler(event) {
  if (event.path?.startsWith('/storage/v1/')) return storage.handler(event);
  return pgrest.handler(event);
}
```

## S3 Event Trigger (Separate Lambda)

A small Lambda (~30 lines) triggered by S3 events. Handles metadata confirmation:

```javascript
export async function handler(event) {
  for (const record of event.Records) {
    const key = decodeURIComponent(record.s3.object.key);
    const { bucket, ownerId } = parseKey(key);

    if (record.eventName.startsWith('ObjectCreated')) {
      await db.query(`
        INSERT INTO _storage_objects (bucket_id, name, key, owner_id, content_type, size_bytes)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (bucket_id, name) DO UPDATE SET
          size_bytes = $6, updated_at = NOW()
      `, [bucket, originalName, key, ownerId, record.s3.object.contentType, record.s3.object.size]);
    }

    if (record.eventName.startsWith('ObjectRemoved')) {
      await db.query('DELETE FROM _storage_objects WHERE key = $1', [key]);
    }
  }
}
```

## Implementation Phases

### Phase 1: Core (P0 endpoints)
- Upload with presigned URLs (MD5, dynamic TTL, UUID keys)
- Download (authenticated + public)
- Delete (batch)
- List (prefix, limit, offset, sort)
- Signed URLs (download + upload)
- S3 event trigger for metadata sync
- Database migrations for _storage_objects + _storage_buckets

### Phase 2: File Management (P1 endpoints)
- Move, Copy
- File info/metadata
- Bucket CRUD
- Custom user metadata on upload

### Phase 3: Hardening
- Bucket-level file size limits
- MIME type restrictions per bucket
- S3 bucket policy (deny all except Lambda role)
- Integration tests against real S3 + DSQL

## Success Criteria

1. `@supabase/supabase-js` storage methods work against this server with zero client changes
2. Files never touch Lambda — all transfers via presigned URLs
3. No orphaned metadata — S3 events confirm every upload
4. Security: MD5 checksums, dynamic TTL, UUID keys, scoped IAM
5. Cold start under 500ms on Lambda
6. Package size under 5MB (excluding node_modules shared with pgrest-lambda)
