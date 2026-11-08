import { test } from 'node:test';
import assert from 'node:assert/strict';
import { submitAccount } from './account-submission.ts';
import { request } from './request.ts';

// These exercise the controller actually called by page.tsx, with real request
// serialization and injected HTTP/state boundaries; they are not browser E2E.
const credentials = { username: 'owner', password: 'disposable-password' };
function harness(t, responses) {
  const state = { setupRequired: true, ...credentials, bootstrapSecret: 'disposable-bootstrap', busy: false, error: '', notice: '', user: null, token: '' };
  const callbacks = Object.fromEntries(Object.keys(state).map(key => [`set${key[0].toUpperCase()}${key.slice(1)}`, value => { state[key] = value; }]));
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    calls.push({ path, init });
    if (path === '/api/v1/setup/status') assert.equal(state.bootstrapSecret, '', 'secret cleared before recovery request');
    assert.equal(init.cache, 'no-store');
    assert.ok(responses.length, 'unexpected transport request');
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
  });
  return { state, calls, async submit() {
    await submitAccount({ ...state }, request, callbacks);
    assert.equal(state.bootstrapSecret, '', 'secret cleared after every attempt');
    assert.equal(state.busy, false, 'pending state released');
  } };
}
function assertSetup(call) {
  assert.equal(call.path, '/api/v1/setup');
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.headers.get('x-flowstate-bootstrap-secret'), 'disposable-bootstrap');
  assert.equal(call.init.headers.has('authorization'), false);
  assert.deepEqual(JSON.parse(call.init.body), credentials);
}

test('successful setup clears secret/password and subsequent login omits bootstrap entirely', async t => {
  const h = harness(t, [{ status: 201, body: { username: 'owner' } }, { body: { token: 'disposable-session', user: { username: 'owner', display_name: 'owner' } } }]);
  await h.submit();
  assertSetup(h.calls[0]);
  assert.equal(h.state.setupRequired, false);
  assert.equal(h.state.password, '');
  assert.match(h.state.notice, /dibuat/);
  h.state.password = credentials.password;
  h.state.bootstrapSecret = 'must-not-leak-even-if-present';
  await h.submit();
  assert.equal(h.calls[1].path, '/api/v1/session');
  assert.equal(h.calls[1].init.headers.has('x-flowstate-bootstrap-secret'), false);
  assert.deepEqual(JSON.parse(h.calls[1].init.body), credentials);
  assert.equal(h.state.token, 'disposable-session');
  assert.equal(h.state.user.username, 'owner');
  assert.equal(h.state.password, '');
});

test('403 keeps the generic authorization error without status probe or secret echo', async t => {
  const h = harness(t, [{ status: 403, body: { error: { message: 'forbidden' } } }]);
  await h.submit();
  assertSetup(h.calls[0]);
  assert.equal(h.calls.length, 1);
  assert.equal(h.state.error, 'forbidden');
  assert.equal(h.state.setupRequired, true);
  assert.equal(h.state.password, credentials.password);
});

for (const [name, failure] of [
  ['network response loss after commit', new TypeError('fetch failed')],
  ['409 conflict', { status: 409, body: { error: { message: 'conflict' } } }],
  ['server error with uncertain outcome', { status: 500, body: { error: { message: 'internal error' } } }],
  ['unreadable success response', { status: 201, body: undefined }],
]) {
  test(`${name} refreshes status and moves to login without claiming this attempt created the owner`, async t => {
    const h = harness(t, [failure, { body: { setup_required: false } }]);
    await h.submit();
    assertSetup(h.calls[0]);
    assert.equal(h.calls[1]?.path, '/api/v1/setup/status');
    assert.equal(h.calls[1].init.headers.has('x-flowstate-bootstrap-secret'), false);
    assert.equal(h.state.setupRequired, false);
    assert.equal(h.state.password, '');
    assert.equal(h.state.error, '');
    assert.match(h.state.notice, /Masuk/);
    assert.doesNotMatch(h.state.notice, /dibuat/);
  });
}

test('lost response but still-empty status allows explicit retry with newly entered bootstrap', async t => {
  const h = harness(t, [new TypeError('fetch failed'), { body: { setup_required: true } }]);
  await h.submit();
  assert.equal(h.calls[1]?.path, '/api/v1/setup/status');
  assert.equal(h.state.setupRequired, true);
  assert.equal(h.state.password, credentials.password);
  assert.match(h.state.error, /belum selesai/i);
  assert.equal(h.state.notice, '');
});

for (const failure of [new TypeError('fetch failed'), { status: 409, body: {} }]) {
  test(`status refresh failure after ${failure instanceof Error ? 'response loss' : '409'} explains uncertainty and reload recovery`, async t => {
    const h = harness(t, [failure, new TypeError('status unavailable')]);
    await h.submit();
    assert.equal(h.calls[1]?.path, '/api/v1/setup/status');
    assert.equal(h.state.setupRequired, true);
    assert.match(h.state.error, /belum dapat dipastikan/i);
    assert.match(h.state.error, /Muat ulang/);
    assert.equal(h.state.notice, '');
    assert.equal(h.state.token, '');
  });
}

test('unusable status payload is a refresh failure, not proof of initialization', async t => {
  const h = harness(t, [new TypeError('fetch failed'), { body: {} }]);
  await h.submit();
  assert.equal(h.state.setupRequired, true);
  assert.match(h.state.error, /belum dapat dipastikan/i);
  assert.match(h.state.error, /Muat ulang/);
  assert.equal(h.state.notice, '');
});

test('failed login never triggers setup recovery or sends bootstrap', async t => {
  const h = harness(t, [{ status: 403, body: { error: { message: 'forbidden' } } }]);
  h.state.setupRequired = false;
  await h.submit();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].path, '/api/v1/session');
  assert.equal(h.calls[0].init.headers.has('x-flowstate-bootstrap-secret'), false);
  assert.equal(h.state.error, 'forbidden');
});
