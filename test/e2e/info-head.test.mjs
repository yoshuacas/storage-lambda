import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { createTestHandler, buildEvent, buildAnonEvent, parseBody } from './helpers.mjs';

describe('Object Info — GET /object/info/', () => {
  let handler;

  before(async () => {
    ({ handler } = createTestHandler());

    // Setup: create buckets and objects
    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'avatars' },
    }));
    await handler(buildEvent({
      method: 'POST',
      path: '/object/avatars/profile.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('profile content'),
    }));

    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'public-imgs', public: true },
    }));
    await handler(buildEvent({
      method: 'POST',
      path: '/object/public-imgs/photo.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('public photo'),
    }));
  });

  it('returns JSON metadata for authenticated path', async () => {
    const event = buildEvent({
      method: 'GET',
      path: '/object/info/authenticated/avatars/profile.jpg',
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
    const body = parseBody(res);
    assert.ok(body.id, 'expected body to have id');
    assert.ok(body.name, 'expected body to have name');
    assert.ok('size' in body, 'expected body to have size');
    assert.ok(body.content_type, 'expected body to have content_type');
    assert.ok(body.created_at, 'expected body to have created_at');
    assert.ok(body.updated_at, 'expected body to have updated_at');
  });

  it('returns JSON metadata for public path', async () => {
    const event = buildAnonEvent({
      method: 'GET',
      path: '/object/info/public/public-imgs/photo.jpg',
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
  });

  it('returns 404 for non-existent object', async () => {
    const event = buildEvent({
      method: 'GET',
      path: '/object/info/authenticated/avatars/ghost.jpg',
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 404, `expected 404, got ${res.statusCode}`);
  });

  describe('HEAD requests', () => {
    it('returns metadata as HTTP headers', async () => {
      const event = buildEvent({
        method: 'HEAD',
        path: '/object/avatars/profile.jpg',
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
      assert.ok(res.headers, 'expected response to have headers');
      const headers = Object.fromEntries(
        Object.entries(res.headers).map(([k, v]) => [k.toLowerCase(), v]),
      );
      assert.ok(headers['content-type'], 'expected Content-Type header');
      assert.ok(headers['content-length'], 'expected Content-Length header');
      assert.ok(headers['etag'], 'expected ETag header');
    });

    it('HEAD works on /authenticated/ path', async () => {
      const event = buildEvent({
        method: 'HEAD',
        path: '/object/authenticated/avatars/profile.jpg',
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
    });

    it('HEAD works on /public/ path for public bucket', async () => {
      const event = buildAnonEvent({
        method: 'HEAD',
        path: '/object/public/public-imgs/photo.jpg',
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
    });

    it('HEAD returns 404 for missing object', async () => {
      const event = buildEvent({
        method: 'HEAD',
        path: '/object/avatars/ghost.jpg',
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 404, `expected 404, got ${res.statusCode}`);
    });
  });
});
