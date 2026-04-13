import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestHandler, buildEvent, parseBody } from './helpers.mjs';

describe('Bucket CRUD', () => {
  let handler;
  let pool;

  before(() => {
    ({ handler, pool } = createTestHandler());
  });

  after(async () => {
    await pool.end();
  });

  describe('POST /bucket — Create', () => {
    it('creates bucket with name only', async () => {
      const event = buildEvent({
        method: 'POST',
        path: '/bucket',
        body: { name: 'test-bucket' },
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
      const body = parseBody(res);
      assert.equal(body.name, 'test-bucket', 'expected body.name to be test-bucket');
    });

    it('creates bucket with all options', async () => {
      const event = buildEvent({
        method: 'POST',
        path: '/bucket',
        body: {
          name: 'media',
          id: 'media',
          public: true,
          file_size_limit: 5242880,
          allowed_mime_types: ['image/jpeg'],
        },
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
      const body = parseBody(res);
      assert.equal(body.name, 'media', 'expected body.name to be media');
    });

    it('rejects invalid bucket name', async () => {
      const event = buildEvent({
        method: 'POST',
        path: '/bucket',
        body: { name: 'A' },
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 400, `expected 400, got ${res.statusCode}`);
      const body = parseBody(res);
      assert.ok(body.message, 'expected body.message to describe bucket name rules');
    });

    it('rejects duplicate bucket id', async () => {
      // Create bucket first
      const createEvent = buildEvent({
        method: 'POST',
        path: '/bucket',
        body: { name: 'dupes' },
      });
      await handler(createEvent);

      // Try to create again
      const dupeEvent = buildEvent({
        method: 'POST',
        path: '/bucket',
        body: { name: 'dupes' },
      });
      const res = await handler(dupeEvent);
      assert.equal(res.statusCode, 409, `expected 409, got ${res.statusCode}`);
      const body = parseBody(res);
      assert.equal(body.message, 'Bucket already exists');
    });
  });

  describe('GET /bucket — List', () => {
    it('lists all buckets', async () => {
      // Create two buckets first
      await handler(buildEvent({
        method: 'POST',
        path: '/bucket',
        body: { name: 'list-a' },
      }));
      await handler(buildEvent({
        method: 'POST',
        path: '/bucket',
        body: { name: 'list-b' },
      }));

      const event = buildEvent({ method: 'GET', path: '/bucket' });
      const res = await handler(event);
      assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
      const body = parseBody(res);
      assert.ok(Array.isArray(body), 'expected body to be an array');
      assert.ok(body.length >= 2, `expected at least 2 buckets, got ${body.length}`);
    });
  });

  describe('GET /bucket/:id — Get', () => {
    it('returns single bucket', async () => {
      await handler(buildEvent({
        method: 'POST',
        path: '/bucket',
        body: { name: 'avatars' },
      }));

      const event = buildEvent({ method: 'GET', path: '/bucket/avatars' });
      const res = await handler(event);
      assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
      const body = parseBody(res);
      assert.equal(body.id, 'avatars', 'expected body.id to be avatars');
    });

    it('returns 404 for missing bucket', async () => {
      const event = buildEvent({ method: 'GET', path: '/bucket/ghost' });
      const res = await handler(event);
      assert.equal(res.statusCode, 404, `expected 404, got ${res.statusCode}`);
    });
  });

  describe('PUT /bucket/:id — Update', () => {
    it('updates bucket settings', async () => {
      await handler(buildEvent({
        method: 'POST',
        path: '/bucket',
        body: { name: 'avatars-update', public: false },
      }));

      const event = buildEvent({
        method: 'PUT',
        path: '/bucket/avatars-update',
        body: { public: true },
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
      const body = parseBody(res);
      assert.equal(body.message, 'Successfully updated');
    });

    it('removes limit with null', async () => {
      await handler(buildEvent({
        method: 'POST',
        path: '/bucket',
        body: { name: 'limited', file_size_limit: 5000 },
      }));

      const event = buildEvent({
        method: 'PUT',
        path: '/bucket/limited',
        body: { file_size_limit: null },
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
    });
  });

  describe('DELETE /bucket/:id — Delete', () => {
    it('deletes empty bucket', async () => {
      await handler(buildEvent({
        method: 'POST',
        path: '/bucket',
        body: { name: 'empty-one' },
      }));

      const event = buildEvent({
        method: 'DELETE',
        path: '/bucket/empty-one',
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
      const body = parseBody(res);
      assert.equal(body.message, 'Successfully deleted');
    });

    it('rejects delete of non-empty bucket', async () => {
      // Create bucket and seed an object directly (upload handler
      // is a stub until its task is implemented)
      await handler(buildEvent({
        method: 'POST',
        path: '/bucket',
        body: { name: 'full' },
      }));
      await pool.query(
        `INSERT INTO _storage_objects (bucket_id, name, key, owner_id)
         VALUES ($1, $2, $3, $4)`,
        ['full', 'file.jpg', 'full/test-user-id/fake-uuid.jpg', 'test-user-id'],
      );

      const event = buildEvent({
        method: 'DELETE',
        path: '/bucket/full',
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 409, `expected 409, got ${res.statusCode}`);
      const body = parseBody(res);
      assert.equal(body.message, 'Bucket is not empty');
    });
  });

  describe('POST /bucket/:id/empty — Empty', () => {
    it('empties bucket', async () => {
      // Create bucket and seed an object directly (upload handler
      // is a stub until its task is implemented)
      await handler(buildEvent({
        method: 'POST',
        path: '/bucket',
        body: { name: 'to-empty' },
      }));
      await pool.query(
        `INSERT INTO _storage_objects (bucket_id, name, key, owner_id)
         VALUES ($1, $2, $3, $4)`,
        ['to-empty', 'file.jpg', 'to-empty/test-user-id/fake-uuid.jpg', 'test-user-id'],
      );

      const event = buildEvent({
        method: 'POST',
        path: '/bucket/to-empty/empty',
      });
      const res = await handler(event);
      assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}`);
      const body = parseBody(res);
      assert.equal(body.message, 'Successfully emptied');
    });
  });
});
