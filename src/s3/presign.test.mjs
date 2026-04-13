import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calculateTTL, generatePresignedGetUrl } from './presign.mjs';

describe('calculateTTL', () => {
  it('returns 60s for 0 bytes', () => {
    assert.equal(calculateTTL(0), 60);
  });

  it('returns 60s for 500KB (minimum floor)', () => {
    assert.equal(calculateTTL(500_000), 60);
  });

  it('returns 60s for 1MB', () => {
    assert.equal(calculateTTL(1_000_000), 60);
  });

  it('returns 600s for 10MB', () => {
    assert.equal(calculateTTL(10_000_000), 600);
  });

  it('returns 3600s for 60MB (cap)', () => {
    assert.equal(calculateTTL(60_000_000), 3600);
  });

  it('caps at 3600s for files larger than 60MB', () => {
    assert.equal(calculateTTL(100_000_000), 3600);
  });
});

describe('generatePresignedGetUrl', () => {
  async function callWithCapture(params) {
    let capturedCommand = null;
    let capturedOptions = null;

    const fakeSigner = async (_client, command, options) => {
      capturedCommand = command;
      capturedOptions = options;
      return 'https://s3.example.com/signed';
    };

    const url = await generatePresignedGetUrl(
      {}, params, fakeSigner,
    );

    return { url, capturedCommand, capturedOptions };
  }

  it('sets expiresIn from calculateTTL', async () => {
    const { capturedOptions } = await callWithCapture({
      bucket: 'b', key: 'k', sizeBytes: 10_000_000,
    });
    assert.equal(capturedOptions.expiresIn, 600);
  });

  it('includes ResponseContentDisposition with filename', async () => {
    const { capturedCommand } = await callWithCapture({
      bucket: 'test',
      key: 'obj-key',
      sizeBytes: 1000,
      downloadFilename: 'report.pdf',
    });
    assert.equal(
      capturedCommand.input.ResponseContentDisposition,
      'attachment; filename="report.pdf"',
    );
  });

  it('uses bare attachment when downloadFilename is empty', async () => {
    const { capturedCommand } = await callWithCapture({
      bucket: 'test',
      key: 'obj-key',
      sizeBytes: 1000,
      downloadFilename: '',
    });
    assert.equal(
      capturedCommand.input.ResponseContentDisposition,
      'attachment',
    );
  });

  it('omits ResponseContentDisposition when no download', async () => {
    const { capturedCommand } = await callWithCapture({
      bucket: 'test',
      key: 'obj-key',
      sizeBytes: 1000,
    });
    assert.equal(
      capturedCommand.input.ResponseContentDisposition,
      undefined,
    );
  });

  it('passes Bucket and Key to the command', async () => {
    const { capturedCommand } = await callWithCapture({
      bucket: 'my-bucket',
      key: 'my/key.jpg',
      sizeBytes: 500,
    });
    assert.equal(capturedCommand.input.Bucket, 'my-bucket');
    assert.equal(capturedCommand.input.Key, 'my/key.jpg');
  });
});
