# Task 10: Signed Download URLs

Agent: implementer
Design: docs/design/storage-api.md
Depends on: Task 02, Task 03

## Objective

Implement signed download URL generation: single path
and batch signing.

## Target Tests

From `test/e2e/signed-urls.test.mjs`:
- returns signed URL with token (single)
- returns 404 for non-existent object (single)
- returns 400 for invalid expiresIn
- returns 400 for missing expiresIn
- returns array of signed URL objects (batch)
- returns error for missing objects (batch)

## Implementation

### `src/objects/sign.mjs`

This file handles all signed URL operations. This
task implements the download signing portion.

**`handleSign({ event, params, pool, bucketName,
objectPath })`** — single signed download URL:

1. Parse body: `{ expiresIn }`.
2. Validate `expiresIn` >= 1. If invalid or missing →
   400 "expiresIn must be a positive integer".
3. Look up bucket via `db.buckets.getBucket()`.
   If null → 404 "Bucket not found".
4. Look up object via `db.metadata.findByPath()`.
   If null → 404 "Object not found".
5. Generate a JWT (signed with `JWT_SECRET` env var)
   containing `{ sub: userId, bucket: bucketName,
   path: objectPath, exp: now + expiresIn }`.
6. Return 200 `{ signedURL:
   '/storage/v1/object/sign/{bucket}/{path}?token=
   {jwt}' }`.

The signed URL is relative (no host). The client
prepends the storage base URL.

**`handleSignBatch({ event, params, pool,
bucketName })`** — batch signed download URLs:

1. Parse body: `{ paths, expiresIn }`.
2. Validate `expiresIn` same as single.
3. Look up bucket.
4. For each path in `paths`:
   - Look up object. If exists → generate JWT,
     return `{ path, signedURL, error: null }`.
   - If not exists → return
     `{ path, signedURL: null,
     error: 'Object not found' }`.
5. Return 200 with the array.

### JWT signing

Use Node.js `crypto` to create HMAC-SHA256 JWTs.
Do not add a dependency — JWTs are simple enough to
sign manually:
- Header: `{ alg: 'HS256', typ: 'JWT' }`
- Payload: `{ sub, bucket, path, exp, iat }`
- Signature: HMAC-SHA256 of `header.payload` with
  `JWT_SECRET`.

Export `signToken(payload, secret)` and
`verifyToken(token, secret)` from
`src/shared/jwt.mjs` for reuse by signed upload
URLs (Task 11).

### Wire into router

Update `src/router.mjs`:
- `POST /object/sign/:bucket/*path` → `handleSign`
- `POST /object/sign/:bucket` (no path) → `handleSignBatch`

Route matching rules:
- `POST /object/sign/:bucket/*` (with path segments
  after bucket) → single signed download URL.
- `POST /object/sign/:bucket` (path ends at bucket
  name, no wildcard segments) → batch signed
  download URLs.

The router checks whether path segments exist after
the bucket name to distinguish single from batch.

## Test Requirements

Unit tests in `src/shared/jwt.test.mjs`:
- `signToken` produces valid JWT structure.
- `verifyToken` accepts valid token.
- `verifyToken` rejects expired token.
- `verifyToken` rejects tampered token.

## Acceptance Criteria

- All signed download URL E2E tests pass.
- JWTs are signed with HMAC-SHA256.
- Signed URLs are relative paths.
- Batch returns per-path errors for missing objects.
- Existing tests still pass.

## Conflict Criteria

- If all target tests already pass before any code
  changes are made, investigate whether the tests
  are true positives before marking the task complete.
