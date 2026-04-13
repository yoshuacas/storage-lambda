import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { authorize, buildCedarRequest } from './auth.mjs';

describe('authorize', () => {
  it('service_role skips Cedar evaluation', async () => {
    let called = false;
    const cedarEvaluator = () => {
      called = true;
      return { allowed: false };
    };

    await authorize({
      user: { role: 'service_role', userId: 'svc', email: '' },
      action: 'storage.upload',
      resource: { bucket: 'test' },
      cedarEvaluator,
    });

    assert.equal(called, false, 'evaluator should not be called');
  });

  it('denied evaluation throws forbidden error', async () => {
    const cedarEvaluator = () => ({ allowed: false });

    await assert.rejects(
      () => authorize({
        user: { role: 'authenticated', userId: 'u1', email: '' },
        action: 'storage.upload',
        resource: { bucket: 'test' },
        cedarEvaluator,
      }),
      (err) => {
        assert.equal(err.statusCode, '403');
        assert.equal(err.message, 'Access denied');
        return true;
      },
    );
  });

  it('allowed evaluation does not throw', async () => {
    const cedarEvaluator = () => ({ allowed: true });

    await authorize({
      user: { role: 'authenticated', userId: 'u1', email: '' },
      action: 'storage.download',
      resource: { bucket: 'test', path: 'file.jpg' },
      cedarEvaluator,
    });
  });

  it('missing cedarEvaluator permits by default', async () => {
    await authorize({
      user: { role: 'authenticated', userId: 'u1', email: '' },
      action: 'storage.upload',
      resource: { bucket: 'test' },
      cedarEvaluator: undefined,
    });
  });
});

describe('buildCedarRequest', () => {
  it('builds User principal when userId is present', () => {
    const req = buildCedarRequest({
      user: { role: 'authenticated', userId: 'u1', email: '' },
      action: 'storage.upload',
      resource: { bucket: 'avatars' },
    });

    assert.equal(req.principal, 'PgrestLambda::User::"u1"');
    assert.equal(req.action, 'PgrestLambda::Action::"storage.upload"');
    assert.equal(
      req.resource,
      'PgrestLambda::StorageBucket::"avatars"',
    );
  });

  it('builds Role principal when userId is empty', () => {
    const req = buildCedarRequest({
      user: { role: 'anon', userId: '', email: '' },
      action: 'storage.list',
      resource: { bucket: 'public' },
    });

    assert.equal(req.principal, 'PgrestLambda::Role::"anon"');
  });

  it('builds StorageObject resource when path is present', () => {
    const req = buildCedarRequest({
      user: { role: 'authenticated', userId: 'u1', email: '' },
      action: 'storage.download',
      resource: { bucket: 'avatars', path: 'folder/file.jpg' },
    });

    assert.equal(
      req.resource,
      'PgrestLambda::StorageObject::"avatars/folder/file.jpg"',
    );
  });
});
