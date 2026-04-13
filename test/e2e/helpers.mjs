import { S3Client } from '@aws-sdk/client-s3';
import { createStorage } from '../../src/index.mjs';
import { createPool } from '../../src/db/connection.mjs';

/**
 * In-memory S3 mock backed by a real S3Client instance.
 * Uses real credentials/region so that getSignedUrl()
 * from @aws-sdk/s3-request-presigner works, but
 * intercepts send() to use an in-memory store.
 */
function createMockS3Client() {
  const store = new Map();

  const client = new S3Client({
    region: 'us-east-1',
    credentials: {
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    },
  });

  client._store = store;
  client.send = async (command) => {
    const name = command.constructor?.name || command.name;

    if (name === 'PutObjectCommand') {
      const input = command.input;
      store.set(input.Key, {
        Body: input.Body,
        ContentType: input.ContentType,
        ContentMD5: input.ContentMD5,
        Metadata: input.Metadata || {},
      });
      return {};
    }

    if (name === 'DeleteObjectsCommand') {
      const input = command.input;
      for (const obj of input.Delete.Objects) {
        store.delete(obj.Key);
      }
      return { Deleted: input.Delete.Objects };
    }

    if (name === 'CopyObjectCommand') {
      const input = command.input;
      const sourceKey = input.CopySource.replace(
        /^[^/]+\//, '',
      );
      const source = store.get(sourceKey);
      if (source) {
        store.set(input.Key, { ...source });
      }
      return {};
    }

    if (name === 'HeadObjectCommand') {
      const input = command.input;
      const obj = store.get(input.Key);
      if (!obj) {
        const err = new Error('NoSuchKey');
        err.name = 'NotFound';
        throw err;
      }
      return {
        ContentType: obj.ContentType,
        ContentLength: obj.Body?.length ?? 0,
        ETag: '"mock-etag"',
        LastModified: new Date(),
        Metadata: obj.Metadata,
      };
    }

    return {};
  };

  return client;
}

/**
 * Creates a test handler with default test config.
 * Returns { handler, triggerHandler, pool }.
 *
 * The pool is a separate connection for seeding test data
 * directly when handlers for other endpoints are stubs.
 */
export function createTestHandler(opts = {}) {
  const pool = createPool();
  const s3Client = createMockS3Client();
  const config = {
    bucket: 'test-bucket',
    region: 'us-east-1',
    pool,
    s3Client,
    ...opts,
  };
  const storage = createStorage(config);
  return { ...storage, pool, s3Client };
}

/**
 * Builds an API Gateway event object.
 */
export function buildEvent({ method = 'GET', path = '/', headers = {}, body, query } = {}) {
  const fullPath = path.startsWith('/storage/v1') ? path : `/storage/v1${path}`;
  return {
    httpMethod: method,
    path: fullPath,
    headers: {
      authorization: 'Bearer test-jwt-token',
      ...headers,
    },
    body: body != null && typeof body === 'object' && !Buffer.isBuffer(body)
      ? JSON.stringify(body)
      : body ?? null,
    queryStringParameters: query || null,
    requestContext: {
      authorizer: {
        role: 'authenticated',
        userId: 'test-user-id',
        email: 'test@test.com',
      },
    },
  };
}

/**
 * Builds an API Gateway event for anonymous user.
 */
export function buildAnonEvent(opts = {}) {
  const event = buildEvent(opts);
  event.headers = { ...event.headers };
  delete event.headers.authorization;
  event.requestContext = {
    authorizer: {
      role: 'anon',
      userId: '',
      email: '',
    },
  };
  return event;
}

/**
 * Builds an API Gateway event for service_role user.
 */
export function buildServiceEvent(opts = {}) {
  const event = buildEvent(opts);
  event.requestContext = {
    authorizer: {
      role: 'service_role',
      userId: 'service-user-id',
      email: 'service@test.com',
    },
  };
  return event;
}

/**
 * Parses JSON body from a Lambda response.
 */
export function parseBody(response) {
  return JSON.parse(response.body);
}
