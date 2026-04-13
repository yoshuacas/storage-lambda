import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestHandler, buildEvent, parseBody } from './helpers.mjs';

describe('Router', () => {
  const { handler } = createTestHandler();

  it('returns 404 for unknown path', async () => {
    const event = buildEvent({ method: 'GET', path: '/unknown' });
    const res = await handler(event);
    assert.equal(res.statusCode, 404, `expected 404, got ${res.statusCode}`);
  });

  it('returns 404 for root path', async () => {
    const event = buildEvent({ method: 'GET', path: '' });
    const res = await handler(event);
    assert.equal(res.statusCode, 404, `expected 404, got ${res.statusCode}`);
  });

  it('handles CORS preflight', async () => {
    const event = buildEvent({
      method: 'OPTIONS',
      path: '/object/test-bucket/file.jpg',
    });
    const res = await handler(event);
    assert.equal(res.statusCode, 204, `expected 204, got ${res.statusCode}`);
    assert.ok(res.headers, 'expected response to have headers');
    assert.ok(
      res.headers['Access-Control-Allow-Origin'] || res.headers['access-control-allow-origin'],
      'expected Access-Control-Allow-Origin header',
    );
    assert.ok(
      res.headers['Access-Control-Allow-Methods'] || res.headers['access-control-allow-methods'],
      'expected Access-Control-Allow-Methods header',
    );
    assert.ok(
      res.headers['Access-Control-Allow-Headers'] || res.headers['access-control-allow-headers'],
      'expected Access-Control-Allow-Headers header',
    );
  });
});
