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
 * Placeholder Cedar policy evaluator.
 * Always permits. Real implementation in Task 15.
 */
export async function authorize() {
  // permits all actions until Cedar integration
}
