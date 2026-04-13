import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseMultipart, parseFileBody, isUpsert } from './upload.mjs';

describe('parseMultipart', () => {
  it('extracts file bytes from multipart body', () => {
    const boundary = '----WebKitFormBoundary7MA4YWxk';
    const body = Buffer.from(
      `------WebKitFormBoundary7MA4YWxk\r\n`
      + `Content-Disposition: form-data; name="file"; filename="photo.jpg"\r\n`
      + `Content-Type: image/jpeg\r\n`
      + `\r\n`
      + `JPEG_BYTES_HERE\r\n`
      + `------WebKitFormBoundary7MA4YWxk--\r\n`,
    );

    const result = parseMultipart(body, boundary);
    assert.ok(result, 'expected a result');
    assert.equal(
      result.buffer.toString(),
      'JPEG_BYTES_HERE',
      'expected file bytes',
    );
    assert.equal(result.contentType, 'image/jpeg');
  });

  it('returns null when no file field is present', () => {
    const boundary = '----boundary';
    const body = Buffer.from(
      `------boundary\r\n`
      + `Content-Disposition: form-data; name="other"\r\n`
      + `\r\n`
      + `some data\r\n`
      + `------boundary--\r\n`,
    );

    const result = parseMultipart(body, boundary);
    assert.equal(result, null);
  });
});

describe('parseFileBody', () => {
  it('decodes base64 body when isBase64Encoded is true', () => {
    const original = 'hello binary world';
    const event = {
      headers: { 'content-type': 'application/octet-stream' },
      body: Buffer.from(original).toString('base64'),
      isBase64Encoded: true,
    };

    const result = parseFileBody(event);
    assert.equal(result.buffer.toString(), original);
    assert.equal(result.contentType, 'application/octet-stream');
  });

  it('handles string body without base64', () => {
    const event = {
      headers: { 'content-type': 'text/plain' },
      body: 'plain text data',
      isBase64Encoded: false,
    };

    const result = parseFileBody(event);
    assert.equal(result.buffer.toString(), 'plain text data');
  });

  it('handles Buffer body directly', () => {
    const buf = Buffer.from('raw bytes');
    const event = {
      headers: { 'content-type': 'image/png' },
      body: buf,
    };

    const result = parseFileBody(event);
    assert.deepEqual(result.buffer, buf);
  });

  it('handles null body', () => {
    const event = {
      headers: { 'content-type': 'text/plain' },
      body: null,
    };

    const result = parseFileBody(event);
    assert.equal(result.buffer.length, 0);
  });
});

describe('isUpsert', () => {
  it('returns true for PUT method', () => {
    assert.equal(
      isUpsert({ httpMethod: 'PUT', headers: {} }),
      true,
    );
  });

  it('returns true for POST with x-upsert: true', () => {
    assert.equal(
      isUpsert({
        httpMethod: 'POST',
        headers: { 'x-upsert': 'true' },
      }),
      true,
    );
  });

  it('returns false for POST without x-upsert', () => {
    assert.equal(
      isUpsert({ httpMethod: 'POST', headers: {} }),
      false,
    );
  });

  it('returns false for POST with x-upsert: false', () => {
    assert.equal(
      isUpsert({
        httpMethod: 'POST',
        headers: { 'x-upsert': 'false' },
      }),
      false,
    );
  });
});
