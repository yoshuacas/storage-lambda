/**
 * CRUD operations for _storage_objects.
 * All SQL is parameterized — no string interpolation.
 */

const COLUMNS = `id, bucket_id, name, key, owner_id,
  content_type, size_bytes, cache_control,
  user_metadata, created_at, updated_at`;

export async function insertObject(pool, {
  bucket_id, name, key, owner_id, content_type,
  size_bytes, cache_control, user_metadata,
}) {
  const metaJson = user_metadata != null
    ? (typeof user_metadata === 'string'
      ? user_metadata
      : JSON.stringify(user_metadata))
    : '{}';

  const { rows } = await pool.query(
    `INSERT INTO _storage_objects
       (bucket_id, name, key, owner_id, content_type,
        size_bytes, cache_control, user_metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING ${COLUMNS}`,
    [bucket_id, name, key, owner_id, content_type,
     size_bytes ?? null, cache_control ?? null, metaJson],
  );

  return rows[0];
}

export async function upsertObject(pool, {
  bucket_id, name, key, owner_id, content_type,
  size_bytes, cache_control, user_metadata,
}) {
  const metaJson = user_metadata != null
    ? (typeof user_metadata === 'string'
      ? user_metadata
      : JSON.stringify(user_metadata))
    : '{}';

  const { rows } = await pool.query(
    `INSERT INTO _storage_objects
       (bucket_id, name, key, owner_id, content_type,
        size_bytes, cache_control, user_metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (bucket_id, name) DO UPDATE SET
       key = EXCLUDED.key,
       owner_id = EXCLUDED.owner_id,
       content_type = EXCLUDED.content_type,
       size_bytes = EXCLUDED.size_bytes,
       cache_control = EXCLUDED.cache_control,
       user_metadata = EXCLUDED.user_metadata,
       updated_at = NOW()
     RETURNING ${COLUMNS}`,
    [bucket_id, name, key, owner_id, content_type,
     size_bytes ?? null, cache_control ?? null, metaJson],
  );

  return rows[0];
}

export async function findByPath(pool, bucket_id, name) {
  const { rows } = await pool.query(
    `SELECT ${COLUMNS}
     FROM _storage_objects
     WHERE bucket_id = $1 AND name = $2`,
    [bucket_id, name],
  );
  return rows[0] || null;
}

export async function findByKey(pool, key) {
  const { rows } = await pool.query(
    `SELECT ${COLUMNS}
     FROM _storage_objects
     WHERE key = $1`,
    [key],
  );
  return rows[0] || null;
}

export async function deleteByPaths(pool, bucket_id, names) {
  const { rows } = await pool.query(
    `DELETE FROM _storage_objects
     WHERE bucket_id = $1 AND name = ANY($2)
     RETURNING ${COLUMNS}`,
    [bucket_id, names],
  );
  return rows;
}

export async function deleteByKey(pool, key) {
  await pool.query(
    `DELETE FROM _storage_objects WHERE key = $1`,
    [key],
  );
}

export async function getKeysByBucket(pool, bucket_id) {
  const { rows } = await pool.query(
    `SELECT key FROM _storage_objects WHERE bucket_id = $1`,
    [bucket_id],
  );
  return rows.map((r) => r.key);
}

const ALLOWED_SORT_COLUMNS = new Set([
  'name', 'updated_at', 'created_at', 'last_accessed_at',
]);

const ALLOWED_SORT_ORDERS = new Set(['asc', 'desc']);

/**
 * Lists objects by prefix with pagination, sorting, and
 * optional search. Returns both file rows and virtual
 * folder entries at the current prefix depth.
 */
export async function listByPrefix(pool, bucket_id, {
  prefix = '', limit = 100, offset = 0,
  sortBy = { column: 'name', order: 'asc' },
  search,
} = {}) {
  const col = ALLOWED_SORT_COLUMNS.has(sortBy.column)
    ? sortBy.column
    : 'name';
  const order = ALLOWED_SORT_ORDERS.has(sortBy.order)
    ? sortBy.order
    : 'asc';

  // Files: objects whose name starts with the prefix and
  // have no further '/' after the prefix (direct children).
  const likePattern = prefix + '%';
  const fileConditions = [
    `bucket_id = $1`,
    `name LIKE $2`,
    // Exclude objects in sub-folders: no '/' after prefix
    `strpos(substring(name FROM $3::int), '/') = 0`,
  ];
  const fileValues = [bucket_id, likePattern, prefix.length + 1];
  let fileIdx = 4;

  if (search) {
    fileConditions.push(`name ILIKE $${fileIdx}`);
    fileValues.push(`%${search}%`);
    fileIdx++;
  }

  const fileQuery =
    `SELECT ${COLUMNS}
     FROM _storage_objects
     WHERE ${fileConditions.join(' AND ')}
     ORDER BY ${col} ${order}
     LIMIT $${fileIdx} OFFSET $${fileIdx + 1}`;
  fileValues.push(limit, offset);

  const { rows: files } = await pool.query(
    fileQuery, fileValues,
  );

  // Folders: distinct next-level directory names within
  // the prefix.
  const folderValues = [bucket_id, likePattern, prefix.length + 1];
  let folderIdx = 4;
  const folderConditions = [
    `bucket_id = $1`,
    `name LIKE $2`,
    // Only objects in sub-folders: have a '/' after prefix
    `strpos(substring(name FROM $3::int), '/') > 0`,
  ];

  if (search) {
    folderConditions.push(`name ILIKE $${folderIdx}`);
    folderValues.push(`%${search}%`);
    folderIdx++;
  }

  const folderQuery =
    `SELECT DISTINCT
       substring(
         substring(name FROM $3::int)
         FOR strpos(substring(name FROM $3::int), '/')
       ) AS folder_name
     FROM _storage_objects
     WHERE ${folderConditions.join(' AND ')}
     ORDER BY folder_name`;

  const { rows: folderRows } = await pool.query(
    folderQuery, folderValues,
  );

  const folders = folderRows.map((r) => ({
    id: null,
    name: r.folder_name,
    updated_at: null,
    created_at: null,
    last_accessed_at: null,
    metadata: null,
  }));

  return [...folders, ...files];
}
