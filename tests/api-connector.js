import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ApiConnectorRegistry, TokenBucketLimiter, executeWithRetry } from '../src/api-connector.js';
import { SecretVault } from '../src/secret-vault.js';

const dir = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'va-connector-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const vault = () => { const rows = new Map(); return { rows, async get(k) { return rows.has(k) ? structuredClone(rows.get(k)) : null; }, async has(k) { return rows.has(k); },
  async set(k, v) { rows.set(k, structuredClone(v)); }, async delete(k) { return rows.delete(k); }, async listKeys(prefix) { return [...rows.keys()].filter(k => k.startsWith(prefix)); } }; };
const action = { risk_tier: 'commit', reversible: true, transport: 'api' };
const define = (r, extra = {}) => r.register({ id: 'test-api', name: 'Test API', auth_type: 'api_key', actions: { update: action, open: { ...action, transport: 'browser_only' } },
  sync: async () => ({ records: [] }), execute: async () => ({ ok: true, version: 2 }), getDeepLink: () => 'https://example.org/item', ...extra });
const make = (t, extra = {}) => new ApiConnectorRegistry({ dataDir: dir(t), secretVault: vault(), ...extra });

test('Credentials use exact per-identity Vault keys, return no secrets and clear independently', async t => {
  const v = vault(), r = make(t, { secretVault: v }), seen = [];
  define(r, { sync: async ctx => { seen.push([ctx.profileId, ctx.credentials.token]); return { records: [], next_cursor: ctx.profileId }; } });
  await r.saveCredentials('profile-a', 'test-api', { token: 'private-value-a' }); await r.saveCredentials('profile-b', 'test-api', { token: 'private-value-b' });
  assert.deepEqual([...v.rows.keys()], ['connector/profile-a/test-api', 'connector/profile-b/test-api']);
  await r.syncProfileConnector({ profileId: 'profile-a', connectorId: 'test-api' }); await r.syncProfileConnector({ profileId: 'profile-b', connectorId: 'test-api' });
  assert.deepEqual(seen, [['profile-a', 'private-value-a'], ['profile-b', 'private-value-b']]);
  assert.doesNotMatch(JSON.stringify(r.listBindings()), /private-value/);
  await r.clearCredentials('profile-a', 'test-api'); assert.equal(await r.hasCredentials('profile-a', 'test-api'), false); assert.equal(await r.hasCredentials('profile-b', 'test-api'), true);
  await assert.rejects(r.syncProfileConnector({ profileId: 'profile-a', connectorId: 'test-api' }), { code: 'CONNECTOR_CREDENTIAL_REQUIRED' });
  await r.clearProfile('profile-a'); assert.equal(r.listBindings({ profileId: 'profile-a' }).length, 0); assert.equal(r.listBindings({ profileId: 'profile-b' }).length, 1);
});

test('SecretVault integration stores encrypted credentials and keeps binding checkpoints plaintext-free', async t => {
  const dataDir = dir(t), crypto = { isAsyncEncryptionAvailable: async () => true, getSelectedStorageBackend: () => 'test_secure',
    encryptStringAsync: async s => Buffer.from(s).map(b => b ^ 85), decryptStringAsync: async b => ({ result: Buffer.from(b).map(x => x ^ 85).toString() }) };
  const r = new ApiConnectorRegistry({ dataDir, secretVault: new SecretVault(dataDir, crypto) }); define(r);
  await r.saveCredentials('default', 'test-api', { token: 'encrypted-test-value' });
  assert.equal(await r.hasCredentials('default', 'test-api'), true); assert.doesNotMatch(fs.readFileSync(r.file, 'utf8'), /encrypted-test-value|"token"/);
  assert.doesNotMatch(fs.readFileSync(path.join(dataDir, 'secrets.vault'), 'utf8'), /encrypted-test-value/);
});

test('Independent token buckets never block another identity; refill and wait cost are deterministic', async t => {
  let now = 0, release; const r = make(t, { nowFn: () => now, sleepFn: ms => new Promise(resolve => release = () => { now += ms; resolve(); }) });
  define(r, { requires_credentials: false, rate_limit: { capacity: 1, refillPerSec: 1 } });
  await r.syncProfileConnector({ profileId: 'profile-a', connectorId: 'test-api' });
  const blocked = r.syncProfileConnector({ profileId: 'profile-a', connectorId: 'test-api' }); await new Promise(setImmediate);
  assert.equal(typeof release, 'function'); assert.equal((await r.syncProfileConnector({ profileId: 'profile-b', connectorId: 'test-api' })).records.length, 0);
  release(); await blocked;
  const b = new TokenBucketLimiter({ capacity: 2, refillPerSec: 2, nowFn: () => now }); assert(b.tryConsume(2)); assert.equal(b.waitMs(), 500); assert.equal(b.tryConsume(), false);
  now += 500; assert(b.tryConsume()); assert.throws(() => b.tryConsume(3), { code: 'CONNECTOR_RATE_LIMIT_INVALID' });
});

test('Retry honors clamped Retry-After, exponential fallback, retry limits and auth refusal', async () => {
  let calls = 0; const waits = [];
  assert.equal(await executeWithRetry(() => { if (calls++ < 2) throw Object.assign(Error('secret'), { status: 429, retryAfterMs: 50000 }); return 7; }, { maxDelayMs: 10, sleepFn: async n => waits.push(n) }), 7);
  assert.deepEqual(waits, [10, 10]); calls = 0; waits.length = 0;
  await assert.rejects(executeWithRetry(() => { calls++; throw Object.assign(Error(), { code: 'CONNECTOR_RATE_LIMITED' }); }, { maxRetries: 2, sleepFn: async n => waits.push(n) }), { code: 'CONNECTOR_RATE_LIMITED' });
  assert.equal(calls, 3); assert.deepEqual(waits, [250, 500]);
  for (const status of [401, 403]) { let n = 0; await assert.rejects(executeWithRetry(() => { n++; throw Object.assign(Error('credential text'), { status }); }), { code: 'CONNECTOR_AUTH_EXPIRED' }); assert.equal(n, 1); }
});

test('Real shared HTTP wrapper preserves 429 Retry-After and 401 status with no raw error echo', async t => {
  let calls = 0, status = 429; const waits = [], r = make(t, { sleepFn: async n => waits.push(n), fetchImpl: async () => {
    calls++; return new Response(calls === 1 ? '{}' : '{"records":[]}', { status: calls === 1 ? status : 200, headers: { 'retry-after': '0.01' } });
  } });
  define(r, { requires_credentials: false, sync: ({ fetch }) => fetch('https://example.org/data') });
  await r.syncProfileConnector({ profileId: 'default', connectorId: 'test-api' }); assert.deepEqual(waits, [10]);
  calls = 0; status = 401; await assert.rejects(r.syncProfileConnector({ profileId: 'profile-b', connectorId: 'test-api' }), { code: 'CONNECTOR_AUTH_EXPIRED' });
  assert.equal(calls, 1); assert.equal(r.listBindings({ profileId: 'profile-b' })[0].auth_status, 'expired');
});

test('Browser-only actions reject API dispatch and return validated HTTPS deep links', async t => {
  let calls = 0; const r = make(t); define(r, { execute: () => { calls++; } });
  await assert.rejects(r.executeAction({ profileId: 'default', connectorId: 'test-api', actionType: 'open', item: {} }), e => e.code === 'CONNECTOR_BROWSER_ONLY' && e.deep_link_url === 'https://example.org/item');
  await assert.rejects(r.executeAction({ profileId: 'default', connectorId: 'test-api', actionType: 'unknown', item: {} }), { code: 'CONNECTOR_ACTION_UNSUPPORTED' }); assert.equal(calls, 0);
});

test('Nested credential reflection, dangerous URLs, malformed credentials and definitions fail closed', async t => {
  const r = make(t); define(r, { sync: ({ credentials }) => ({ records: [{ note: credentials.nested.token }] }) });
  await r.saveCredentials('default', 'test-api', { nested: { token: 'nested-private-value' } });
  await assert.rejects(r.syncProfileConnector({ profileId: 'default', connectorId: 'test-api' }), { code: 'MODULE_SECRET_REFLECTION' });
  for (const credentials of [{}, [], { token: 'bad\nvalue' }, JSON.parse('{"__proto__":{}}'), { token: 'x'.repeat(16385) }])
    assert.throws(() => r.saveCredentials('default', 'test-api', credentials), { code: 'CONNECTOR_CREDENTIAL_INVALID' });
  for (const url of ['http://example.org', 'https://127.0.0.1/', 'https://localhost/', 'https://example.org/?token=secret']) {
    const next = make(t); define(next, { requires_credentials: false, sync: ({ fetch }) => fetch(url) }); await assert.rejects(next.syncProfileConnector({ profileId: 'default', connectorId: 'test-api' }));
  }
  assert.throws(() => define(r), { code: 'CONNECTOR_DEFINITION_INVALID' }); assert.throws(() => define(make(t), { id: '../bad' }), { code: 'CONNECTOR_DEFINITION_INVALID' });
  assert.throws(() => define(make(t), { actions: { update: { ...action, risk_tier: 'automatic' } } }), { code: 'CONNECTOR_DEFINITION_INVALID' });
});

test('Results, cursor state, clone metadata and clearProfile do not leak or borrow credentials', async t => {
  const r = make(t); define(r, { requires_credentials: false, sync: () => ({ records: [], next_cursor: 'page-two', replace_existing: true }) });
  const metadata = r.get('test-api'); metadata.actions.update.transport = 'browser_only'; assert.equal(r.get('test-api').actions.update.transport, 'api');
  await r.syncProfileConnector({ profileId: 'default', connectorId: 'test-api' });
  const restored = new ApiConnectorRegistry({ dataDir: path.dirname(r.file), secretVault: r.secretVault }); assert.equal(restored.listBindings()[0].cursor, 'page-two');
  const result = await r.executeAction({ profileId: 'default', connectorId: 'test-api', actionType: 'update', item: {} }); assert.equal(result.ok, true);
  const list = r.listBindings(); list[0].cursor = 'mutated'; assert.equal(r.listBindings()[0].cursor, 'page-two'); await r.clearProfile('default'); assert.equal(r.listBindings().length, 0);
  assert(r.unregister('test-api')); assert.deepEqual(r.list(), []);
});

test('Binding store is atomic, mode 0600 where supported, and corrupt or sensitive checkpoints are rejected', async t => {
  const r = make(t); define(r); await r.saveCredentials('default', 'test-api', { token: 'private-token' });
  if (process.platform !== 'win32') assert.equal(fs.statSync(r.file).mode & 0o777, 0o600);
  const old = fs.readFileSync(r.file), rename = fs.renameSync;
  try { fs.renameSync = () => { throw Error('atomic replacement failure'); }; await assert.rejects(r.clearCredentials('default', 'test-api')); }
  finally { fs.renameSync = rename; }
  assert.deepEqual(fs.readFileSync(r.file), old); assert(!fs.readdirSync(path.dirname(r.file)).some(x => x.endsWith('.tmp')));
  for (const payload of ['{', '{"version":1,"bindings":[],"token":"bad"}', '{"version":1,"bindings":[{}]}', '{"version":1,"bindings":[],"__proto__":{}}']) {
    fs.writeFileSync(r.file, payload); assert.throws(() => new ApiConnectorRegistry({ dataDir: path.dirname(r.file) }), { code: 'CONNECTOR_STATE_INVALID' }); assert.equal(fs.readFileSync(r.file, 'utf8'), payload);
  }
});

test('Clearing a profile during sync invalidates in-flight state instead of resurrecting it', async t => {
  let release; const r = make(t); define(r, { requires_credentials: false, sync: () => new Promise(resolve => release = resolve) });
  const sync = r.syncProfileConnector({ profileId: 'default', connectorId: 'test-api' }); await new Promise(setImmediate); await r.clearProfile('default');
  release({ records: [] }); await assert.rejects(sync, { code: 'CONNECTOR_CHANGED' }); assert.equal(r.listBindings().length, 0);
});

test('Oversized sync results, reflected cursors and credential backend errors are sanitized', async t => {
  const r = make(t); define(r, { requires_credentials: false, sync: () => ({ records: Array.from({ length: 5001 }, () => ({})) }) });
  await assert.rejects(r.syncProfileConnector({ profileId: 'default', connectorId: 'test-api' }), { code: 'CONNECTOR_RESULT_INVALID' });
  r.unregister('test-api'); define(r, { sync: ({ credentials }) => ({ records: [], next_cursor: credentials.token }) });
  await r.saveCredentials('default', 'test-api', { token: 'private-cursor-value' });
  await assert.rejects(r.syncProfileConnector({ profileId: 'default', connectorId: 'test-api' }), { code: 'MODULE_SECRET_REFLECTION' });
  assert.doesNotMatch(fs.readFileSync(r.file, 'utf8'), /private-cursor-value/);
  const attempted = []; r.secretVault.delete = async key => { attempted.push(key); throw Error('private-backend-text'); };
  define(r, { id: 'other-api' }); await assert.rejects(r.clearProfile('default'), { code: 'CONNECTOR_CREDENTIAL_UNAVAILABLE' });
  assert.equal(attempted.length, 2); assert.equal(r.listBindings().length, 0);
});

test('Action dispatch uses only its own identity credentials and rejects conflicting item identity', async t => {
  const r = make(t), seen = []; define(r, { execute: ({ profileId, credentials }) => { seen.push([profileId, credentials.token]); return { ok: true, external_id: 'same-id' }; } });
  await r.saveCredentials('profile-a', 'test-api', { token: 'identity-private-a' }); await r.saveCredentials('profile-b', 'test-api', { token: 'identity-private-b' });
  for (const profileId of ['profile-a', 'profile-b']) await r.executeAction({ profileId, connectorId: 'test-api', actionType: 'update', item: { profile_id: profileId, external_id: 'same-id' } });
  assert.deepEqual(seen, [['profile-a', 'identity-private-a'], ['profile-b', 'identity-private-b']]);
  await assert.rejects(r.executeAction({ profileId: 'profile-a', connectorId: 'test-api', actionType: 'update', item: { profile_id: 'profile-b' } }), { code: 'CONNECTOR_BINDING_INVALID' });
  assert.equal(seen.length, 2);
});
