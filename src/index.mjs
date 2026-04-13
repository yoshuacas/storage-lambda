import { route } from './router.mjs';
import { StorageError } from './shared/errors.mjs';
import { createPool } from './db/connection.mjs';
import { createS3Client } from './s3/client.mjs';
import { createTriggerHandler } from './trigger/index.mjs';

/**
 * Creates a storage API instance.
 *
 * @param {object} config
 * @param {string} config.bucket - S3 bucket name
 * @param {string} config.region - AWS region
 * @param {function} [config.cedarEvaluator] - Cedar policy evaluator
 * @returns {{ handler: function, triggerHandler: function }}
 */
export function createStorage(config = {}) {
  const { bucket, region, cedarEvaluator } = config;

  // Lazy-initialized dependencies
  let pool = null;
  let s3Client = null;
  let initialized = false;

  function initialize() {
    if (initialized) return;
    pool = config.pool || createPool({ region });
    s3Client = config.s3Client || createS3Client(region);
    initialized = true;
  }

  const handler = async (event) => {
    try {
      initialize();
      const deps = { pool, s3Client, bucketName: bucket, cedarEvaluator };
      const result = await route(event, deps);
      return result;
    } catch (err) {
      if (err instanceof StorageError) {
        return {
          statusCode: Number(err.statusCode),
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: JSON.stringify(err.toJSON()),
        };
      }
      return {
        statusCode: 500,
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify({
          statusCode: '500',
          error: 'Internal Server Error',
          message: 'An unexpected error occurred',
        }),
      };
    }
  };

  const triggerHandler = async (event) => {
    initialize();
    const handle = createTriggerHandler({ pool, s3Client });
    return handle(event);
  };

  return { handler, triggerHandler };
}
