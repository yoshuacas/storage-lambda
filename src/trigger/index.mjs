import { parseKey } from '../shared/keys.mjs';
import { headObject } from '../s3/operations.mjs';
import { upsertObject, deleteByKey } from '../db/metadata.mjs';
import { createPool } from '../db/connection.mjs';
import { createS3Client } from '../s3/client.mjs';

/**
 * Processes a single S3 event record.
 */
async function processRecord(record, { pool, s3Client }) {
  const eventName = record.eventName;
  const rawKey = record.s3.object.key;
  const key = decodeURIComponent(rawKey);
  const s3Bucket = record.s3.bucket.name;
  const parsed = parseKey(key);

  if (eventName.includes('ObjectCreated')) {
    let contentType = null;
    let contentLength = record.s3.object.size || 0;
    let originalName = `${parsed.uuid}.${parsed.ext}`;

    try {
      const head = await headObject(
        { s3Client, bucketName: s3Bucket }, key,
      );
      contentType = head.contentType;
      contentLength = head.contentLength;
      if (head.metadata?.['original-name']) {
        originalName = head.metadata['original-name'];
      }
    } catch (err) {
      console.error(
        'HeadObject failed for key %s: %s', key, err.message,
      );
    }

    await upsertObject(pool, {
      bucket_id: parsed.bucket,
      name: originalName,
      key,
      owner_id: parsed.userId,
      content_type: contentType,
      size_bytes: contentLength,
    });
  } else if (eventName.includes('ObjectRemoved')) {
    await deleteByKey(pool, key);
  }
}

/**
 * Creates a trigger handler from pre-initialized deps.
 * Used internally by createStorage and createTrigger.
 */
export function createTriggerHandler({ pool, s3Client }) {
  return async (event) => {
    const records = event.Records || [];
    const failures = [];
    for (const record of records) {
      try {
        await processRecord(record, { pool, s3Client });
      } catch (err) {
        console.error(
          'Error processing S3 event record: %s', err.message,
        );
        failures.push({
          key: record.s3?.object?.key,
          error: err.message,
        });
      }
    }
    if (failures.length > 0) {
      throw new Error(
        `Failed to process ${failures.length}/${records.length} records: `
        + failures.map((f) => `${f.key}: ${f.error}`).join('; '),
      );
    }
    return { statusCode: 200, body: JSON.stringify({ processed: records.length }) };
  };
}

/**
 * Creates a standalone S3 event trigger Lambda.
 *
 * Usage:
 *   import { createTrigger } from 'storage-lambda/trigger';
 *   const trigger = createTrigger({ region: process.env.REGION_NAME });
 *   export const handler = trigger.handler;
 */
export function createTrigger({ region, pool: poolOpt, s3Client: s3ClientOpt } = {}) {
  let pool = poolOpt || null;
  let s3Client = s3ClientOpt || null;
  let initialized = false;

  function initialize() {
    if (initialized) return;
    pool = pool || createPool({ region });
    s3Client = s3Client || createS3Client(region);
    initialized = true;
  }

  const handler = async (event) => {
    initialize();
    const handle = createTriggerHandler({ pool, s3Client });
    return handle(event);
  };

  return { handler };
}
