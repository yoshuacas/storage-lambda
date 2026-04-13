import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { createTestHandler, buildEvent, parseBody } from './helpers.mjs';

describe('Move — POST /object/move', () => {
  let handler;

  before(async () => {
    ({ handler } = createTestHandler());

    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'avatars' },
    }));
  });

  it('moves object to new path', async () => {
    await handler(buildEvent({
      method: 'POST',
      path: '/object/avatars/old/path.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('test'),
    }));

    const event = buildEvent({
      method: 'POST',
      path: '/object/move',
      body: {
        bucketId: 'avatars',
        sourceKey: 'old/path.jpg',
        destinationKey: 'new/path.jpg',
      },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
    const body = parseBody(res);
    assert.equal(body.message, 'Successfully moved');
    assert.ok(body.Id, 'expected body to have Id');
    assert.equal(body.Key, 'avatars/new/path.jpg');
  });

  it('returns 404 for non-existent source', async () => {
    const event = buildEvent({
      method: 'POST',
      path: '/object/move',
      body: {
        bucketId: 'avatars',
        sourceKey: 'ghost.jpg',
        destinationKey: 'new.jpg',
      },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 404, `expected 404, got ${res.statusCode}`);
    const body = parseBody(res);
    assert.equal(body.message, 'Object not found');
  });

  it('returns 409 if destination exists', async () => {
    await handler(buildEvent({
      method: 'POST',
      path: '/object/avatars/move-a.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('file a'),
    }));
    await handler(buildEvent({
      method: 'POST',
      path: '/object/avatars/move-b.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('file b'),
    }));

    const event = buildEvent({
      method: 'POST',
      path: '/object/move',
      body: {
        bucketId: 'avatars',
        sourceKey: 'move-a.jpg',
        destinationKey: 'move-b.jpg',
      },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 409, `expected 409, got ${res.statusCode}`);
    const body = parseBody(res);
    assert.ok(
      body.message.includes('already exists at destination'),
      `expected message about destination conflict, got: ${body.message}`,
    );
  });

  it('moves across buckets', async () => {
    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'source-bucket' },
    }));
    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'dest-bucket' },
    }));
    await handler(buildEvent({
      method: 'POST',
      path: '/object/source-bucket/file.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('cross bucket'),
    }));

    const event = buildEvent({
      method: 'POST',
      path: '/object/move',
      body: {
        bucketId: 'source-bucket',
        sourceKey: 'file.jpg',
        destinationKey: 'file.jpg',
        destinationBucket: 'dest-bucket',
      },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
  });
});

describe('Copy — POST /object/copy', () => {
  let handler;

  before(async () => {
    ({ handler } = createTestHandler());

    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'avatars' },
    }));
  });

  it('copies object to new path', async () => {
    await handler(buildEvent({
      method: 'POST',
      path: '/object/avatars/original.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('original'),
    }));

    const event = buildEvent({
      method: 'POST',
      path: '/object/copy',
      body: {
        bucketId: 'avatars',
        sourceKey: 'original.jpg',
        destinationKey: 'copy.jpg',
      },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
    const body = parseBody(res);
    assert.ok(body.Id, 'expected body to have Id');
    assert.equal(body.Key, 'avatars/copy.jpg');
  });

  it('returns 404 for non-existent source', async () => {
    const event = buildEvent({
      method: 'POST',
      path: '/object/copy',
      body: {
        bucketId: 'avatars',
        sourceKey: 'ghost.jpg',
        destinationKey: 'copy.jpg',
      },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 404, `expected 404, got ${res.statusCode}`);
  });

  it('returns 409 if destination exists', async () => {
    await handler(buildEvent({
      method: 'POST',
      path: '/object/avatars/copy-a.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('file a'),
    }));
    await handler(buildEvent({
      method: 'POST',
      path: '/object/avatars/copy-b.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('file b'),
    }));

    const event = buildEvent({
      method: 'POST',
      path: '/object/copy',
      body: {
        bucketId: 'avatars',
        sourceKey: 'copy-a.jpg',
        destinationKey: 'copy-b.jpg',
      },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 409, `expected 409, got ${res.statusCode}`);
  });

  it('copies across buckets', async () => {
    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'src-copy' },
    }));
    await handler(buildEvent({
      method: 'POST',
      path: '/bucket',
      body: { name: 'dst-copy' },
    }));
    await handler(buildEvent({
      method: 'POST',
      path: '/object/src-copy/file.jpg',
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from('cross bucket'),
    }));

    const event = buildEvent({
      method: 'POST',
      path: '/object/copy',
      body: {
        bucketId: 'src-copy',
        sourceKey: 'file.jpg',
        destinationKey: 'file.jpg',
        destinationBucket: 'dst-copy',
      },
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
  });
});
