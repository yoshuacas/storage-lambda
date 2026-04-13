import { S3Client } from '@aws-sdk/client-s3';

/**
 * Creates an S3Client for the given region.
 *
 * @param {string} region - AWS region (from REGION_NAME env var)
 * @returns {S3Client}
 */
export function createS3Client(region) {
  return new S3Client({ region });
}
