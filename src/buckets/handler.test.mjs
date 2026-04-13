import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BUCKET_NAME_RE } from './handler.mjs';

describe('Bucket handler', () => {
  describe('BUCKET_NAME_RE validation', () => {
    const valid = [
      'ab',
      'my-bucket',
      'my.bucket',
      'my_bucket',
      '0starts-with-digit',
      'a'.repeat(63),
      'a1.b-c_d',
    ];

    for (const name of valid) {
      it(`accepts "${name}"`, () => {
        assert.ok(BUCKET_NAME_RE.test(name),
          `expected "${name}" to be valid`);
      });
    }

    const invalid = [
      'A',                     // single char, uppercase
      'a',                     // single char (too short)
      '-starts-with-hyphen',   // starts with hyphen
      '.starts-with-dot',      // starts with dot
      '_starts-with-under',    // starts with underscore
      'has spaces',            // spaces
      'UPPERCASE',             // uppercase
      'a'.repeat(64),          // too long (64 chars)
      '',                      // empty
      'has/slash',             // slash
    ];

    for (const name of invalid) {
      it(`rejects "${name}"`, () => {
        assert.ok(!BUCKET_NAME_RE.test(name),
          `expected "${name}" to be invalid`);
      });
    }
  });

  describe('default values', () => {
    it('id defaults to name when not provided', async () => {
      // Verify by calling createBucket with a mock pool
      const { createBucket } = await import('./handler.mjs');

      let captured;
      const mockPool = {
        query: async (sql, params) => {
          captured = params;
          return { rows: [] };
        },
      };

      const event = {
        body: JSON.stringify({ name: 'test-bucket' }),
      };

      await createBucket(event, { pool: mockPool });

      // params: [id, name, public, file_size_limit, mime_json]
      assert.equal(captured[0], 'test-bucket',
        'id should default to name');
    });

    it('public defaults to false', async () => {
      const { createBucket } = await import('./handler.mjs');

      let captured;
      const mockPool = {
        query: async (sql, params) => {
          captured = params;
          return { rows: [] };
        },
      };

      const event = {
        body: JSON.stringify({ name: 'test-bucket' }),
      };

      await createBucket(event, { pool: mockPool });

      assert.equal(captured[2], false,
        'public should default to false');
    });
  });
});
