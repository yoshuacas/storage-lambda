import { extractUser, authorize } from '../shared/auth.mjs';
import * as dbBuckets from '../db/buckets.mjs';
import { listByPrefix } from '../db/metadata.mjs';
import { notFound } from '../shared/errors.mjs';

/**
 * Transforms a raw _storage_objects row into a
 * Supabase-compatible file entry.
 */
function toFileEntry(row, prefix) {
  const name = row.name.slice(prefix.length);
  return {
    name,
    id: row.id,
    updated_at: row.updated_at,
    created_at: row.created_at,
    last_accessed_at: null,
    metadata: {
      eTag: `"${row.id}"`,
      size: Number(row.size_bytes) || 0,
      mimetype: row.content_type || 'application/octet-stream',
      cacheControl: row.cache_control || 'no-cache',
      lastModified: row.updated_at,
      contentLength: Number(row.size_bytes) || 0,
      httpStatusCode: 200,
    },
  };
}

/**
 * Transforms a folder row into a Supabase-compatible
 * folder entry with null metadata.
 */
function toFolderEntry(row) {
  return {
    name: row.folder_name,
    id: null,
    updated_at: null,
    created_at: null,
    last_accessed_at: null,
    metadata: null,
  };
}

/**
 * Handles POST /storage/v1/object/list/:bucket
 */
export async function handleList(event, deps) {
  const { pool, params, cedarEvaluator } = deps;
  const bucketId = params.bucket;

  const bucket = await dbBuckets.getBucket(pool, bucketId);
  if (!bucket) throw notFound('Bucket not found');

  const user = extractUser(event);
  await authorize({
    user,
    action: 'storage.list',
    resource: { bucket: bucketId },
    cedarEvaluator,
  });

  const body = JSON.parse(event.body || '{}');
  const prefix = body.prefix ?? '';
  const limit = body.limit ?? 100;
  const offset = body.offset ?? 0;
  const sortBy = body.sortBy ?? { column: 'name', order: 'asc' };

  const { folders, files } = await listByPrefix(pool, bucketId, {
    prefix,
    search: body.search,
  });

  const folderEntries = folders.map(toFolderEntry);
  const fileEntries = files.map((row) => toFileEntry(row, prefix));
  const combined = [...folderEntries, ...fileEntries];

  const col = sortBy.column || 'name';
  const order = sortBy.order || 'asc';
  combined.sort((a, b) => {
    const aVal = a[col];
    const bVal = b[col];
    if (aVal == null && bVal == null) return 0;
    if (aVal == null) return 1;
    if (bVal == null) return -1;
    if (aVal < bVal) return order === 'asc' ? -1 : 1;
    if (aVal > bVal) return order === 'asc' ? 1 : -1;
    return 0;
  });

  const paginated = combined.slice(offset, offset + limit);

  return {
    statusCode: 200,
    body: JSON.stringify(paginated),
  };
}
