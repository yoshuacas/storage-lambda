import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { signToken, verifyToken } from './jwt.mjs';

const SECRET = 'test-secret-key';

describe('JWT utilities', () => {
  it('signToken produces valid JWT structure', () => {
    const token = signToken({ sub: 'user-1' }, SECRET);
    const parts = token.split('.');
    assert.equal(parts.length, 3, 'JWT must have 3 parts');

    // Decode header
    const header = JSON.parse(
      Buffer.from(parts[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(),
    );
    assert.equal(header.alg, 'HS256');
    assert.equal(header.typ, 'JWT');

    // Decode payload
    const payload = JSON.parse(
      Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(),
    );
    assert.equal(payload.sub, 'user-1');
    assert.ok(typeof payload.iat === 'number', 'iat must be a number');
  });

  it('verifyToken accepts valid token', () => {
    const token = signToken(
      { sub: 'user-1', exp: Math.floor(Date.now() / 1000) + 3600 },
      SECRET,
    );
    const payload = verifyToken(token, SECRET);
    assert.ok(payload, 'payload should not be null');
    assert.equal(payload.sub, 'user-1');
  });

  it('verifyToken rejects expired token', () => {
    const token = signToken(
      { sub: 'user-1', exp: Math.floor(Date.now() / 1000) - 10 },
      SECRET,
    );
    const payload = verifyToken(token, SECRET);
    assert.equal(payload, null, 'expired token should return null');
  });

  it('verifyToken rejects tampered token', () => {
    const token = signToken(
      { sub: 'user-1', exp: Math.floor(Date.now() / 1000) + 3600 },
      SECRET,
    );
    // Tamper with the payload
    const parts = token.split('.');
    const decoded = JSON.parse(
      Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(),
    );
    decoded.sub = 'hacker';
    const tampered = Buffer.from(JSON.stringify(decoded))
      .toString('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
    const tamperedToken = `${parts[0]}.${tampered}.${parts[2]}`;

    const payload = verifyToken(tamperedToken, SECRET);
    assert.equal(payload, null, 'tampered token should return null');
  });
});
