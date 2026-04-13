import { createStorage } from '../../src/index.mjs';
import { createPool } from '../../src/db/connection.mjs';

/**
 * Creates a test handler with default test config.
 * Returns { handler, triggerHandler, pool }.
 *
 * The pool is a separate connection for seeding test data
 * directly when handlers for other endpoints are stubs.
 */
export function createTestHandler(opts = {}) {
  const config = {
    bucket: 'test-bucket',
    region: 'us-east-1',
    ...opts,
  };
  const storage = createStorage(config);
  const pool = createPool();
  return { ...storage, pool };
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
