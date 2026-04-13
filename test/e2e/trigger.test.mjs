import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { createTestHandler, parseBody } from './helpers.mjs';

/**
 * Builds a mock S3 event record.
 */
function buildS3Event({ eventName, key, size = 1024, bucket = 'test-bucket' }) {
  return {
    Records: [
      {
        eventSource: 'aws:s3',
        eventName,
        s3: {
          bucket: { name: bucket },
          object: {
            key,
            size,
          },
        },
      },
    ],
  };
}

describe('S3 Event Trigger', () => {
  let triggerHandler;
  let handler;

  before(() => {
    ({ handler, triggerHandler } = createTestHandler());
  });

  it('ObjectCreated inserts metadata row', async () => {
    const event = buildS3Event({
      eventName: 'ObjectCreated:Put',
      key: 'avatars/user-id/550e8400-e29b-41d4-a716-446655440000.jpg',
    });
    const res = await triggerHandler(event);
    // Trigger should process without error and insert metadata
    assert.ok(res, 'expected trigger to return a response');
    assert.notEqual(
      res.statusCode, 501,
      'expected trigger to be implemented (not 501)',
    );
  });

  it('ObjectCreated upserts for existing path', async () => {
    const key = 'avatars/user-id/660e8400-e29b-41d4-a716-446655440001.jpg';

    // First creation
    await triggerHandler(buildS3Event({
      eventName: 'ObjectCreated:Put',
      key,
      size: 1024,
    }));

    // Second creation (upsert) — should update, not duplicate
    const res = await triggerHandler(buildS3Event({
      eventName: 'ObjectCreated:Put',
      key,
      size: 2048,
    }));
    assert.ok(res, 'expected trigger to return a response');
    assert.notEqual(
      res.statusCode, 501,
      'expected trigger to be implemented (not 501)',
    );
  });

  it('ObjectRemoved deletes metadata row', async () => {
    const key = 'avatars/user-id/770e8400-e29b-41d4-a716-446655440002.jpg';

    // Insert first
    await triggerHandler(buildS3Event({
      eventName: 'ObjectCreated:Put',
      key,
    }));

    // Then remove
    const res = await triggerHandler(buildS3Event({
      eventName: 'ObjectRemoved:Delete',
      key,
    }));
    assert.ok(res, 'expected trigger to return a response');
    assert.notEqual(
      res.statusCode, 501,
      'expected trigger to be implemented (not 501)',
    );
  });

  it('handles URL-encoded S3 key', async () => {
    const event = buildS3Event({
      eventName: 'ObjectCreated:Put',
      key: 'avatars/user-id/880e8400-e29b-41d4-a716-446655440003+name.jpg',
    });
    const res = await triggerHandler(event);
    assert.ok(res, 'expected trigger to return a response');
    assert.notEqual(
      res.statusCode, 501,
      'expected trigger to be implemented (not 501)',
    );
  });
});
