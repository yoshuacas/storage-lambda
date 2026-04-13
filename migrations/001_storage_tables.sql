CREATE TABLE IF NOT EXISTS _storage_buckets (
  id TEXT PRIMARY KEY,
  name TEXT UNIQUE NOT NULL,
  public BOOLEAN DEFAULT FALSE,
  file_size_limit BIGINT,
  allowed_mime_types TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS _storage_objects (
  id TEXT PRIMARY KEY
    DEFAULT gen_random_uuid()::text,
  bucket_id TEXT NOT NULL,
  name TEXT NOT NULL,
  key TEXT NOT NULL,
  owner_id TEXT,
  content_type TEXT,
  size_bytes BIGINT,
  cache_control TEXT,
  user_metadata TEXT DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(bucket_id, name)
);

CREATE INDEX ASYNC IF NOT EXISTS
  idx_storage_objects_bucket
  ON _storage_objects(bucket_id);
CREATE INDEX ASYNC IF NOT EXISTS
  idx_storage_objects_owner
  ON _storage_objects(owner_id);
CREATE INDEX ASYNC IF NOT EXISTS
  idx_storage_objects_key
  ON _storage_objects(key);
