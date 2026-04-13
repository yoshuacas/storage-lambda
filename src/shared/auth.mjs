import { forbidden } from './errors.mjs';

/**
 * Extracts user info from the Lambda authorizer context.
 */
export function extractUser(event) {
  const auth = event.requestContext?.authorizer || {};
  return {
    role: auth.role || 'anon',
    userId: auth.userId || '',
    email: auth.email || '',
  };
}

/**
 * Builds the Cedar request object from user, action, and resource.
 */
export function buildCedarRequest({ user, action, resource }) {
  const principal = user.userId
    ? `PgrestLambda::User::"${user.userId}"`
    : `PgrestLambda::Role::"${user.role}"`;

  const cedarAction = `PgrestLambda::Action::"${action}"`;

  const cedarResource = resource.path
    ? `PgrestLambda::StorageObject::"${resource.bucket}/${resource.path}"`
    : `PgrestLambda::StorageBucket::"${resource.bucket}"`;

  return { principal, action: cedarAction, resource: cedarResource };
}

/**
 * Evaluates Cedar policy for the given user, action, and resource.
 *
 * @param {object} opts
 * @param {object} opts.user - { role, userId, email }
 * @param {string} opts.action - Cedar action (e.g. storage.upload)
 * @param {object} opts.resource - { bucket, path? }
 * @param {function} [opts.cedarEvaluator] - async (request) => { allowed }
 */
export async function authorize({ user, action, resource, cedarEvaluator }) {
  if (user.role === 'service_role') return;

  if (!cedarEvaluator) return;

  const request = buildCedarRequest({ user, action, resource });
  const result = await cedarEvaluator(request);

  if (!result.allowed) {
    throw forbidden('Access denied');
  }
}
