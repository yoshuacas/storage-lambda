/**
 * CRUD operations for _storage_buckets.
 * All SQL is parameterized — no string interpolation.
 */

const UPDATABLE_COLUMNS = new Set([
  'public', 'file_size_limit', 'allowed_mime_types',
]);

export async function createBucket(pool, {
  id, name, public: isPublic, file_size_limit, allowed_mime_types,
}) {
  const mimeJson = allowed_mime_types
    ? JSON.stringify(allowed_mime_types)
    : null;

  await pool.query(
    `INSERT INTO _storage_buckets
       (id, name, public, file_size_limit, allowed_mime_types)
     VALUES ($1, $2, $3, $4, $5)`,
    [id, name, isPublic ?? false, file_size_limit ?? null, mimeJson],
  );

  return { name };
}

export async function getBucket(pool, id) {
  const { rows } = await pool.query(
    `SELECT * FROM _storage_buckets WHERE id = $1`,
    [id],
  );
  return rows[0] || null;
}

export async function updateBucket(pool, id, fields) {
  const setClauses = [];
  const values = [];
  let idx = 1;

  for (const [col, val] of Object.entries(fields)) {
    if (!UPDATABLE_COLUMNS.has(col)) continue;
    if (col === 'allowed_mime_types') {
      setClauses.push(`"${col}" = $${idx}`);
      values.push(val === null ? null : JSON.stringify(val));
    } else {
      setClauses.push(`"${col}" = $${idx}`);
      values.push(val);
    }
    idx++;
  }

  setClauses.push(`updated_at = NOW()`);

  values.push(id);
  await pool.query(
    `UPDATE _storage_buckets
     SET ${setClauses.join(', ')}
     WHERE id = $${idx}`,
    values,
  );
}

export async function deleteBucket(pool, id) {
  await pool.query(
    `DELETE FROM _storage_buckets WHERE id = $1`,
    [id],
  );
}

export async function listBuckets(pool) {
  const { rows } = await pool.query(
    `SELECT * FROM _storage_buckets ORDER BY name`,
  );
  return rows;
}

export async function emptyBucket(pool, id) {
  const { rowCount } = await pool.query(
    `DELETE FROM _storage_objects WHERE bucket_id = $1`,
    [id],
  );
  return rowCount;
}

export async function isBucketEmpty(pool, id) {
  const { rows } = await pool.query(
    `SELECT EXISTS(
       SELECT 1 FROM _storage_objects WHERE bucket_id = $1
     ) AS has_objects`,
    [id],
  );
  return !rows[0].has_objects;
}
