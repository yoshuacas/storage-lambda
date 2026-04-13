import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { createTestHandler, buildEvent, parseBody } from './helpers.mjs';

describe('Upload — POST/PUT /object/:bucket/*', () => {
  let handler;

  before(() => {
    ({ handler } = createTestHandler());
  });

  it('uploads new object via POST', async () => {
    // Setup: create bucket
    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'avatars' },
    }));

    const event = buildEvent({
      method: 'POST',
      path: '/object/avatars/profile.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('test file content'),
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
    const body = parseBody(res);
    assert.ok(typeof body.Id === 'string', 'expected body.Id to be a string');
    assert.equal(body.Key, 'avatars/profile.jpg', 'expected Key to be avatars/profile.jpg');
  });

  it('upserts object via PUT', async () => {
    // Setup: create bucket and initial object
    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'avatars-put' },
    }));
    await handler(buildEvent({
      method: 'POST',
      path: '/object/avatars-put/profile.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('original content'),
    }));

    const event = buildEvent({
      method: 'PUT',
      path: '/object/avatars-put/profile.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('updated content'),
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
    const body = parseBody(res);
    assert.ok(body.Id, 'expected body to have Id');
    assert.ok(body.Key, 'expected body to have Key');
  });

  it('allows POST upsert with x-upsert header', async () => {
    // Setup: create bucket and initial object
    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'avatars-upsert' },
    }));
    await handler(buildEvent({
      method: 'POST',
      path: '/object/avatars-upsert/profile.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('original'),
    }));

    const event = buildEvent({
      method: 'POST',
      path: '/object/avatars-upsert/profile.jpg',
      headers: { 'content-type': 'image/jpeg', 'x-upsert': 'true' },
      body: Buffer.from('updated'),
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
  });

  it('rejects POST duplicate without x-upsert', async () => {
    // Setup: create bucket and initial object
    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'avatars-nodup' },
    }));
    await handler(buildEvent({
      method: 'POST',
      path: '/object/avatars-nodup/profile.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('original'),
    }));

    const event = buildEvent({
      method: 'POST',
      path: '/object/avatars-nodup/profile.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('duplicate'),
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 409, `expected 409, got ${res.statusCode}`);
    const body = parseBody(res);
    assert.ok(body.message.includes('already exists'), 'expected message to contain "already exists"');
  });

  it('returns 404 for non-existent bucket', async () => {
    const event = buildEvent({
      method: 'POST',
      path: '/object/ghost/file.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('test'),
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 404, `expected 404, got ${res.statusCode}`);
    const body = parseBody(res);
    assert.equal(body.message, 'Bucket not found');
  });

  it('uses UUID-based S3 key, not user filename', async () => {
    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'avatars-uuid' },
    }));

    const event = buildEvent({
      method: 'POST',
      path: '/object/avatars-uuid/profile.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('test'),
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
    // The internal S3 key should follow {bucket}/{userId}/{uuid}.jpg pattern
    // We verify by checking the response Key is the user-visible path,
    // not the internal UUID key
    const body = parseBody(res);
    assert.equal(body.Key, 'avatars-uuid/profile.jpg');
    // The actual S3 key (stored internally) should be different from the user path
    // This will be verified once the metadata store is implemented
    assert.ok(body.Id, 'expected Id (UUID) to be present');
    // Verify Id looks like a UUID
    assert.match(
      body.Id,
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      'expected Id to be a UUID',
    );
  });

  it('stores metadata row in _storage_objects', async () => {
    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'avatars-meta' },
    }));

    const uploadEvent = buildEvent({
      method: 'POST',
      path: '/object/avatars-meta/profile.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('test'),
    });
    const uploadRes = await handler(uploadEvent);
    assert.equal(uploadRes.statusCode, 200, `expected upload 200, got ${uploadRes.statusCode}`);

    // Verify metadata exists by listing objects
    const listEvent = buildEvent({
      method: 'POST',
      path: '/object/list/avatars-meta',
      body: { prefix: '' },
    });
    const listRes = await handler(listEvent);
    assert.equal(listRes.statusCode, 200, `expected list 200, got ${listRes.statusCode}`);
    const items = parseBody(listRes);
    assert.ok(Array.isArray(items), 'expected list response to be an array');
    const found = items.find((item) => item.name === 'profile.jpg');
    assert.ok(found, 'expected to find profile.jpg in list results');
  });

  it('returns 413 if file exceeds bucket size limit', async () => {
    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'limited-upload', file_size_limit: 1000 },
    }));

    const event = buildEvent({
      method: 'POST',
      path: '/object/limited-upload/big.jpg',
      headers: {
        'content-type': 'image/jpeg',
        'content-length': '2000',
      },
      body: Buffer.alloc(2000, 'x'),
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 413, `expected 413, got ${res.statusCode}`);
    const body = parseBody(res);
    assert.equal(
      body.message,
      'File size exceeds bucket limit of 1000 bytes',
    );
  });

  it('returns 415 if MIME type not allowed', async () => {
    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'images-only', allowed_mime_types: ['image/jpeg'] },
    }));

    const event = buildEvent({
      method: 'POST',
      path: '/object/images-only/file.png',
      headers: { 'content-type': 'image/png' },
      body: Buffer.from('png data'),
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 415, `expected 415, got ${res.statusCode}`);
    const body = parseBody(res);
    assert.ok(
      body.message.includes('not allowed') && body.message.includes('image/jpeg'),
      `expected message about disallowed type, got: ${body.message}`,
    );
  });
});
