# Task 11: Signed Upload URLs

Agent: implementer
Design: docs/design/storage-api.md
Depends on: Task 06, Task 10

## Objective

Implement signed upload URL creation and upload via
signed token.

## Target Tests

From `test/e2e/signed-urls.test.mjs`:
- returns url and token (create signed upload)
- returns 404 for non-existent bucket
  (create signed upload)
- uploads successfully with valid token
- rejects expired token
- rejects token with wrong path
- respects x-upsert from signed upload token

## Implementation

### `src/objects/sign.mjs` (extend)

Add to the existing sign.mjs:

**`handleCreateSignedUpload({ event, params, pool,
bucketName, objectPath })`:**

1. Look up bucket via `db.buckets.getBucket()`.
   If null → 404 "Bucket not found".
2. Extract `userId` from `extractUser(event)`.
3. Read `x-upsert` header.
4. Generate JWT (2 hour TTL) with payload:
   `{ sub: userId, bucket: bucketName,
   path: objectPath, upsert: Boolean(xupsert),
   exp: now + 7200 }`.
5. Return 200 `{ url:
   '/storage/v1/object/upload/sign/{bucket}/{path}
   ?token={jwt}', token: jwt }`.

**`handleUploadViaSigned({ event, params, pool, s3,
bucketName, objectPath })`:**

1. Extract `token` from query parameters.
2. Verify token via `verifyToken(token, JWT_SECRET)`.
   If invalid or expired → 401 "Invalid or expired
   token".
3. Verify token's `bucket` and `path` match the
   request path. If mismatch → 403 "Token path
   mismatch".
4. Extract `userId` from token's `sub` claim.
5. Extract `upsert` from token payload.
6. Proceed with upload flow (same as Task 06's
   `handleUpload` but using token claims instead of
   authorizer context):
   - Parse file bytes from body.
   - Validate bucket constraints (if applicable).
   - Check upsert / conflict.
   - Generate S3 key, compute MD5, PutObject.
   - Insert/upsert metadata.
7. Return 200 `{ Key: '{bucket}/{path}' }`.

Consider extracting the core upload logic from
Task 06's `handleUpload` into a shared function
that both standard upload and signed upload can call.

### Wire into router

Update `src/router.mjs`:
- `POST /object/upload/sign/:bucket/*path` →
  `handleCreateSignedUpload`
- `PUT /object/upload/sign/:bucket/*path?token=` →
  `handleUploadViaSigned`

The PUT route for upload via signed URL does NOT
require an `Authorization` header.

## Acceptance Criteria

- All signed upload URL E2E tests pass.
- Token has 2-hour TTL.
- Path mismatch is caught and returns 403.
- Expired tokens return 401.
- Upload via token works end-to-end (S3 + metadata).
- Existing tests still pass.

## Conflict Criteria

- If all target tests already pass before any code
  changes are made, investigate whether the tests
  are true positives before marking the task complete.
