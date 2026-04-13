import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  createBucket, getBucket, updateBucket, deleteBucket,
  listBuckets, emptyBucket, isBucketEmpty,
} from './buckets.mjs';

/**
 * Mock pool that captures the last query text and params.
 * Returns configurable rows for SELECT queries.
 */
function mockPool(returnRows = []) {
  const calls = [];
  return {
    calls,
    query: async (text, params) => {
      calls.push({ text, params });
      return { rows: returnRows, rowCount: returnRows.length };
    },
  };
}

describe('buckets.mjs', () => {
  describe('createBucket', () => {
    it('inserts with parameterized values', async () => {
      const pool = mockPool();
      const result = await createBucket(pool, {
        id: 'avatars',
        name: 'avatars',
        public: true,
        file_size_limit: 5242880,
        allowed_mime_types: ['image/jpeg', 'image/png'],
      });

      assert.deepStrictEqual(result, { name: 'avatars' });
      const { text, params } = pool.calls[0];
      assert.ok(text.includes('INSERT INTO _storage_buckets'));
      assert.ok(text.includes('$1'));
      assert.ok(text.includes('$5'));
      assert.strictEqual(params[0], 'avatars');
      assert.strictEqual(params[1], 'avatars');
      assert.strictEqual(params[2], true);
      assert.strictEqual(params[3], 5242880);
      assert.strictEqual(
        params[4], '["image/jpeg","image/png"]',
      );
    });

    it('defaults public to false and nulls for optional', async () => {
      const pool = mockPool();
      await createBucket(pool, {
        id: 'docs', name: 'docs',
      });

      const { params } = pool.calls[0];
      assert.strictEqual(params[2], false);
      assert.strictEqual(params[3], null);
      assert.strictEqual(params[4], null);
    });
  });

  describe('getBucket', () => {
    it('selects by id with parameterized query', async () => {
      const row = { id: 'avatars', name: 'avatars' };
      const pool = mockPool([row]);
      const result = await getBucket(pool, 'avatars');

      assert.deepStrictEqual(result, row);
      const { text, params } = pool.calls[0];
      assert.ok(text.includes('WHERE id = $1'));
      assert.deepStrictEqual(params, ['avatars']);
    });

    it('returns null when not found', async () => {
      const pool = mockPool([]);
      const result = await getBucket(pool, 'missing');
      assert.strictEqual(result, null);
    });
  });

  describe('updateBucket', () => {
    it('builds SET clause for provided fields', async () => {
      const pool = mockPool();
      await updateBucket(pool, 'avatars', {
        public: true,
        file_size_limit: null,
      });

      const { text, params } = pool.calls[0];
      assert.ok(text.includes('UPDATE _storage_buckets'));
      assert.ok(text.includes('"public" = $1'));
      assert.ok(text.includes('"file_size_limit" = $2'));
      assert.ok(text.includes('updated_at = NOW()'));
      assert.ok(text.includes('WHERE id = $3'));
      assert.deepStrictEqual(params, [true, null, 'avatars']);
    });

    it('serializes allowed_mime_types as JSON', async () => {
      const pool = mockPool();
      await updateBucket(pool, 'docs', {
        allowed_mime_types: ['application/pdf'],
      });

      const { params } = pool.calls[0];
      assert.strictEqual(params[0], '["application/pdf"]');
    });

    it('clears allowed_mime_types when null', async () => {
      const pool = mockPool();
      await updateBucket(pool, 'docs', {
        allowed_mime_types: null,
      });

      const { params } = pool.calls[0];
      assert.strictEqual(params[0], null);
    });
  });

  describe('deleteBucket', () => {
    it('deletes by id with parameterized query', async () => {
      const pool = mockPool();
      await deleteBucket(pool, 'avatars');

      const { text, params } = pool.calls[0];
      assert.ok(text.includes('DELETE FROM _storage_buckets'));
      assert.ok(text.includes('WHERE id = $1'));
      assert.deepStrictEqual(params, ['avatars']);
    });
  });

  describe('listBuckets', () => {
    it('selects all ordered by name', async () => {
      const rows = [
        { id: 'a', name: 'a' },
        { id: 'b', name: 'b' },
      ];
      const pool = mockPool(rows);
      const result = await listBuckets(pool);

      assert.deepStrictEqual(result, rows);
      const { text } = pool.calls[0];
      assert.ok(text.includes('ORDER BY name'));
    });
  });

  describe('emptyBucket', () => {
    it('deletes objects by bucket_id', async () => {
      const pool = mockPool([{}, {}, {}]);
      const count = await emptyBucket(pool, 'avatars');

      assert.strictEqual(count, 3);
      const { text, params } = pool.calls[0];
      assert.ok(
        text.includes('DELETE FROM _storage_objects'),
      );
      assert.ok(text.includes('WHERE bucket_id = $1'));
      assert.deepStrictEqual(params, ['avatars']);
    });
  });

  describe('isBucketEmpty', () => {
    it('returns true when no objects exist', async () => {
      const pool = mockPool([{ has_objects: false }]);
      const result = await isBucketEmpty(pool, 'empty');

      assert.strictEqual(result, true);
      const { text, params } = pool.calls[0];
      assert.ok(text.includes('SELECT EXISTS'));
      assert.ok(text.includes('WHERE bucket_id = $1'));
      assert.deepStrictEqual(params, ['empty']);
    });

    it('returns false when objects exist', async () => {
      const pool = mockPool([{ has_objects: true }]);
      const result = await isBucketEmpty(pool, 'full');
      assert.strictEqual(result, false);
    });
  });
});
