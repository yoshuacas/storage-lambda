# Task 01: End-to-End Tests

Agent: implementer
Design: docs/design/storage-api.md

## Objective

Create comprehensive E2E test suite for the storage
API. Tests exercise the Lambda handler with mock API
Gateway events and assert on HTTP responses. All tests
must compile and fail with clear messages.

## Test Files

Create the following under `test/e2e/`:

- `test/e2e/helpers.mjs` — shared test utilities
- `test/e2e/router.test.mjs`
- `test/e2e/buckets.test.mjs`
- `test/e2e/upload.test.mjs`
- `test/e2e/download.test.mjs`
- `test/e2e/delete.test.mjs`
- `test/e2e/list.test.mjs`
- `test/e2e/signed-urls.test.mjs`
- `test/e2e/move-copy.test.mjs`
- `test/e2e/info-head.test.mjs`
- `test/e2e/trigger.test.mjs`
- `test/e2e/authorization.test.mjs`

Also add a `test:e2e` script to `package.json`:
`"test:e2e": "node --test 'test/e2e/**/*.test.mjs'"`

## Minimal Stub

Create a minimal `src/index.mjs` that exports
`createStorage()` returning `{ handler }` where
handler always returns `{ statusCode: 501, body:
JSON.stringify({ error: 'Not implemented' }) }`.
This lets all test files import and compile. Do not
implement any real logic — that is for later tasks.

## Test Helper (`test/e2e/helpers.mjs`)

Export utilities:

- `createTestHandler()` — calls `createStorage()`
  with test config (bucket: `'test-bucket'`, region:
  `'us-east-1'`), returns the handler function.
- `buildEvent({ method, path, headers, body, query })`
  — constructs an API Gateway event object with
  `httpMethod`, `path` (prefixed with `/storage/v1`),
  `headers`, `body` (JSON-stringified if object),
  `queryStringParameters`, and
  `requestContext.authorizer` populated with a default
  authenticated user (`role: 'authenticated'`,
  `userId: 'test-user-id'`, `email: 'test@test.com'`).
- `buildAnonEvent(...)` — same but with
  `role: 'anon'`, `userId: ''`, `email: ''`.
- `buildServiceEvent(...)` — same but with
  `role: 'service_role'`.
- `parseBody(response)` — `JSON.parse(response.body)`.

## Test Cases

### `test/e2e/router.test.mjs`

```
describe('Router')
  it('returns 404 for unknown path')
    given: GET /storage/v1/unknown
    then: statusCode 404

  it('returns 404 for root path')
    given: GET /storage/v1
    then: statusCode 404

  it('handles CORS preflight')
    given: OPTIONS /storage/v1/object/test-bucket/file.jpg
    then: statusCode 204
    then: headers include Access-Control-Allow-Origin,
          Access-Control-Allow-Methods,
          Access-Control-Allow-Headers
```

### `test/e2e/buckets.test.mjs`

```
describe('Bucket CRUD')
  describe('POST /bucket — Create')
    it('creates bucket with name only')
      given: POST /storage/v1/bucket
             body { name: 'test-bucket' }
      then: statusCode 200
      then: body { name: 'test-bucket' }

    it('creates bucket with all options')
      given: POST /storage/v1/bucket
             body { name: 'media', id: 'media',
                    public: true,
                    file_size_limit: 5242880,
                    allowed_mime_types: ['image/jpeg'] }
      then: statusCode 200
      then: body { name: 'media' }

    it('rejects invalid bucket name')
      given: POST /storage/v1/bucket
             body { name: 'A' }
      then: statusCode 400
      then: body.message matches bucket name rules

    it('rejects duplicate bucket id')
      given: bucket 'dupes' already exists
      when: POST /storage/v1/bucket
            body { name: 'dupes' }
      then: statusCode 409
      then: body.message 'Bucket already exists'

  describe('GET /bucket — List')
    it('lists all buckets')
      given: buckets 'a' and 'b' exist
      when: GET /storage/v1/bucket
      then: statusCode 200
      then: body is array with length >= 2

  describe('GET /bucket/:id — Get')
    it('returns single bucket')
      given: bucket 'avatars' exists
      when: GET /storage/v1/bucket/avatars
      then: statusCode 200
      then: body.id === 'avatars'

    it('returns 404 for missing bucket')
      given: no bucket 'ghost'
      when: GET /storage/v1/bucket/ghost
      then: statusCode 404

  describe('PUT /bucket/:id — Update')
    it('updates bucket settings')
      given: bucket 'avatars' exists with public=false
      when: PUT /storage/v1/bucket/avatars
            body { public: true }
      then: statusCode 200
      then: body.message 'Successfully updated'

    it('removes limit with null')
      given: bucket 'limited' with file_size_limit
      when: PUT /storage/v1/bucket/limited
            body { file_size_limit: null }
      then: statusCode 200

  describe('DELETE /bucket/:id — Delete')
    it('deletes empty bucket')
      given: empty bucket 'empty-one' exists
      when: DELETE /storage/v1/bucket/empty-one
      then: statusCode 200
      then: body.message 'Successfully deleted'

    it('rejects delete of non-empty bucket')
      given: bucket 'full' has objects
      when: DELETE /storage/v1/bucket/full
      then: statusCode 409
      then: body.message 'Bucket is not empty'

  describe('POST /bucket/:id/empty — Empty')
    it('empties bucket')
      given: bucket 'full' has objects
      when: POST /storage/v1/bucket/full/empty
      then: statusCode 200
      then: body.message 'Successfully emptied'
```

### `test/e2e/upload.test.mjs`

```
describe('Upload — POST/PUT /object/:bucket/*')
  it('uploads new object via POST')
    given: bucket 'avatars' exists
    when: POST /storage/v1/object/avatars/profile.jpg
          content-type: image/jpeg
          body: <binary>
    then: statusCode 200
    then: body has Id (string) and
          Key === 'avatars/profile.jpg'

  it('upserts object via PUT')
    given: bucket 'avatars' exists, object at
           'profile.jpg' exists
    when: PUT /storage/v1/object/avatars/profile.jpg
          content-type: image/jpeg
          body: <binary>
    then: statusCode 200
    then: body has Id and Key

  it('allows POST upsert with x-upsert header')
    given: object at 'profile.jpg' already exists
    when: POST /storage/v1/object/avatars/profile.jpg
          x-upsert: true
          body: <binary>
    then: statusCode 200

  it('rejects POST duplicate without x-upsert')
    given: object at 'profile.jpg' already exists
    when: POST /storage/v1/object/avatars/profile.jpg
          body: <binary>
    then: statusCode 409
    then: body.message contains 'already exists'

  it('returns 404 for non-existent bucket')
    when: POST /storage/v1/object/ghost/file.jpg
          body: <binary>
    then: statusCode 404
    then: body.message 'Bucket not found'

  it('uses UUID-based S3 key, not user filename')
    given: bucket 'avatars' exists
    when: POST /storage/v1/object/avatars/profile.jpg
    then: the S3 key stored in metadata matches
          {bucket}/{userId}/{uuid}.jpg pattern

  it('stores metadata row in _storage_objects')
    given: bucket 'avatars' exists
    when: POST /storage/v1/object/avatars/profile.jpg
    then: _storage_objects has row with
          bucket_id='avatars', name='profile.jpg'

  it('returns 413 if file exceeds bucket size limit')
    given: bucket 'limited' with file_size_limit: 1000
    when: POST /storage/v1/object/limited/big.jpg
          content-type: image/jpeg
          body: <binary, 2000 bytes>
    then: statusCode 413
    then: body.message 'File size exceeds bucket
          limit of 1000 bytes'

  it('returns 415 if MIME type not allowed')
    given: bucket 'images' with
           allowed_mime_types: ['image/jpeg']
    when: POST /storage/v1/object/images/file.png
          content-type: image/png
          body: <binary>
    then: statusCode 415
    then: body.message contains 'not allowed.
          Allowed types: image/jpeg'
```

### `test/e2e/download.test.mjs`

```
describe('Download — GET /object/:bucket/*')
  it('returns 302 redirect for authenticated download')
    given: object 'profile.jpg' in bucket 'avatars'
    when: GET /storage/v1/object/avatars/profile.jpg
          authorization: Bearer <jwt>
    then: statusCode 302
    then: Location header contains presigned S3 URL

  it('authenticated path works via /authenticated/')
    when: GET /storage/v1/object/authenticated/
               avatars/profile.jpg
          authorization: Bearer <jwt>
    then: statusCode 302

  it('sets content-disposition with ?download param')
    when: GET /storage/v1/object/avatars/profile.jpg
               ?download=
    then: statusCode 302
    then: Location URL includes
          response-content-disposition

  it('sets custom filename with ?download=name')
    when: GET /storage/v1/object/avatars/profile.jpg
               ?download=my-photo.jpg
    then: Location URL includes
          attachment; filename="my-photo.jpg"

  it('returns 404 for non-existent bucket')
    when: GET /storage/v1/object/ghost/file.jpg
    then: statusCode 404
    then: body.message 'Bucket not found'

  it('returns 404 for non-existent object')
    given: bucket 'avatars' exists but no 'missing.jpg'
    when: GET /storage/v1/object/avatars/missing.jpg
    then: statusCode 404
    then: body.message 'Object not found'

  describe('Public download')
    it('succeeds without auth for public bucket')
      given: public bucket 'public-imgs' with object
      when: GET /storage/v1/object/public/
                 public-imgs/photo.jpg
            (no authorization header)
      then: statusCode 302

    it('returns 404 for non-public bucket')
      given: private bucket 'private-docs'
      when: GET /storage/v1/object/public/
                 private-docs/doc.pdf
      then: statusCode 404

    it('returns 404 for missing object in public bucket')
      given: public bucket 'public-imgs', no 'ghost.jpg'
      when: GET /storage/v1/object/public/
                 public-imgs/ghost.jpg
      then: statusCode 404
```

### `test/e2e/delete.test.mjs`

```
describe('Delete — DELETE /object/:bucket')
  it('deletes objects and returns metadata')
    given: objects 'a.jpg' and 'b.jpg' in 'avatars'
    when: DELETE /storage/v1/object/avatars
          body { prefixes: ['a.jpg', 'b.jpg'] }
    then: statusCode 200
    then: body is array of { name, bucket_id, id }

  it('returns 404 for non-existent bucket')
    when: DELETE /storage/v1/object/ghost
          body { prefixes: ['a.jpg'] }
    then: statusCode 404

  it('returns 400 for empty prefixes')
    when: DELETE /storage/v1/object/avatars
          body { prefixes: [] }
    then: statusCode 400
    then: body.message 'prefixes must be a
          non-empty array'

  it('returns 400 for missing prefixes field')
    when: DELETE /storage/v1/object/avatars
          body {}
    then: statusCode 400
```

### `test/e2e/list.test.mjs`

```
describe('List — POST /object/list/:bucket')
  it('lists objects with prefix')
    given: objects at 'folder/a.jpg', 'folder/b.jpg',
           'other/c.jpg' in 'avatars'
    when: POST /storage/v1/object/list/avatars
          body { prefix: 'folder/' }
    then: statusCode 200
    then: body array contains a.jpg and b.jpg
          but not c.jpg

  it('paginates with limit and offset')
    given: 5 objects in 'avatars'
    when: POST /storage/v1/object/list/avatars
          body { prefix: '', limit: 2, offset: 0 }
    then: body array has length 2

  it('sorts by name ascending')
    when: POST /storage/v1/object/list/avatars
          body { sortBy: { column: 'name',
                           order: 'asc' } }
    then: body array is sorted by name ascending

  it('sorts by created_at descending')
    when: POST /storage/v1/object/list/avatars
          body { sortBy: { column: 'created_at',
                           order: 'desc' } }
    then: body array is sorted by created_at desc

  it('filters by search term')
    given: objects 'profile.jpg', 'banner.jpg'
    when: POST /storage/v1/object/list/avatars
          body { prefix: '', search: 'profile' }
    then: body array contains only profile.jpg

  it('returns folder entries with null metadata')
    given: objects at 'folder/a.jpg' in 'avatars'
    when: POST /storage/v1/object/list/avatars
          body { prefix: '' }
    then: body includes entry with name 'folder'
          and id=null, metadata=null,
          updated_at=null, created_at=null,
          last_accessed_at=null

  it('returns object entries with metadata')
    when: POST /storage/v1/object/list/avatars
          body { prefix: 'folder/' }
    then: each entry has id, name, metadata with
          size, mimetype, cacheControl fields

  it('returns 404 for non-existent bucket')
    when: POST /storage/v1/object/list/ghost
          body { prefix: '' }
    then: statusCode 404

  it('uses default limit 100 and offset 0')
    when: POST /storage/v1/object/list/avatars
          body { prefix: '' }
    then: response contains up to 100 items
```

### `test/e2e/signed-urls.test.mjs`

```
describe('Signed URLs')
  describe('POST /object/sign/:bucket/*path —
            Single signed download URL')
    it('returns signed URL with token')
      given: object 'profile.jpg' in 'avatars'
      when: POST /storage/v1/object/sign/
                  avatars/profile.jpg
            body { expiresIn: 3600 }
      then: statusCode 200
      then: body.signedURL matches
            /storage/v1/object/sign/avatars/
            profile.jpg?token=<jwt>

    it('returns 404 for non-existent object')
      when: POST /storage/v1/object/sign/
                  avatars/ghost.jpg
            body { expiresIn: 3600 }
      then: statusCode 404

    it('returns 400 for invalid expiresIn')
      when: POST /storage/v1/object/sign/
                  avatars/profile.jpg
            body { expiresIn: 0 }
      then: statusCode 400
      then: body.message 'expiresIn must be a
            positive integer'

    it('returns 400 for missing expiresIn')
      when: POST /storage/v1/object/sign/
                  avatars/profile.jpg
            body {}
      then: statusCode 400

  describe('POST /object/sign/:bucket —
            Batch signed download URLs')
    it('returns array of signed URL objects')
      given: objects 'a.jpg' and 'b.jpg' in 'avatars'
      when: POST /storage/v1/object/sign/avatars
            body { paths: ['a.jpg', 'b.jpg'],
                   expiresIn: 3600 }
      then: statusCode 200
      then: body is array of { path, signedURL,
            error: null }

    it('returns error for missing objects')
      given: 'a.jpg' exists, 'ghost.jpg' does not
      when: POST /storage/v1/object/sign/avatars
            body { paths: ['a.jpg', 'ghost.jpg'],
                   expiresIn: 3600 }
      then: body[0].signedURL is string,
            body[0].error is null
      then: body[1].signedURL is null,
            body[1].error is 'Object not found'

  describe('POST /object/upload/sign/:bucket/*path —
            Create signed upload URL')
    it('returns url and token')
      given: bucket 'avatars' exists
      when: POST /storage/v1/object/upload/sign/
                  avatars/large.mp4
            authorization: Bearer <jwt>
      then: statusCode 200
      then: body has url (string) and token (string)
      then: body.url matches /storage/v1/object/
            upload/sign/avatars/large.mp4?token=

    it('returns 404 for non-existent bucket')
      when: POST /storage/v1/object/upload/sign/
                  ghost/file.mp4
      then: statusCode 404

  describe('PUT /object/upload/sign/:bucket/*path
            ?token= — Upload via signed URL')
    it('uploads successfully with valid token')
      given: valid upload token for
             avatars/large.mp4
      when: PUT /storage/v1/object/upload/sign/
                 avatars/large.mp4?token=<valid>
            body: <binary>
      then: statusCode 200
      then: body.Key === 'avatars/large.mp4'

    it('rejects expired token')
      given: expired upload token
      when: PUT /storage/v1/object/upload/sign/
                 avatars/large.mp4?token=<expired>
      then: statusCode 401
      then: body.message 'Invalid or expired token'

    it('rejects token with wrong path')
      given: valid upload token for avatars/a.mp4
      when: PUT /storage/v1/object/upload/sign/
                 avatars/b.mp4?token=<wrong-path>
      then: statusCode 403
      then: body.message 'Token path mismatch'

    it('respects x-upsert from signed upload token')
      given: object at avatars/file.mp4 already exists
             valid upload token created with
             x-upsert: true
      when: PUT /storage/v1/object/upload/sign/
                 avatars/file.mp4?token=<valid>
            body: <binary>
      then: statusCode 200 (upsert succeeds)

    it('validates bucket constraints via signed upload')
      given: bucket 'limited' with file_size_limit: 100
             valid upload token for limited/big.mp4
      when: PUT /storage/v1/object/upload/sign/
                 limited/big.mp4?token=<valid>
            body: <binary, 500 bytes>
      then: statusCode 413
```

### `test/e2e/move-copy.test.mjs`

```
describe('Move — POST /object/move')
  it('moves object to new path')
    given: object 'old/path.jpg' in 'avatars'
    when: POST /storage/v1/object/move
          body { bucketId: 'avatars',
                 sourceKey: 'old/path.jpg',
                 destinationKey: 'new/path.jpg' }
    then: statusCode 200
    then: body.message 'Successfully moved'
    then: body has Id and Key='avatars/new/path.jpg'

  it('returns 404 for non-existent source')
    when: POST /storage/v1/object/move
          body { bucketId: 'avatars',
                 sourceKey: 'ghost.jpg',
                 destinationKey: 'new.jpg' }
    then: statusCode 404
    then: body.message 'Object not found'

  it('returns 409 if destination exists')
    given: objects at 'a.jpg' and 'b.jpg'
    when: POST /storage/v1/object/move
          body { bucketId: 'avatars',
                 sourceKey: 'a.jpg',
                 destinationKey: 'b.jpg' }
    then: statusCode 409
    then: body.message contains
          'already exists at destination'

  it('moves across buckets')
    given: object 'file.jpg' in 'source-bucket'
           bucket 'dest-bucket' exists
    when: POST /storage/v1/object/move
          body { bucketId: 'source-bucket',
                 sourceKey: 'file.jpg',
                 destinationKey: 'file.jpg',
                 destinationBucket: 'dest-bucket' }
    then: statusCode 200

describe('Copy — POST /object/copy')
  it('copies object to new path')
    given: object 'original.jpg' in 'avatars'
    when: POST /storage/v1/object/copy
          body { bucketId: 'avatars',
                 sourceKey: 'original.jpg',
                 destinationKey: 'copy.jpg' }
    then: statusCode 200
    then: body has Id and Key='avatars/copy.jpg'

  it('returns 404 for non-existent source')
    when: POST /storage/v1/object/copy
          body { bucketId: 'avatars',
                 sourceKey: 'ghost.jpg',
                 destinationKey: 'copy.jpg' }
    then: statusCode 404

  it('returns 409 if destination exists')
    given: objects at 'a.jpg' and 'b.jpg'
    when: POST /storage/v1/object/copy
          body { bucketId: 'avatars',
                 sourceKey: 'a.jpg',
                 destinationKey: 'b.jpg' }
    then: statusCode 409

  it('copies across buckets')
    given: object 'file.jpg' in 'source-bucket'
    when: POST /storage/v1/object/copy
          body { bucketId: 'source-bucket',
                 sourceKey: 'file.jpg',
                 destinationKey: 'file.jpg',
                 destinationBucket: 'dest-bucket' }
    then: statusCode 200
```

### `test/e2e/info-head.test.mjs`

```
describe('Object Info — GET /object/info/')
  it('returns JSON metadata for authenticated path')
    given: object 'profile.jpg' in 'avatars'
    when: GET /storage/v1/object/info/authenticated/
               avatars/profile.jpg
          authorization: Bearer <jwt>
    then: statusCode 200
    then: body has id, name, size, content_type,
          created_at, updated_at

  it('returns JSON metadata for public path')
    given: public bucket 'public-imgs' with
           object 'photo.jpg'
    when: GET /storage/v1/object/info/public/
               public-imgs/photo.jpg
    then: statusCode 200

  it('returns 404 for non-existent object')
    when: GET /storage/v1/object/info/authenticated/
               avatars/ghost.jpg
    then: statusCode 404

  describe('HEAD requests')
    it('returns metadata as HTTP headers')
      given: object 'profile.jpg' in 'avatars'
      when: HEAD /storage/v1/object/
                  avatars/profile.jpg
      then: statusCode 200
      then: headers include Content-Type,
            Content-Length, ETag

    it('HEAD works on /authenticated/ path')
      when: HEAD /storage/v1/object/authenticated/
                  avatars/profile.jpg
      then: statusCode 200

    it('HEAD works on /public/ path for public bucket')
      given: public bucket 'public-imgs'
      when: HEAD /storage/v1/object/public/
                  public-imgs/photo.jpg
      then: statusCode 200

    it('HEAD returns 404 for missing object')
      when: HEAD /storage/v1/object/
                  avatars/ghost.jpg
      then: statusCode 404
```

### `test/e2e/trigger.test.mjs`

```
describe('S3 Event Trigger')
  it('ObjectCreated inserts metadata row')
    given: S3 ObjectCreated event for key
           'avatars/user-id/uuid.jpg'
    when: trigger handler processes event
    then: _storage_objects has row with matching
          bucket_id, key, name (from
          x-amz-meta-original-name), content_type
          (from HeadObject)

  it('ObjectCreated upserts for existing path')
    given: metadata row already exists for path
    when: trigger handler processes ObjectCreated
    then: row is updated (size_bytes, updated_at)
          not duplicated

  it('ObjectRemoved deletes metadata row')
    given: metadata row exists for key
    when: trigger handler processes ObjectRemoved
    then: _storage_objects row is deleted

  it('handles URL-encoded S3 key')
    given: S3 event key is URL-encoded
           'avatars/user-id/uuid+name.jpg'
    when: trigger handler processes event
    then: key is decoded with decodeURIComponent
```

### `test/e2e/authorization.test.mjs`

```
describe('Cedar Authorization')
  it('upload denied without Cedar permission')
    given: Cedar policy denies storage.upload
    when: POST /storage/v1/object/avatars/file.jpg
          role: authenticated
    then: statusCode 403
    then: body.message 'Access denied'

  it('download denied without Cedar permission')
    given: Cedar policy denies storage.download
    when: GET /storage/v1/object/avatars/file.jpg
          role: authenticated
    then: statusCode 403

  it('delete denied without Cedar permission')
    given: Cedar policy denies storage.delete
    when: DELETE /storage/v1/object/avatars
          body { prefixes: ['file.jpg'] }
    then: statusCode 403

  it('list denied without Cedar permission')
    given: Cedar policy denies storage.list
    when: POST /storage/v1/object/list/avatars
          body { prefix: '' }
    then: statusCode 403

  it('move denied without Cedar permission')
    given: Cedar policy denies storage.move
    when: POST /storage/v1/object/move
          body { bucketId: 'avatars',
                 sourceKey: 'a.jpg',
                 destinationKey: 'b.jpg' }
    then: statusCode 403

  it('service_role bypasses Cedar checks')
    given: service_role user, no Cedar allow policy
    when: POST /storage/v1/object/avatars/file.jpg
    then: statusCode 200 (upload succeeds)

  it('public bucket download bypasses Cedar')
    given: public bucket, no Cedar allow policy
    when: GET /storage/v1/object/public/
               public-imgs/photo.jpg
    then: statusCode 302 (download succeeds)
```

## Notes

- Tests use Node.js built-in test runner (`node:test`
  and `node:assert`).
- Each test file should be independently runnable.
- Tests that require pre-existing data (buckets,
  objects) should set that up in `before`/`beforeEach`
  hooks by calling the handler directly — not by
  hitting a database.
- The trigger tests (`trigger.test.mjs`) call the
  trigger handler directly with mock S3 event records,
  not the storage API handler.
- Authorization tests need a way to inject Cedar
  policy evaluation. The test helper should support
  passing a `cedarEvaluator` option to
  `createStorage()` or provide a mock that can be
  configured per test.
- For upload tests, construct a minimal binary body
  (e.g., `Buffer.from('test file content')`) with
  appropriate Content-Type header.

## Acceptance Criteria

- All test files compile with no syntax errors.
- `npm run test:e2e` runs all tests.
- Every test fails with a clear assertion message
  (e.g., "expected 200, got 501").
- No test passes — all are red.
- No test throws an unhandled exception or times out.

## Conflict Criteria

- If any test that is expected to fail instead passes,
  first diagnose why by following the "Unexpected test
  results" steps: investigate the code path, verify
  the assertion targets the right behavior, and
  attempt to rewrite the test to isolate the intended
  path. Only escalate if you cannot construct a
  well-formed test that targets the desired behavior.
