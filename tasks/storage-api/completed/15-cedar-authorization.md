# Task 15: Cedar Authorization

Agent: implementer
Design: docs/design/storage-api.md
Depends on: Task 02

## Objective

Integrate Cedar policy evaluation into all protected
endpoints.

## Target Tests

From `test/e2e/authorization.test.mjs`:
- upload denied without Cedar permission
- download denied without Cedar permission
- delete denied without Cedar permission
- list denied without Cedar permission
- move denied without Cedar permission
- service_role bypasses Cedar checks
- public bucket download bypasses Cedar

## Implementation

### `src/shared/auth.mjs` (extend)

Replace the placeholder `authorize()` from Task 02
with real Cedar policy evaluation.

**`authorize({ user, action, resource,
cedarEvaluator })`:**

1. If `user.role === 'service_role'` → return
   (permitted, no policy check).
2. Build Cedar request:
   - Principal: `PgrestLambda::User::"{userId}"`
     or `PgrestLambda::Role::"{role}"` depending
     on whether userId is present.
   - Action: `PgrestLambda::Action::"{action}"`
     where action is one of: `storage.upload`,
     `storage.download`, `storage.delete`,
     `storage.list`, `storage.move`.
   - Resource: `PgrestLambda::StorageBucket::"{id}"`
     or `PgrestLambda::StorageObject::"{bucket}/{path}"`
     depending on resource type.
3. Evaluate via `cedarEvaluator(request)`.
4. If denied → throw `forbidden('Access denied')`.

The `cedarEvaluator` is a function passed via the
storage config (from `createStorage()` options). This
allows tests to inject a mock evaluator.

### Cedar action mapping

| Operation | Cedar Action | Resource Type |
|-----------|-------------|---------------|
| Upload | `storage.upload` | `StorageBucket` |
| Download (auth) | `storage.download` | `StorageObject` |
| Download (public) | No check | — |
| Delete | `storage.delete` | `StorageObject` |
| List | `storage.list` | `StorageBucket` |
| Move/Copy | `storage.move` | `StorageObject` |

### Integrate into handlers

Add `authorize()` calls to each handler:

- `upload.mjs`: after bucket validation, before S3
  put. Action: `storage.upload`, resource: bucket.
- `download.mjs`: after object lookup, before
  presigned URL. Action: `storage.download`, resource:
  object. Skip for `isPublic` downloads.
- `delete.mjs`: before S3 delete. Action:
  `storage.delete`, resource: each object.
- `list.mjs`: before query. Action: `storage.list`,
  resource: bucket.
- `move.mjs` / `copy.mjs`: after source lookup.
  Action: `storage.move`, resource: source object.
- `sign.mjs`: signed download → `storage.download`;
  signed upload → `storage.upload`.

### `createStorage()` config

Update `src/index.mjs` to accept an optional
`cedarEvaluator` in the config:

```javascript
const storage = createStorage({
  bucket: 'my-bucket',
  region: 'us-east-1',
  cedarEvaluator: async (request) => { ... },
});
```

If no evaluator is provided, all Cedar checks pass
(backward compatible).

## Test Requirements

Unit tests in `src/shared/auth.test.mjs`:
- service_role skips Cedar evaluation.
- Correct Cedar principal/action/resource construction.
- Denied evaluation throws forbidden error.

## Acceptance Criteria

- All authorization E2E tests pass.
- service_role bypasses all Cedar checks.
- Public bucket downloads bypass Cedar checks.
- Missing cedarEvaluator config defaults to permit.
- Existing tests still pass (handlers that don't
  configure Cedar continue to work).

## Conflict Criteria

- If all target tests already pass before any code
  changes are made, investigate whether the tests
  are true positives before marking the task complete.
