import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { createTestHandler, buildEvent, parseBody } from './helpers.mjs';

describe('Delete — DELETE /object/:bucket', () => {
  let handler;

  before(() => {
    ({ handler } = createTestHandler());
  });

  it('deletes objects and returns metadata', async () => {
    // Setup: create bucket and objects
    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'avatars' },
    }));
    await handler(buildEvent({
      method: 'POST',
      path: '/object/avatars/a.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('file a'),
    }));
    await handler(buildEvent({
      method: 'POST',
      path: '/object/avatars/b.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('file b'),
    }));

    const event = buildEvent({
      method: 'DELETE',
      path: '/object/avatars',
      body: { prefixes: ['a.jpg', 'b.jpg'] },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
    const body = parseBody(res);
    assert.ok(Array.isArray(body), 'expected body to be an array');
    assert.ok(body.length >= 1, 'expected at least one deleted object');
    for (const item of body) {
      assert.ok(item.name, 'expected each item to have name');
      assert.ok(item.bucket_id, 'expected each item to have bucket_id');
      assert.ok(item.id, 'expected each item to have id');
    }
  });

  it('returns 404 for non-existent bucket', async () => {
    const event = buildEvent({
      method: 'DELETE',
      path: '/object/ghost',
      body: { prefixes: ['a.jpg'] },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 404, `expected 404, got ${res.statusCode}`);
  });

  it('returns 400 for empty prefixes', async () => {
    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'avatars-del-empty' },
    }));

    const event = buildEvent({
      method: 'DELETE',
      path: '/object/avatars-del-empty',
      body: { prefixes: [] },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 400, `expected 400, got ${res.statusCode}`);
    const body = parseBody(res);
    assert.equal(body.message, 'prefixes must be a non-empty array');
  });

  it('returns 400 for missing prefixes field', async () => {
    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'avatars-del-missing' },
    }));

    const event = buildEvent({
      method: 'DELETE',
      path: '/object/avatars-del-missing',
      body: {},
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 400, `expected 400, got ${res.statusCode}`);
  });
});
