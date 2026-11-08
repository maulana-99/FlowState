import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from './request.ts';

test('preserves HTTP status for setup conflict recovery without echoing request secrets', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: { message: 'already initialized' } }), { status: 409 }));
  await assert.rejects(request('/api/v1/setup', undefined, { method: 'POST' }), error => {
    assert.equal(error.status, 409);
    assert.equal(error.message, 'already initialized');
    return true;
  });
});

test('setup sends bootstrap only as an explicit header, never a URL or body field', async (t) => {
  const bootstrap = 'disposable-test-only';
  const body = JSON.stringify({ username: 'owner', password: 'disposable-password' });
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(path, '/api/v1/setup');
    assert.equal(init.headers.get('x-flowstate-bootstrap-secret'), bootstrap);
    assert.equal(init.headers.has('authorization'), false);
    assert.equal(init.body, body);
    assert.equal(init.cache, 'no-store');
    return new Response(JSON.stringify({ username: 'owner' }), { status: 201 });
  });
  assert.deepEqual(await request('/api/v1/setup', undefined, { method: 'POST', headers: { 'x-flowstate-bootstrap-secret': bootstrap }, body }), { username: 'owner' });
});

test('session calls do not inherit bootstrap headers from earlier setup calls', async (t) => {
  t.mock.method(globalThis, 'fetch', async (_path, init) => {
    assert.equal(init.headers.has('x-flowstate-bootstrap-secret'), false);
    return new Response(null, { status: 204 });
  });
  assert.equal(await request('/api/v1/session', undefined, { method: 'POST' }), undefined);
});
