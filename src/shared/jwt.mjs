import { createHmac } from 'node:crypto';

function base64url(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64urlEncode(obj) {
  return base64url(JSON.stringify(obj));
}

function base64urlDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(Buffer.from(padded, 'base64').toString());
}

/**
 * Signs a JWT payload with HMAC-SHA256.
 *
 * @param {object} payload - JWT payload (sub, bucket, path, exp, iat)
 * @param {string} secret - HMAC secret
 * @returns {string} Signed JWT
 */
export function signToken(payload, secret) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const fullPayload = { iat: now, ...payload };

  const headerB64 = base64urlEncode(header);
  const payloadB64 = base64urlEncode(fullPayload);
  const signature = createHmac('sha256', secret)
    .update(`${headerB64}.${payloadB64}`)
    .digest();

  return `${headerB64}.${payloadB64}.${base64url(signature)}`;
}

/**
 * Verifies and decodes a JWT signed with HMAC-SHA256.
 *
 * @param {string} token - JWT string
 * @param {string} secret - HMAC secret
 * @returns {object|null} Decoded payload, or null if invalid/expired
 */
export function verifyToken(token, secret) {
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;

  const expected = createHmac('sha256', secret)
    .update(`${headerB64}.${payloadB64}`)
    .digest();

  const actual = Buffer.from(
    sigB64.replace(/-/g, '+').replace(/_/g, '/'),
    'base64',
  );

  if (expected.length !== actual.length) return null;
  // Constant-time comparison
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected[i] ^ actual[i];
  }
  if (diff !== 0) return null;

  try {
    const payload = base64urlDecode(payloadB64);
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}
