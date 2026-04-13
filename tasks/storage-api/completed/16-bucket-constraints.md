# Task 16: Bucket Constraints on Upload

Agent: implementer
Design: docs/design/storage-api.md
Depends on: Task 05, Task 06

## Objective

Enforce bucket-level file size limits and allowed
MIME type restrictions on upload.

## Target Tests

From `test/e2e/upload.test.mjs`:
- returns 413 if file exceeds bucket size limit
- returns 415 if MIME type not allowed

From `test/e2e/signed-urls.test.mjs`:
- validates bucket constraints via signed upload

## Implementation

### `src/objects/upload.mjs` (extend)

Add validation between bucket lookup and S3 put
(after step 2, before step 8 in Task 06):

**File size limit:**
1. If `bucket.file_size_limit` is set:
   - Get file size from request `Content-Length`
     header or `Buffer.byteLength(body)`.
   - If size > `bucket.file_size_limit` → 413
     "File size exceeds bucket limit of
     {file_size_limit} bytes".

**Allowed MIME types:**
1. If `bucket.allowed_mime_types` is set and
   non-empty:
   - Get content type from request or parsed file.
   - Check if content type matches any allowed type.
     Support exact matches and wildcard subtypes
     (e.g., `image/*` matches `image/jpeg`).
   - If no match → 415 "Content type {actualType} is
     not allowed. Allowed types: {comma-separated
     list}". Example: "Content type application/pdf
     is not allowed. Allowed types: image/jpeg,
     image/png".

### Signed upload validation

The same constraints apply to uploads via signed
URL (`handleUploadViaSigned` in `sign.mjs`). Since
Task 11 should have extracted shared upload logic,
the constraints should already apply. Verify this
is the case; if not, add the validation.

## Test Requirements

Unit tests:
- Size limit check with various sizes and limits.
- MIME type matching: exact match, wildcard match,
  no match.
- Null/undefined limits skip validation.

## Acceptance Criteria

- Upload exceeding size limit returns 413 with
  correct message including the limit value.
- Upload with disallowed MIME type returns 415 with
  correct message listing allowed types.
- Uploads to buckets with no limits still succeed.
- Signed URL uploads also validate constraints.
- Existing tests still pass.

## Conflict Criteria

- If all target tests already pass before any code
  changes are made, investigate whether the tests
  are true positives before marking the task complete.
- If bucket constraint validation is already present
  from Task 06 (implementer may have added it
  proactively), verify it matches the design's exact
  error messages and status codes rather than
  reimplementing.
