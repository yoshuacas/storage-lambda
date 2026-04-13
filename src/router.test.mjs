import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { route, CORS_HEADERS } from './router.mjs';

function event(method, path) {
  return {
    httpMethod: method,
    path: `/storage/v1${path}`,
    headers: {},
    body: null,
    queryStringParameters: null,
    requestContext: { authorizer: { role: 'authenticated', userId: 'u', email: '' } },
  };
}

describe('Router', () => {
  const deps = { pool: null, s3Client: null, bucketName: 'test', cedarEvaluator: null };

  describe('route mapping', () => {
    // Real handlers — verify the route matches
    // (handler runs but may throw due to null pool; that is not a 404)
    const realHandlerCases = [
      ['GET', '/object/info/authenticated/my-bucket/file.jpg'],
      ['GET', '/object/info/public/my-bucket/file.jpg'],
      ['HEAD', '/object/public/my-bucket/file.jpg'],
      ['HEAD', '/object/authenticated/my-bucket/file.jpg'],
      ['HEAD', '/object/my-bucket/file.jpg'],
      ['GET', '/object/public/my-bucket/file.jpg'],
      ['GET', '/object/authenticated/my-bucket/file.jpg'],
      ['GET', '/object/my-bucket/file.jpg'],
      ['POST', '/object/my-bucket/path/to/file.jpg'],
      ['PUT', '/object/my-bucket/path/to/file.jpg'],
      ['DELETE', '/object/my-bucket'],
      ['POST', '/object/move'],
      ['POST', '/object/copy'],
      ['POST', '/object/sign/my-bucket/file.jpg'],
      ['POST', '/object/sign/my-bucket'],
      ['POST', '/object/upload/sign/my-bucket/file.jpg'],
      ['PUT', '/object/upload/sign/my-bucket/file.jpg'],
      ['POST', '/object/list/my-bucket'],
      ['GET', '/bucket'],
      ['POST', '/bucket'],
      ['GET', '/bucket/my-bucket'],
      ['PUT', '/bucket/my-bucket'],
      ['DELETE', '/bucket/my-bucket'],
      ['POST', '/bucket/my-bucket/empty'],
    ];

    for (const [method, path] of realHandlerCases) {
      it(`${method} ${path} -> real handler`, async () => {
        try {
          await route(event(method, path), deps);
        } catch (err) {
          // Any error except 404 means the route matched
          assert.notEqual(err.statusCode, '404',
            `expected route to match, got 404`);
        }
      });
    }
  });

  it('returns 404 for unknown path', async () => {
    await assert.rejects(
      () => route(event('GET', '/unknown'), deps),
      (err) => {
        assert.equal(err.statusCode, '404');
        return true;
      },
    );
  });

  it('CORS preflight returns 204 with correct headers', async () => {
    const res = await route(event('OPTIONS', '/anything'), deps);
    assert.equal(res.statusCode, 204);
    assert.equal(res.headers['Access-Control-Allow-Origin'], '*');
    assert.ok(res.headers['Access-Control-Allow-Methods']);
    assert.ok(res.headers['Access-Control-Allow-Headers']);
  });

  it('non-OPTIONS responses include CORS origin header', async () => {
    // Use a mock pool so the info handler can execute and return
    const mockPool = {
      query: async () => ({
        rows: [{
          id: 'test', name: 'my-bucket', public: false,
          file_size_limit: null, allowed_mime_types: null,
        }],
      }),
    };
    const mockDeps = { ...deps, pool: mockPool };
    const res = await route(event('GET', '/bucket/my-bucket'), mockDeps);
    assert.equal(res.headers['Access-Control-Allow-Origin'], '*');
  });
});
