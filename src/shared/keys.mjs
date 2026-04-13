import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';

/**
 * Generates a UUID-based S3 key.
 * Format: {bucket}/{userId}/{uuid}.{ext}
 */
export function generateKey(bucket, userId, filename) {
  const uuid = randomUUID();
  const raw = extname(filename);
  const ext = raw ? raw.slice(1) : 'bin';
  return `${bucket}/${userId}/${uuid}.${ext}`;
}

/**
 * Parses an S3 key into its components.
 * Expected format: {bucket}/{userId}/{uuid}.{ext}
 */
export function parseKey(key) {
  const parts = key.split('/');
  const bucket = parts[0];
  const userId = parts[1];
  const file = parts[2];
  const dotIndex = file.lastIndexOf('.');
  const uuid = dotIndex >= 0 ? file.slice(0, dotIndex) : file;
  const ext = dotIndex >= 0 ? file.slice(dotIndex + 1) : '';
  return { bucket, userId, uuid, ext };
}
