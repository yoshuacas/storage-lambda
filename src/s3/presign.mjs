import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/**
 * Calculates presigned URL TTL based on file size.
 * Minimum 60s, maximum 3600s. Scales at ~30s per 500 KB.
 *
 * @param {number} sizeBytes
 * @returns {number} TTL in seconds
 */
export function calculateTTL(sizeBytes) {
  return Math.max(60, Math.min(3600,
    Math.ceil(sizeBytes / 500_000) * 30));
}

/**
 * Generates a presigned GET URL for downloading an object.
 *
 * @param {S3Client} s3Client
 * @param {{ bucket: string, key: string, sizeBytes: number, downloadFilename?: string }} params
 * @returns {Promise<string>} presigned URL
 */
export async function generatePresignedGetUrl(s3Client, {
  bucket, key, sizeBytes, downloadFilename,
}, _sign = getSignedUrl) {
  const ttl = calculateTTL(sizeBytes);

  const commandInput = {
    Bucket: bucket,
    Key: key,
  };

  if (downloadFilename !== undefined) {
    commandInput.ResponseContentDisposition = downloadFilename
      ? `attachment; filename="${downloadFilename}"`
      : 'attachment';
  }

  const command = new GetObjectCommand(commandInput);

  return _sign(s3Client, command, { expiresIn: ttl });
}
