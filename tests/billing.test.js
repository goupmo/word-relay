import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createBilling } from '../server/billing.js';
import { start } from '../server/server.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const env = {
  PLAY_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'svc@x.iam.gserviceaccount.com', private_key: privateKey }),
  PLAY_PACKAGE_NAME: 'com.example.app',
  PLAY_AD_FREE_SKU: 'remove_ads',
};
const TOKEN = 'a'.repeat(40);

// Fake Google: records calls, answers the token exchange, the purchase lookup and the acknowledge.
function fakeGoogle(purchase) {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? 'GET' });
    const u = String(url);
    if (u.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'tok', expires_in: 3600 });
    if (u.endsWith(':acknowledge')) return new Response('{}', { status: 200 });
    return purchase ? Response.json(purchase) : new Response('{}', { status: 404 });
  };
  return { fetchFn, calls };
}

test('billing is off without credentials and refuses everything', async () => {
  const b = createBilling({ env: {} });
  assert.equal(b.enabled, false);
  assert.deepEqual(await b.verifyAdFree(TOKEN, 'remove_ads'), { ok: false, reason: 'billing_off' });
});

test('a paid, unacknowledged purchase is verified and acknowledged', async () => {
  const g = fakeGoogle({ purchaseState: 0, acknowledgementState: 0 });
  const b = createBilling({ env, fetchFn: g.fetchFn });
  assert.equal(b.enabled, true);
  assert.deepEqual(await b.verifyAdFree(TOKEN, 'remove_ads'), { ok: true });
  assert.ok(g.calls.some((c) => c.url.endsWith(':acknowledge') && c.method === 'POST'));
});

test('an already acknowledged purchase is not acknowledged twice', async () => {
  const g = fakeGoogle({ purchaseState: 0, acknowledgementState: 1 });
  const b = createBilling({ env, fetchFn: g.fetchFn });
  assert.equal((await b.verifyAdFree(TOKEN, 'remove_ads')).ok, true);
  assert.ok(!g.calls.some((c) => c.url.endsWith(':acknowledge')));
});

test('canceled, pending, unknown and mismatched purchases are rejected', async () => {
  for (const state of [1, 2]) {
    const b = createBilling({ env, fetchFn: fakeGoogle({ purchaseState: state, acknowledgementState: 0 }).fetchFn });
    assert.equal((await b.verifyAdFree(TOKEN, 'remove_ads')).ok, false);
  }
  const unknown = createBilling({ env, fetchFn: fakeGoogle(null).fetchFn });
  assert.equal((await unknown.verifyAdFree(TOKEN, 'remove_ads')).reason, 'not_found');
  const b = createBilling({ env, fetchFn: fakeGoogle({ purchaseState: 0, acknowledgementState: 1 }).fetchFn });
  assert.equal((await b.verifyAdFree(TOKEN, 'other_sku')).reason, 'bad_product');
  assert.equal((await b.verifyAdFree('short', 'remove_ads')).reason, 'bad_token');
  assert.equal((await b.verifyAdFree({}, 'remove_ads')).reason, 'bad_token');
});

test('a Google outage fails closed instead of granting', async () => {
  const b = createBilling({ env, fetchFn: async () => { throw new Error('down'); } });
  assert.deepEqual(await b.verifyAdFree(TOKEN, 'remove_ads'), { ok: false, reason: 'verify_error' });
});

test('HTTP endpoints: status, verification, bad input, wrong method', async (t) => {
  const g = fakeGoogle({ purchaseState: 0, acknowledgementState: 1 });
  const server = await start(0, createBilling({ env, fetchFn: g.fetchFn }));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.deepEqual(await (await fetch(`${base}/api/billing`)).json(), { enabled: true, sku: 'remove_ads' });
  assert.equal((await fetch(`${base}/api/verify-purchase`)).status, 405);
  const post = (body) => fetch(`${base}/api/verify-purchase`, { method: 'POST', body });
  assert.equal((await post('not json')).status, 400);
  assert.deepEqual(await (await post(JSON.stringify({ token: TOKEN, sku: 'remove_ads' }))).json(), { ok: true });
  assert.equal((await (await post(JSON.stringify({ token: TOKEN, sku: 'nope' }))).json()).ok, false);
});

test('HTTP: billing disabled by default and verification rate limited', async (t) => {
  const server = await start(0, createBilling({ env: {} }));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.deepEqual(await (await fetch(`${base}/api/billing`)).json(), { enabled: false, sku: null });
  let last;
  for (let i = 0; i < 12; i++) last = await fetch(`${base}/api/verify-purchase`, { method: 'POST', body: '{}' });
  assert.equal(last.status, 429);
});
