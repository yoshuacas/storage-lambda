import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  computeMD5,
  putObject,
  deleteObjects,
  copyObject,
  headObject,
} from './operations.mjs';

describe('computeMD5', () => {
  it('returns correct base64-encoded MD5 for known input', () => {
    const input = Buffer.from('hello world');
    const expected = createHash('md5')
      .update(input).digest('base64');
    assert.equal(computeMD5(input), expected);
    assert.equal(computeMD5(input), 'XrY7u+Ae7tCTyyK7j1rNww==');
  });

  it('returns different hashes for different inputs', () => {
    const a = computeMD5(Buffer.from('aaa'));
    const b = computeMD5(Buffer.from('bbb'));
    assert.notEqual(a, b);
  });

  it('returns consistent hash for same input', () => {
    const buf = Buffer.from('test data');
    assert.equal(computeMD5(buf), computeMD5(buf));
  });
});

function createMockS3Client() {
  const calls = [];
  return {
    send(command) {
      calls.push(command);
      return Promise.resolve({
        ContentType: 'image/jpeg',
        ContentLength: 12345,
        ETag: '"abc123"',
        LastModified: new Date('2024-01-01'),
        Metadata: { 'original-name': 'photo.jpg' },
      });
    },
    calls,
  };
}

describe('putObject', () => {
  it('sends PutObjectCommand with ContentMD5 and Metadata', async () => {
    const mock = createMockS3Client();
    const body = Buffer.from('file content');
    const deps = { s3Client: mock, bucketName: 'my-bucket' };

    await putObject(deps, {
      key: 'avatars/user/uuid.jpg',
      body,
      contentType: 'image/jpeg',
      metadata: { 'original-name': 'photo.jpg' },
    });

    assert.equal(mock.calls.length, 1);
    const cmd = mock.calls[0];
    assert.equal(cmd.input.Bucket, 'my-bucket');
    assert.equal(cmd.input.Key, 'avatars/user/uuid.jpg');
    assert.equal(cmd.input.ContentType, 'image/jpeg');
    assert.equal(cmd.input.ContentMD5, computeMD5(body));
    assert.deepEqual(cmd.input.Metadata, {
      'original-name': 'photo.jpg',
    });
  });

  it('uses provided contentMD5 when given', async () => {
    const mock = createMockS3Client();
    const body = Buffer.from('data');
    const deps = { s3Client: mock, bucketName: 'b' };

    await putObject(deps, {
      key: 'k',
      body,
      contentType: 'text/plain',
      contentMD5: 'custom-md5-base64',
    });

    assert.equal(mock.calls[0].input.ContentMD5, 'custom-md5-base64');
  });
});

describe('deleteObjects', () => {
  it('sends DeleteObjectsCommand with batch of keys', async () => {
    const mock = createMockS3Client();
    const deps = { s3Client: mock, bucketName: 'my-bucket' };

    await deleteObjects(deps, ['key1', 'key2', 'key3']);

    assert.equal(mock.calls.length, 1);
    const cmd = mock.calls[0];
    assert.equal(cmd.input.Bucket, 'my-bucket');
    assert.deepEqual(cmd.input.Delete.Objects, [
      { Key: 'key1' },
      { Key: 'key2' },
      { Key: 'key3' },
    ]);
    assert.equal(cmd.input.Delete.Quiet, true);
  });
});

describe('copyObject', () => {
  it('sends CopyObjectCommand with correct CopySource', async () => {
    const mock = createMockS3Client();
    const deps = { s3Client: mock, bucketName: 'my-bucket' };

    await copyObject(deps, {
      sourceKey: 'old/key.jpg',
      destKey: 'new/key.jpg',
    });

    assert.equal(mock.calls.length, 1);
    const cmd = mock.calls[0];
    assert.equal(cmd.input.Bucket, 'my-bucket');
    assert.equal(cmd.input.Key, 'new/key.jpg');
    assert.equal(cmd.input.CopySource, 'my-bucket/old/key.jpg');
  });
});

describe('headObject', () => {
  it('returns normalized metadata fields', async () => {
    const mock = createMockS3Client();
    const deps = { s3Client: mock, bucketName: 'my-bucket' };

    const result = await headObject(deps, 'some/key.jpg');

    assert.equal(mock.calls.length, 1);
    assert.equal(mock.calls[0].input.Bucket, 'my-bucket');
    assert.equal(mock.calls[0].input.Key, 'some/key.jpg');
    assert.deepEqual(result, {
      contentType: 'image/jpeg',
      contentLength: 12345,
      eTag: '"abc123"',
      lastModified: new Date('2024-01-01'),
      metadata: { 'original-name': 'photo.jpg' },
    });
  });
});
