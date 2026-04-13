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
    const cases = [
      ['POST', '/object/my-bucket/path/to/file.jpg', 'upload'],
      ['PUT', '/object/my-bucket/path/to/file.jpg', 'upload'],
      ['GET', '/object/public/my-bucket/file.jpg', 'download'],
      ['GET', '/object/authenticated/my-bucket/file.jpg', 'download'],
      ['GET', '/object/my-bucket/file.jpg', 'download'],
      ['GET', '/object/info/authenticated/my-bucket/file.jpg', 'info'],
      ['GET', '/object/info/public/my-bucket/file.jpg', 'info'],
      ['HEAD', '/object/public/my-bucket/file.jpg', 'head'],
      ['HEAD', '/object/authenticated/my-bucket/file.jpg', 'head'],
      ['HEAD', '/object/my-bucket/file.jpg', 'head'],
      ['DELETE', '/object/my-bucket', 'delete'],
      ['POST', '/object/list/my-bucket', 'list'],
      ['POST', '/object/sign/my-bucket/file.jpg', 'sign'],
      ['POST', '/object/sign/my-bucket', 'signBatch'],
      ['POST', '/object/upload/sign/my-bucket/file.jpg', 'createSignedUpload'],
      ['PUT', '/object/upload/sign/my-bucket/file.jpg', 'uploadViaSigned'],
      ['POST', '/object/move', 'move'],
      ['POST', '/object/copy', 'copy'],
      ['GET', '/bucket', 'listBuckets'],
      ['POST', '/bucket', 'createBucket'],
      ['GET', '/bucket/my-bucket', 'getBucket'],
      ['PUT', '/bucket/my-bucket', 'updateBucket'],
      ['DELETE', '/bucket/my-bucket', 'deleteBucket'],
      ['POST', '/bucket/my-bucket/empty', 'emptyBucket'],
    ];

    for (const [method, path, handlerName] of cases) {
      it(`${method} ${path} -> ${handlerName}`, async () => {
        const res = await route(event(method, path), deps);
        assert.equal(res.statusCode, 501);
        const body = JSON.parse(res.body);
        assert.equal(body.handler, handlerName);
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
    const res = await route(event('POST', '/object/list/my-bucket'), deps);
    assert.equal(res.headers['Access-Control-Allow-Origin'], '*');
  });
});
