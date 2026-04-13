import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { createTestHandler, buildEvent, parseBody } from './helpers.mjs';

describe('List — POST /object/list/:bucket', () => {
  let handler;

  before(async () => {
    ({ handler } = createTestHandler());

    // Setup: create bucket and objects
    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'avatars' },
    }));
    for (const name of [
      'folder/a.jpg', 'folder/b.jpg', 'other/c.jpg',
      'profile.jpg', 'banner.jpg',
    ]) {
      await handler(buildEvent({
        method: 'POST',
        path: `/object/avatars/${name}`,
        headers: { 'content-type': 'image/jpeg' },
        body: Buffer.from(`content of ${name}`),
      }));
    }
  });

  it('lists objects with prefix', async () => {
    const event = buildEvent({
      method: 'POST',
      path: '/object/list/avatars',
      body: { prefix: 'folder/' },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
    const body = parseBody(res);
    assert.ok(Array.isArray(body), 'expected body to be an array');
    const names = body.map((item) => item.name);
    assert.ok(names.includes('a.jpg'), 'expected results to include a.jpg');
    assert.ok(names.includes('b.jpg'), 'expected results to include b.jpg');
    assert.ok(!names.includes('c.jpg'), 'expected results to NOT include c.jpg');
  });

  it('paginates with limit and offset', async () => {
    const event = buildEvent({
      method: 'POST',
      path: '/object/list/avatars',
      body: { prefix: '', limit: 2, offset: 0 },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
    const body = parseBody(res);
    assert.equal(body.length, 2, `expected 2 items, got ${body.length}`);
  });

  it('sorts by name ascending', async () => {
    const event = buildEvent({
      method: 'POST',
      path: '/object/list/avatars',
      body: { sortBy: { column: 'name', order: 'asc' } },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
    const body = parseBody(res);
    const names = body.map((item) => item.name);
    const sorted = [...names].sort();
    assert.deepEqual(names, sorted, 'expected names sorted ascending');
  });

  it('sorts by created_at descending', async () => {
    const event = buildEvent({
      method: 'POST',
      path: '/object/list/avatars',
      body: { sortBy: { column: 'created_at', order: 'desc' } },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
    const body = parseBody(res);
    for (let i = 1; i < body.length; i++) {
      if (body[i].created_at != null && body[i - 1].created_at != null) {
        assert.ok(
          body[i - 1].created_at >= body[i].created_at,
          'expected created_at sorted descending',
        );
      }
    }
  });

  it('filters by search term', async () => {
    const event = buildEvent({
      method: 'POST',
      path: '/object/list/avatars',
      body: { prefix: '', search: 'profile' },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
    const body = parseBody(res);
    assert.ok(body.length >= 1, 'expected at least one result');
    const names = body.map((item) => item.name);
    assert.ok(names.every((n) => n.includes('profile')), 'expected all results to match "profile"');
  });

  it('returns folder entries with null metadata', async () => {
    const event = buildEvent({
      method: 'POST',
      path: '/object/list/avatars',
      body: { prefix: '' },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
    const body = parseBody(res);
    const folder = body.find((item) => item.name === 'folder');
    assert.ok(folder, 'expected to find folder entry');
    assert.equal(folder.id, null, 'expected folder id to be null');
    assert.equal(folder.metadata, null, 'expected folder metadata to be null');
    assert.equal(folder.updated_at, null, 'expected folder updated_at to be null');
    assert.equal(folder.created_at, null, 'expected folder created_at to be null');
    assert.equal(folder.last_accessed_at, null, 'expected folder last_accessed_at to be null');
  });

  it('returns object entries with metadata', async () => {
    const event = buildEvent({
      method: 'POST',
      path: '/object/list/avatars',
      body: { prefix: 'folder/' },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
    const body = parseBody(res);
    for (const entry of body) {
      assert.ok(entry.id, 'expected entry to have id');
      assert.ok(entry.name, 'expected entry to have name');
      assert.ok(entry.metadata, 'expected entry to have metadata');
      assert.ok('size' in entry.metadata, 'expected metadata to have size');
      assert.ok('mimetype' in entry.metadata, 'expected metadata to have mimetype');
      assert.ok('cacheControl' in entry.metadata, 'expected metadata to have cacheControl');
    }
  });

  it('returns 404 for non-existent bucket', async () => {
    const event = buildEvent({
      method: 'POST',
      path: '/object/list/ghost',
      body: { prefix: '' },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 404, `expected 404, got ${res.statusCode}`);
  });

  it('uses default limit 100 and offset 0', async () => {
    const event = buildEvent({
      method: 'POST',
      path: '/object/list/avatars',
      body: { prefix: '' },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
    const body = parseBody(res);
    assert.ok(body.length <= 100, `expected at most 100 items, got ${body.length}`);
  });
});
