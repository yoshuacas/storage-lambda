import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { createTestHandler, buildEvent, buildServiceEvent, buildAnonEvent, parseBody } from './helpers.mjs';

describe('Cedar Authorization', () => {
  let denyHandler;
  let allowHandler;

  before(async () => {
    // Create handler with Cedar evaluator that always denies
    const denyStorage = createTestHandler({
      cedarEvaluator: () => ({ allowed: false }),
    });
    denyHandler = denyStorage.handler;

    // Create handler with Cedar evaluator that always allows
    // (used for service_role and public bucket tests)
    const allowStorage = createTestHandler({
      cedarEvaluator: () => ({ allowed: true }),
    });
    allowHandler = allowStorage.handler;

    // Setup buckets and objects for the allow handler
    await allowHandler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'avatars' },
    }));
    await allowHandler(buildEvent({
      method: 'POST',
      path: '/object/avatars/file.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('test'),
    }));
    await allowHandler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'public-imgs', public: true },
    }));
    await allowHandler(buildEvent({
      method: 'POST',
      path: '/object/public-imgs/photo.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('test'),
    }));

    // Setup same buckets for deny handler
    // (Bucket CRUD is typically service-level, may not require Cedar)
    await denyHandler(buildServiceEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'avatars' },
    }));
    await denyHandler(buildServiceEvent({
      method: 'POST',
      path: '/object/avatars/file.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('test'),
    }));
  });

  it('upload denied without Cedar permission', async () => {
    const event = buildEvent({
      method: 'POST',
      path: '/object/avatars/file.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('test'),
    });
    const res = await denyHandler(event);
    assert.equal(res.statusCode, 403, `expected 403, got ${res.statusCode}`);
    const body = parseBody(res);
    assert.equal(body.message, 'Access denied');
  });

  it('download denied without Cedar permission', async () => {
    const event = buildEvent({
      method: 'GET',
      path: '/object/avatars/file.jpg',
    });
    const res = await denyHandler(event);
    assert.equal(res.statusCode, 403, `expected 403, got ${res.statusCode}`);
  });

  it('delete denied without Cedar permission', async () => {
    const event = buildEvent({
      method: 'DELETE',
      path: '/object/avatars',
      body: { prefixes: ['file.jpg'] },
    });
    const res = await denyHandler(event);
    assert.equal(res.statusCode, 403, `expected 403, got ${res.statusCode}`);
  });

  it('list denied without Cedar permission', async () => {
    const event = buildEvent({
      method: 'POST',
      path: '/object/list/avatars',
      body: { prefix: '' },
    });
    const res = await denyHandler(event);
    assert.equal(res.statusCode, 403, `expected 403, got ${res.statusCode}`);
  });

  it('move denied without Cedar permission', async () => {
    const event = buildEvent({
      method: 'POST',
      path: '/object/move',
      body: {
        bucketId: 'avatars',
        sourceKey: 'a.jpg',
        destinationKey: 'b.jpg',
      },
    });
    const res = await denyHandler(event);
    assert.equal(res.statusCode, 403, `expected 403, got ${res.statusCode}`);
  });

  it('service_role bypasses Cedar checks', async () => {
    const event = buildServiceEvent({
      method: 'POST',
      path: '/object/avatars/file.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('service upload'),
    });
    const res = await denyHandler(event);
    assert.equal(res.statusCode, 200, `expected 200 (service_role bypass), got ${res.statusCode}`);
  });

  it('public bucket download bypasses Cedar', async () => {
    // Setup public bucket in deny handler
    await denyHandler(buildServiceEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'public-imgs', public: true },
    }));
    await denyHandler(buildServiceEvent({
      method: 'POST',
      path: '/object/public-imgs/photo.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('test'),
    }));

    const event = buildAnonEvent({
      method: 'GET',
      path: '/object/public/public-imgs/photo.jpg',
    });
    const res = await denyHandler(event);
    assert.equal(res.statusCode, 302, `expected 302 (public bypass), got ${res.statusCode}`);
  });
});
