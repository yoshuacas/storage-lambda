import { createHash } from 'node:crypto';
import {
  PutObjectCommand,
  DeleteObjectsCommand,
  CopyObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';

/**
 * Computes base64-encoded MD5 hash of a buffer.
 *
 * @param {Buffer} buffer
 * @returns {string} base64-encoded MD5
 */
export function computeMD5(buffer) {
  return createHash('md5').update(buffer).digest('base64');
}

/**
 * Puts an object to S3 with ContentMD5 checksum.
 *
 * @param {{ s3Client: S3Client, bucketName: string }} deps
 * @param {{ key: string, body: Buffer, contentType: string, contentMD5?: string, metadata?: object }} params
 */
export async function putObject(deps, {
  key, body, contentType, contentMD5, metadata,
}) {
  const { s3Client, bucketName } = deps;
  const md5 = contentMD5 ?? computeMD5(body);

  const command = new PutObjectCommand({
    Bucket: bucketName,
    Key: key,
    Body: body,
    ContentType: contentType,
    ContentMD5: md5,
    Metadata: metadata,
  });

  return s3Client.send(command);
}

/**
 * Batch-deletes objects from S3, chunking at 1000 keys per request.
 *
 * @param {{ s3Client: S3Client, bucketName: string }} deps
 * @param {string[]} keys - S3 object keys to delete
 */
export async function deleteObjects(deps, keys) {
  const { s3Client, bucketName } = deps;
  const CHUNK_SIZE = 1000;

  for (let i = 0; i < keys.length; i += CHUNK_SIZE) {
    const chunk = keys.slice(i, i + CHUNK_SIZE);
    const command = new DeleteObjectsCommand({
      Bucket: bucketName,
      Delete: {
        Objects: chunk.map((k) => ({ Key: k })),
        Quiet: true,
      },
    });
    await s3Client.send(command);
  }
}

/**
 * Copies an object within the same bucket.
 *
 * @param {{ s3Client: S3Client, bucketName: string }} deps
 * @param {{ sourceKey: string, destKey: string }} params
 */
export async function copyObject(deps, { sourceKey, destKey }) {
  const { s3Client, bucketName } = deps;

  const command = new CopyObjectCommand({
    Bucket: bucketName,
    Key: destKey,
    CopySource: `${bucketName}/${sourceKey}`,
  });

  return s3Client.send(command);
}

/**
 * Retrieves object metadata from S3.
 *
 * @param {{ s3Client: S3Client, bucketName: string }} deps
 * @param {string} key - S3 object key
 * @returns {{ contentType, contentLength, eTag, lastModified, metadata }}
 */
export async function headObject(deps, key) {
  const { s3Client, bucketName } = deps;

  const command = new HeadObjectCommand({
    Bucket: bucketName,
    Key: key,
  });

  const response = await s3Client.send(command);

  return {
    contentType: response.ContentType,
    contentLength: response.ContentLength,
    eTag: response.ETag,
    lastModified: response.LastModified,
    metadata: response.Metadata,
  };
}
