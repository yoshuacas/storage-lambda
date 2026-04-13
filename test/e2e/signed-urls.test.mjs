import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { createTestHandler, buildEvent, parseBody } from './helpers.mjs';

describe('Signed URLs', () => {
  let handler;

  before(async () => {
    ({ handler } = createTestHandler());

    // Setup: create bucket and objects
    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'avatars' },
    }));
    for (const name of ['profile.jpg', 'a.jpg', 'b.jpg']) {
      await handler(buildEvent({
        method: 'POST',
        path: `/object/avatars/${name}`,
        headers: { 'content-type': 'image/jpeg' },
        body: Buffer.from(`content of ${name}`),
      }));
    }
  });

  describe('POST /object/sign/:bucket/*path — Single signed download URL', () => {
    it('returns signed URL with token', async () => {
      const event = buildEvent({
        method: 'POST',
        path: '/object/sign/avatars/profile.jpg',
        body: { expiresIn: 3600 },
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
      const body = parseBody(res);
      assert.ok(body.signedURL, 'expected body to have signedURL');
      assert.ok(
        body.signedURL.includes('/storage/v1/object/sign/avatars/profile.jpg'),
        `expected signedURL to include path, got: ${body.signedURL}`,
      );
      assert.ok(
        body.signedURL.includes('token='),
        'expected signedURL to include token parameter',
      );
    });

    it('returns 404 for non-existent object', async () => {
      const event = buildEvent({
        method: 'POST',
        path: '/object/sign/avatars/ghost.jpg',
        body: { expiresIn: 3600 },
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 404, `expected 404, got ${res.statusCode}`);
    });

    it('returns 400 for invalid expiresIn', async () => {
      const event = buildEvent({
        method: 'POST',
        path: '/object/sign/avatars/profile.jpg',
        body: { expiresIn: 0 },
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 400, `expected 400, got ${res.statusCode}`);
      const body = parseBody(res);
      assert.equal(body.message, 'expiresIn must be a positive integer');
    });

    it('returns 400 for missing expiresIn', async () => {
      const event = buildEvent({
        method: 'POST',
        path: '/object/sign/avatars/profile.jpg',
        body: {},
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 400, `expected 400, got ${res.statusCode}`);
    });
  });

  describe('POST /object/sign/:bucket — Batch signed download URLs', () => {
    it('returns array of signed URL objects', async () => {
      const event = buildEvent({
        method: 'POST',
        path: '/object/sign/avatars',
        body: { paths: ['a.jpg', 'b.jpg'], expiresIn: 3600 },
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
      const body = parseBody(res);
      assert.ok(Array.isArray(body), 'expected body to be an array');
      assert.equal(body.length, 2, `expected 2 items, got ${body.length}`);
      for (const item of body) {
        assert.ok('path' in item, 'expected item to have path');
        assert.ok('signedURL' in item, 'expected item to have signedURL');
        assert.equal(item.error, null, 'expected error to be null');
      }
    });

    it('returns error for missing objects', async () => {
      const event = buildEvent({
        method: 'POST',
        path: '/object/sign/avatars',
        body: { paths: ['a.jpg', 'ghost.jpg'], expiresIn: 3600 },
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
      const body = parseBody(res);
      assert.ok(Array.isArray(body), 'expected body to be an array');

      // First item (exists) should have signedURL
      assert.ok(typeof body[0].signedURL === 'string', 'expected body[0].signedURL to be a string');
      assert.equal(body[0].error, null, 'expected body[0].error to be null');

      // Second item (missing) should have error
      assert.equal(body[1].signedURL, null, 'expected body[1].signedURL to be null');
      assert.equal(body[1].error, 'Object not found', 'expected body[1].error to be "Object not found"');
    });
  });

  describe('POST /object/upload/sign/:bucket/*path — Create signed upload URL', () => {
    it('returns url and token', async () => {
      const event = buildEvent({
        method: 'POST',
        path: '/object/upload/sign/avatars/large.mp4',
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
      const body = parseBody(res);
      assert.ok(typeof body.url === 'string', 'expected body.url to be a string');
      assert.ok(typeof body.token === 'string', 'expected body.token to be a string');
      assert.ok(
        body.url.includes('/storage/v1/object/upload/sign/avatars/large.mp4'),
        `expected url to include path, got: ${body.url}`,
      );
      assert.ok(
        body.url.includes('token='),
        'expected url to include token parameter',
      );
    });

    it('returns 404 for non-existent bucket', async () => {
      const event = buildEvent({
        method: 'POST',
        path: '/object/upload/sign/ghost/file.mp4',
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 404, `expected 404, got ${res.statusCode}`);
    });
  });

  describe('PUT /object/upload/sign/:bucket/*path ?token= — Upload via signed URL', () => {
    it('uploads successfully with valid token', async () => {
      // First create a signed upload URL
      const signRes = await handler(buildEvent({
        method: 'POST',
        path: '/object/upload/sign/avatars/large.mp4',
      }));
      const { token } = parseBody(signRes);

      const event = buildEvent({
        method: 'PUT',
        path: '/object/upload/sign/avatars/large.mp4',
        query: { token },
        headers: { 'content-type': 'video/mp4' },
        body: Buffer.from('video content'),
      });
      // Remove auth header — signed upload doesn't need it
      delete event.headers.authorization;
      const res = await handler(event);
      assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
      const body = parseBody(res);
      assert.equal(body.Key, 'avatars/large.mp4');
    });

    it('rejects expired token', async () => {
      const event = buildEvent({
        method: 'PUT',
        path: '/object/upload/sign/avatars/large.mp4',
        query: { token: 'expired-token-value' },
        headers: { 'content-type': 'video/mp4' },
        body: Buffer.from('content'),
      });
      delete event.headers.authorization;
      const res = await handler(event);
      assert.equal(res.statusCode, 401, `expected 401, got ${res.statusCode}`);
      const body = parseBody(res);
      assert.equal(body.message, 'Invalid or expired token');
    });

    it('rejects token with wrong path', async () => {
      // Create token for path a.mp4
      const signRes = await handler(buildEvent({
        method: 'POST',
        path: '/object/upload/sign/avatars/a.mp4',
      }));
      const { token } = parseBody(signRes);

      // Try to use it for path b.mp4
      const event = buildEvent({
        method: 'PUT',
        path: '/object/upload/sign/avatars/b.mp4',
        query: { token },
        headers: { 'content-type': 'video/mp4' },
        body: Buffer.from('content'),
      });
      delete event.headers.authorization;
      const res = await handler(event);
      assert.equal(res.statusCode, 403, `expected 403, got ${res.statusCode}`);
      const body = parseBody(res);
      assert.equal(body.message, 'Token path mismatch');
    });

    it('respects x-upsert from signed upload token', async () => {
      // Upload initial object
      await handler(buildEvent({
        method: 'POST',
        path: '/object/avatars/file.mp4',
        headers: { 'content-type': 'video/mp4' },
        body: Buffer.from('original'),
      }));

      // Create signed upload URL with x-upsert
      const signRes = await handler(buildEvent({
        method: 'POST',
        path: '/object/upload/sign/avatars/file.mp4',
        headers: { 'x-upsert': 'true' },
      }));
      const { token } = parseBody(signRes);

      const event = buildEvent({
        method: 'PUT',
        path: '/object/upload/sign/avatars/file.mp4',
        query: { token },
        headers: { 'content-type': 'video/mp4' },
        body: Buffer.from('updated'),
      });
      delete event.headers.authorization;
      const res = await handler(event);
      assert.equal(res.statusCode, 200, `expected 200 (upsert), got ${res.statusCode}`);
    });

    it('validates bucket constraints via signed upload', async () => {
      await handler(buildEvent({
        method: 'POST',
        path: '/bucket',
        body: { name: 'limited-sign', file_size_limit: 100 },
      }));

      const signRes = await handler(buildEvent({
        method: 'POST',
        path: '/object/upload/sign/limited-sign/big.mp4',
      }));
      const { token } = parseBody(signRes);

      const event = buildEvent({
        method: 'PUT',
        path: '/object/upload/sign/limited-sign/big.mp4',
        query: { token },
        headers: {
          'content-type': 'video/mp4',
          'content-length': '500',
        },
        body: Buffer.alloc(500, 'x'),
      });
      delete event.headers.authorization;
      const res = await handler(event);
      assert.equal(res.statusCode, 413, `expected 413, got ${res.statusCode}`);
    });
  });
});
