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
  const handler = async (event) => {
    return {
      statusCode: 501,
      body: JSON.stringify({ error: 'Not implemented' }),
    };
  };

  const triggerHandler = async (event) => {
    return {
      statusCode: 501,
      body: JSON.stringify({ error: 'Not implemented' }),
    };
  };

  return { handler, triggerHandler };
}
