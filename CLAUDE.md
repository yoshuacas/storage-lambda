# CLAUDE.md

## What Is storage-lambda?

**storage-lambda** is an open-source serverless storage API that provides Supabase Storage-compatible endpoints backed by Amazon S3. Deployed as an AWS Lambda function behind API Gateway, it lets `@supabase/supabase-js` storage methods (`upload`, `download`, `list`, `remove`, `createSignedUrl`, etc.) work out of the box against S3.

**Tagline:** Supabase-compatible file storage on your own AWS account.

**Core value:** Developers use `@supabase/supabase-js` for file storage the same way they would with Supabase, but files land in their own S3 bucket, metadata lives in their own PostgreSQL database, and authorization uses Cedar policies — all serverless, all on AWS.

## Companion Project

This project is the storage counterpart to [pgrest-lambda](https://github.com/yoshuacas/pgrest-lambda), which provides PostgREST-compatible REST API + GoTrue-compatible auth. Together they form a complete Supabase-equivalent backend on AWS, used by the [BOA](https://github.com/aws/boa) skill plugin.

**However, storage-lambda is standalone.** It has its own identity, its own npm package, its own repo. Never reference BOA in code, docs, or comments. Reference pgrest-lambda only where the integration point is relevant.

## Architecture

```
Client App (@supabase/supabase-js)
    │
    ▼
API Gateway (REST) ─── BOA Authorizer (JWT validation)
    │
    ├── /storage/v1/*  ──→  StorageHandler Lambda (this project)
    │                           │
    │                           ├── S3: presigned URLs for upload/download
    │                           ├── DSQL: metadata in _storage_objects table
    │                           └── Cedar: policy evaluation for access control
    │
    └── S3 Bucket (fully private, no public access)
            │
            └── s3:ObjectCreated/Removed → StorageTrigger Lambda
                                              └── Confirms/removes metadata in DSQL
```

## Design Principles

1. **Presigned URLs only** — file bytes never touch Lambda. Clients get a signed URL and upload/download directly to/from S3.
2. **Metadata in PostgreSQL** — `_storage_objects` and `_storage_buckets` tables enable list, search, and metadata queries.
3. **S3 event-driven consistency** — metadata is confirmed by S3 event notifications after successful upload, preventing orphaned records.
4. **Cedar authorization** — same policy engine as pgrest-lambda. One auth model for data and files.
5. **Security hardened** — Content-MD5 checksums, dynamic URL expiration, UUID object keys, prefix-scoped IAM. Based on [AWS best practices for presigned URLs](https://aws.amazon.com/blogs/compute/securing-amazon-s3-presigned-urls-for-serverless-applications/).

## Target Repository Structure

```
storage-lambda/
├── src/
│   ├── index.mjs              # Entry point: createStorage() factory
│   ├── router.mjs             # /storage/v1/* route matching
│   ├── objects/                # Object operations
│   │   ├── upload.mjs         # POST /storage/v1/object/:bucket/*
│   │   ├── download.mjs       # GET /storage/v1/object/:bucket/*
│   │   ├── delete.mjs         # DELETE /storage/v1/object/:bucket
│   │   ├── list.mjs           # POST /storage/v1/object/list/:bucket
│   │   ├── move.mjs           # POST /storage/v1/object/move
│   │   ├── copy.mjs           # POST /storage/v1/object/copy
│   │   ├── info.mjs           # GET /storage/v1/object/info/:bucket/*
│   │   └── sign.mjs           # POST /storage/v1/object/sign/:bucket/*
│   ├── buckets/               # Bucket management
│   │   └── handler.mjs        # CRUD for _storage_buckets
│   ├── trigger/               # S3 event handler
│   │   └── index.mjs          # s3:ObjectCreated/Removed → metadata sync
│   ├── s3/                    # S3 operations
│   │   ├── presign.mjs        # Presigned URL generation (MD5, dynamic TTL)
│   │   └── operations.mjs     # DeleteObject, CopyObject, HeadObject
│   ├── db/                    # Database adapter
│   │   ├── metadata.mjs       # _storage_objects CRUD
│   │   └── buckets.mjs        # _storage_buckets CRUD
│   └── shared/
│       ├── auth.mjs           # Extract user from authorizer context
│       ├── keys.mjs           # UUID key generation, path parsing
│       └── errors.mjs         # Storage error codes
├── migrations/
│   └── 001_storage_tables.sql # _storage_objects + _storage_buckets DDL
├── package.json
├── README.md
├── LICENSE
└── CLAUDE.md
```

## Critical Rules

1. **This project is standalone.** Never reference BOA or Harbor in code, docs, or comments.
2. **`@supabase/supabase-js` compatibility is a hard requirement.** The storage endpoints must be wire-compatible with the Supabase JS client's storage module. Test against supabase-js before breaking response formats.
3. **File bytes never touch Lambda.** All uploads and downloads go through presigned URLs directly to/from S3. Lambda only handles metadata and URL generation.
4. **Node.js 20.x only for Lambda** — never Python.
5. **`REGION_NAME` env var, never `AWS_REGION`** — `AWS_REGION` is reserved by Lambda runtime.
6. **All SQL must be parameterized** — no string interpolation of user input.
7. **UUID object keys** — never use user-supplied filenames as S3 keys. Store original filename in metadata only.
8. **Content-MD5 checksums on uploads** — presigned URLs are constrained to the client-provided checksum.
9. **Dynamic URL expiration** — calculate based on file size, never a fixed long TTL.
10. **Prefix-scoped IAM** — the Lambda's IAM role is scoped to the specific S3 bucket, never `s3:*`.

## Database Support

Same dual-mode as pgrest-lambda:
- **DSQL mode:** `DSQL_ENDPOINT` + `REGION_NAME` → IAM auth token generation
- **Standard mode:** `DATABASE_URL` or `PG_*` env vars → direct connection

The `_storage_objects` and `_storage_buckets` tables use DSQL-compatible DDL (TEXT PKs, no foreign keys, no triggers).

## Authorizer Contract

Reuses the same Lambda authorizer as pgrest-lambda. The authorizer passes flat keys:
```javascript
event.requestContext.authorizer.role     // 'anon' | 'authenticated' | 'service_role'
event.requestContext.authorizer.userId   // user UUID or '' for anon
event.requestContext.authorizer.email    // user email or ''
```

## Plan Execution with rring

This project uses [rring](https://github.com/yoshuacas/rring) for design-driven development. rring is installed at `/home/ec2-user/rring/target/debug/rring`. The agent runtime is **Claude Code**.

**Workflow:**
1. `rring start <feature-name> "<description>"` — create a feature prompt
2. `rring design <feature-name>` — generate a design document
3. `rring task <feature-name>` — break into implementation tasks
4. `rring work` — execute tasks via the implementer agent loop
5. `rring review <feature-name>` — code review

Use feature branches: one branch per feature. Finalize by squashing to a single commit on merge.

## Writing Standards

- No AI-sounding language, no buzzwords
- Active voice, concise, plain English
- Every data point needs a source
