import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  StorageError,
  notFound,
  unauthorized,
  forbidden,
  conflict,
  badRequest,
  payloadTooLarge,
  unsupportedMediaType,
} from './errors.mjs';

describe('StorageError', () => {
  it('serializes to Supabase error format', () => {
    const err = new StorageError(404, 'Not Found', 'Object not found');
    const json = err.toJSON();
    assert.deepEqual(json, {
      statusCode: '404',
      error: 'Not Found',
      message: 'Object not found',
    });
  });

  it('JSON.stringify produces expected shape', () => {
    const err = new StorageError(400, 'Bad Request', 'Invalid input');
    const parsed = JSON.parse(JSON.stringify(err));
    assert.equal(parsed.statusCode, '400');
    assert.equal(parsed.error, 'Bad Request');
    assert.equal(parsed.message, 'Invalid input');
  });

  it('statusCode is always a string', () => {
    const err = new StorageError(500, 'Server Error', 'fail');
    assert.equal(typeof err.statusCode, 'string');
    assert.equal(err.statusCode, '500');
  });
});

describe('Error factory functions', () => {
  const cases = [
    { fn: notFound, code: '404', name: 'Not Found' },
    { fn: unauthorized, code: '401', name: 'Unauthorized' },
    { fn: forbidden, code: '403', name: 'Forbidden' },
    { fn: conflict, code: '409', name: 'Conflict' },
    { fn: badRequest, code: '400', name: 'Bad Request' },
    { fn: payloadTooLarge, code: '413', name: 'Payload Too Large' },
    { fn: unsupportedMediaType, code: '415', name: 'Unsupported Media Type' },
  ];

  for (const { fn, code, name } of cases) {
    it(`${fn.name}() returns statusCode=${code}, error="${name}"`, () => {
      const err = fn('test message');
      assert.ok(err instanceof StorageError);
      assert.ok(err instanceof Error);
      assert.equal(err.statusCode, code);
      assert.equal(err.error, name);
      assert.equal(err.message, 'test message');
    });
  }
});
