import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { createTestHandler, buildEvent, buildAnonEvent, parseBody } from './helpers.mjs';

describe('Download — GET /object/:bucket/*', () => {
  let handler;

  before(() => {
    ({ handler } = createTestHandler());
  });

  it('returns 302 redirect for authenticated download', async () => {
    // Setup: create bucket and object
    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'avatars' },
    }));
    await handler(buildEvent({
      method: 'POST',
      path: '/object/avatars/profile.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('test file'),
    }));

    const event = buildEvent({
      method: 'GET',
      path: '/object/avatars/profile.jpg',
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 302, `expected 302, got ${res.statusCode}`);
    assert.ok(res.headers, 'expected response to have headers');
    const location = res.headers.Location || res.headers.location;
    assert.ok(location, 'expected Location header');
    assert.ok(location.includes('X-Amz-Signature') || location.includes('Signature'),
      'expected Location to be a presigned S3 URL');
  });

  it('authenticated path works via /authenticated/', async () => {
    const event = buildEvent({
      method: 'GET',
      path: '/object/authenticated/avatars/profile.jpg',
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 302, `expected 302, got ${res.statusCode}`);
  });

  it('sets content-disposition with ?download param', async () => {
    const event = buildEvent({
      method: 'GET',
      path: '/object/avatars/profile.jpg',
      query: { download: '' },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 302, `expected 302, got ${res.statusCode}`);
    const location = res.headers?.Location || res.headers?.location || '';
    assert.ok(
      location.includes('response-content-disposition'),
      'expected presigned URL to include response-content-disposition',
    );
  });

  it('sets custom filename with ?download=name', async () => {
    const event = buildEvent({
      method: 'GET',
      path: '/object/avatars/profile.jpg',
      query: { download: 'my-photo.jpg' },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 302, `expected 302, got ${res.statusCode}`);
    const location = res.headers?.Location || res.headers?.location || '';
    assert.ok(
      location.includes('my-photo.jpg'),
      'expected presigned URL to include custom filename',
    );
  });

  it('returns 404 for non-existent bucket', async () => {
    const event = buildEvent({
      method: 'GET',
      path: '/object/ghost/file.jpg',
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 404, `expected 404, got ${res.statusCode}`);
    const body = parseBody(res);
    assert.equal(body.message, 'Bucket not found');
  });

  it('returns 404 for non-existent object', async () => {
    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'avatars-dl' },
    }));

    const event = buildEvent({
      method: 'GET',
      path: '/object/avatars-dl/missing.jpg',
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 404, `expected 404, got ${res.statusCode}`);
    const body = parseBody(res);
    assert.equal(body.message, 'Object not found');
  });

  describe('Public download', () => {
    it('succeeds without auth for public bucket', async () => {
      // Setup: create public bucket and object
      await handler(buildEvent({
        method: 'POST',
        path: '/bucket',
        body: { name: 'public-imgs', public: true },
      }));
      await handler(buildEvent({
        method: 'POST',
        path: '/object/public-imgs/photo.jpg',
        headers: { 'content-type': 'image/jpeg' },
        body: Buffer.from('test'),
      }));

      const event = buildAnonEvent({
        method: 'GET',
        path: '/object/public/public-imgs/photo.jpg',
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 302, `expected 302, got ${res.statusCode}`);
    });

    it('returns 404 for non-public bucket', async () => {
      await handler(buildEvent({
        method: 'POST',
        path: '/bucket',
        body: { name: 'private-docs', public: false },
      }));

      const event = buildAnonEvent({
        method: 'GET',
        path: '/object/public/private-docs/doc.pdf',
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 404, `expected 404, got ${res.statusCode}`);
    });

    it('returns 404 for missing object in public bucket', async () => {
      await handler(buildEvent({
        method: 'POST',
        path: '/bucket',
        body: { name: 'public-imgs-miss', public: true },
      }));

      const event = buildAnonEvent({
        method: 'GET',
        path: '/object/public/public-imgs-miss/ghost.jpg',
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 404, `expected 404, got ${res.statusCode}`);
    });
  });
});
