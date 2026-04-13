import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateKey, parseKey } from './keys.mjs';

describe('generateKey', () => {
  it('produces {bucket}/{userId}/{uuid}.{ext} format', () => {
    const key = generateKey('avatars', 'user-123', 'photo.jpg');
    const parts = key.split('/');
    assert.equal(parts[0], 'avatars');
    assert.equal(parts[1], 'user-123');
    assert.match(parts[2], /^[0-9a-f-]+\.jpg$/);
  });

  it('defaults to .bin when filename has no extension', () => {
    const key = generateKey('docs', 'user-1', 'README');
    assert.ok(key.endsWith('.bin'), `expected .bin extension, got ${key}`);
  });

  it('handles filenames with multiple dots', () => {
    const key = generateKey('bucket', 'user', 'my.archive.tar.gz');
    assert.ok(key.endsWith('.gz'), `expected .gz extension, got ${key}`);
  });

  it('generates unique keys on each call', () => {
    const a = generateKey('b', 'u', 'f.txt');
    const b = generateKey('b', 'u', 'f.txt');
    assert.notEqual(a, b);
  });
});

describe('parseKey', () => {
  it('extracts bucket, userId, uuid, ext', () => {
    const result = parseKey('avatars/user-123/abc-def.jpg');
    assert.equal(result.bucket, 'avatars');
    assert.equal(result.userId, 'user-123');
    assert.equal(result.uuid, 'abc-def');
    assert.equal(result.ext, 'jpg');
  });

  it('round-trips with generateKey', () => {
    const key = generateKey('mybucket', 'myuser', 'document.pdf');
    const parsed = parseKey(key);
    assert.equal(parsed.bucket, 'mybucket');
    assert.equal(parsed.userId, 'myuser');
    assert.equal(parsed.ext, 'pdf');
    // UUID should be a valid UUID format
    assert.match(parsed.uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-/);
  });
});
