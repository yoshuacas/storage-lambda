import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  insertObject, upsertObject, findByPath, findByKey,
  deleteByPaths, deleteByKey, listByPrefix,
} from './metadata.mjs';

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

const sampleObject = {
  bucket_id: 'avatars',
  name: 'profile.jpg',
  key: 'avatars/user1/abc.jpg',
  owner_id: 'user1',
  content_type: 'image/jpeg',
  size_bytes: 12345,
  cache_control: 'max-age=3600',
  user_metadata: { custom: 'value' },
};

describe('metadata.mjs', () => {
  describe('insertObject', () => {
    it('uses parameterized INSERT RETURNING', async () => {
      const row = { id: 'uuid', ...sampleObject };
      const pool = mockPool([row]);
      const result = await insertObject(pool, sampleObject);

      assert.deepStrictEqual(result, row);
      const { text, params } = pool.calls[0];
      assert.ok(text.includes('INSERT INTO _storage_objects'));
      assert.ok(text.includes('RETURNING'));
      assert.ok(text.includes('$1'));
      assert.ok(text.includes('$8'));
      assert.strictEqual(params[0], 'avatars');
      assert.strictEqual(params[1], 'profile.jpg');
      assert.strictEqual(params[7], '{"custom":"value"}');
    });

    it('defaults user_metadata to empty JSON', async () => {
      const pool = mockPool([{}]);
      await insertObject(pool, {
        ...sampleObject,
        user_metadata: undefined,
      });

      const { params } = pool.calls[0];
      assert.strictEqual(params[7], '{}');
    });
  });

  describe('upsertObject', () => {
    it('uses ON CONFLICT DO UPDATE', async () => {
      const pool = mockPool([{}]);
      await upsertObject(pool, sampleObject);

      const { text } = pool.calls[0];
      assert.ok(text.includes('ON CONFLICT (bucket_id, name)'));
      assert.ok(text.includes('DO UPDATE SET'));
      assert.ok(text.includes('RETURNING'));
    });
  });

  describe('findByPath', () => {
    it('selects by bucket_id and name', async () => {
      const row = { id: 'uuid', name: 'profile.jpg' };
      const pool = mockPool([row]);
      const result = await findByPath(
        pool, 'avatars', 'profile.jpg',
      );

      assert.deepStrictEqual(result, row);
      const { text, params } = pool.calls[0];
      assert.ok(text.includes('WHERE bucket_id = $1'));
      assert.ok(text.includes('AND name = $2'));
      assert.deepStrictEqual(params, ['avatars', 'profile.jpg']);
    });

    it('returns null when not found', async () => {
      const pool = mockPool([]);
      const result = await findByPath(
        pool, 'avatars', 'missing.jpg',
      );
      assert.strictEqual(result, null);
    });
  });

  describe('findByKey', () => {
    it('selects by S3 key', async () => {
      const pool = mockPool([{ id: 'uuid' }]);
      const result = await findByKey(
        pool, 'avatars/user1/abc.jpg',
      );

      assert.deepStrictEqual(result, { id: 'uuid' });
      const { text, params } = pool.calls[0];
      assert.ok(text.includes('WHERE key = $1'));
      assert.deepStrictEqual(params, ['avatars/user1/abc.jpg']);
    });
  });

  describe('deleteByPaths', () => {
    it('uses ANY($2) for batch delete', async () => {
      const deleted = [
        { id: '1', name: 'a.jpg' },
        { id: '2', name: 'b.jpg' },
      ];
      const pool = mockPool(deleted);
      const result = await deleteByPaths(
        pool, 'avatars', ['a.jpg', 'b.jpg'],
      );

      assert.deepStrictEqual(result, deleted);
      const { text, params } = pool.calls[0];
      assert.ok(text.includes('DELETE FROM _storage_objects'));
      assert.ok(text.includes('bucket_id = $1'));
      assert.ok(text.includes('name = ANY($2)'));
      assert.ok(text.includes('RETURNING'));
      assert.strictEqual(params[0], 'avatars');
      assert.deepStrictEqual(params[1], ['a.jpg', 'b.jpg']);
    });
  });

  describe('deleteByKey', () => {
    it('deletes by S3 key', async () => {
      const pool = mockPool();
      await deleteByKey(pool, 'avatars/user1/abc.jpg');

      const { text, params } = pool.calls[0];
      assert.ok(text.includes('DELETE FROM _storage_objects'));
      assert.ok(text.includes('WHERE key = $1'));
      assert.deepStrictEqual(params, ['avatars/user1/abc.jpg']);
    });
  });

  describe('listByPrefix', () => {
    it('builds WHERE with prefix LIKE', async () => {
      // First call returns files, second returns folders
      let callCount = 0;
      const pool = {
        calls: [],
        query: async (text, params) => {
          pool.calls.push({ text, params });
          callCount++;
          if (callCount === 1) {
            return {
              rows: [{ id: '1', name: 'photo.jpg' }],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        },
      };

      const result = await listByPrefix(pool, 'avatars', {
        prefix: 'folder/',
        limit: 50,
        offset: 10,
      });

      // File query
      const fileCall = pool.calls[0];
      assert.ok(fileCall.text.includes('bucket_id = $1'));
      assert.ok(fileCall.text.includes('name LIKE $2'));
      assert.ok(fileCall.text.includes('LIMIT'));
      assert.ok(fileCall.text.includes('OFFSET'));
      assert.strictEqual(fileCall.params[0], 'avatars');
      assert.strictEqual(fileCall.params[1], 'folder/%');
      // prefix length + 1 for substring start
      assert.strictEqual(fileCall.params[2], 8);
      assert.strictEqual(fileCall.params[3], 50);
      assert.strictEqual(fileCall.params[4], 10);

      // Folder query
      const folderCall = pool.calls[1];
      assert.ok(folderCall.text.includes('SELECT DISTINCT'));
      assert.ok(folderCall.text.includes('bucket_id = $1'));
      assert.ok(folderCall.text.includes('name LIKE $2'));

      assert.ok(result.length >= 1);
    });

    it('includes search ILIKE filter', async () => {
      const pool = {
        calls: [],
        query: async (text, params) => {
          pool.calls.push({ text, params });
          return { rows: [], rowCount: 0 };
        },
      };

      await listByPrefix(pool, 'avatars', {
        prefix: '',
        search: 'profile',
      });

      const fileCall = pool.calls[0];
      assert.ok(fileCall.text.includes('ILIKE'));
      assert.ok(fileCall.params.includes('%profile%'));

      const folderCall = pool.calls[1];
      assert.ok(folderCall.text.includes('ILIKE'));
      assert.ok(folderCall.params.includes('%profile%'));
    });

    it('uses default sort and pagination', async () => {
      const pool = {
        calls: [],
        query: async (text, params) => {
          pool.calls.push({ text, params });
          return { rows: [], rowCount: 0 };
        },
      };

      await listByPrefix(pool, 'avatars');

      const fileCall = pool.calls[0];
      assert.ok(fileCall.text.includes('ORDER BY name asc'));
      // Default limit=100, offset=0
      assert.ok(fileCall.params.includes(100));
      assert.ok(fileCall.params.includes(0));
    });

    it('validates sortBy column and order', async () => {
      const pool = {
        calls: [],
        query: async (text, params) => {
          pool.calls.push({ text, params });
          return { rows: [], rowCount: 0 };
        },
      };

      await listByPrefix(pool, 'avatars', {
        sortBy: { column: 'DROP TABLE', order: 'DESC; --' },
      });

      const fileCall = pool.calls[0];
      // Should fall back to safe defaults
      assert.ok(fileCall.text.includes('ORDER BY name asc'));
    });

    it('accepts valid sortBy values', async () => {
      const pool = {
        calls: [],
        query: async (text, params) => {
          pool.calls.push({ text, params });
          return { rows: [], rowCount: 0 };
        },
      };

      await listByPrefix(pool, 'avatars', {
        sortBy: { column: 'updated_at', order: 'desc' },
      });

      const fileCall = pool.calls[0];
      assert.ok(
        fileCall.text.includes('ORDER BY updated_at desc'),
      );
    });

    it('returns folders with null metadata fields', async () => {
      let callCount = 0;
      const pool = {
        calls: [],
        query: async (text, params) => {
          pool.calls.push({ text, params });
          callCount++;
          if (callCount === 1) {
            return { rows: [], rowCount: 0 };
          }
          return {
            rows: [{ folder_name: 'subfolder/' }],
            rowCount: 1,
          };
        },
      };

      const result = await listByPrefix(pool, 'avatars', {
        prefix: 'parent/',
      });

      assert.strictEqual(result.length, 1);
      assert.strictEqual(result[0].id, null);
      assert.strictEqual(result[0].name, 'subfolder/');
      assert.strictEqual(result[0].metadata, null);
      assert.strictEqual(result[0].updated_at, null);
      assert.strictEqual(result[0].created_at, null);
      assert.strictEqual(result[0].last_accessed_at, null);
    });

    it('no string interpolation of user input', async () => {
      const pool = {
        calls: [],
        query: async (text, params) => {
          pool.calls.push({ text, params });
          return { rows: [], rowCount: 0 };
        },
      };

      const malicious = "'; DROP TABLE _storage_objects; --";
      await listByPrefix(pool, malicious, {
        prefix: malicious,
        search: malicious,
      });

      // All user input should be in params, not in SQL text
      for (const call of pool.calls) {
        assert.ok(
          !call.text.includes(malicious),
          'User input must not appear in SQL text',
        );
      }
    });
  });
});
