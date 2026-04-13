import * as dbBuckets from '../db/buckets.mjs';
import { listByPrefix } from '../db/metadata.mjs';
import { notFound } from '../shared/errors.mjs';

/**
 * Handles POST /storage/v1/object/list/:bucket
 */
export async function handleList(event, deps) {
  const { pool, params } = deps;
  const bucketId = params.bucket;

  const bucket = await dbBuckets.getBucket(pool, bucketId);
  if (!bucket) throw notFound('Bucket not found');

  const body = JSON.parse(event.body || '{}');

  const items = await listByPrefix(pool, bucketId, {
    prefix: body.prefix ?? '',
    limit: body.limit ?? 100,
    offset: body.offset ?? 0,
    sortBy: body.sortBy ?? { column: 'name', order: 'asc' },
    search: body.search,
  });

  return {
    statusCode: 200,
    body: JSON.stringify(items),
  };
}
