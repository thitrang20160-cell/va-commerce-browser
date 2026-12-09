import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ProjectionIndex } from '../src/projection-index.js';
import { ContextBus } from '../src/context-bus.js';
const dir = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'va-projection-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const row = (id, extra = {}) => ({ type: 'core.message.v1', external_id: id, connector_id: 'test-api', title: 'Item ' + id, currency: 'USD', amount: 0.1, ...extra });
const make = (t, extra = {}) => new ProjectionIndex({ dataDir: dir(t), ...extra });

test('Identity and connector keys are idempotent, replacements and deletion remain scoped', t => {
  const p = make(t, { getProfile: id => ({ name: 'Name ' + id, color: '#abc' }) });
  p.upsertRecords('profile-a', [row('same')]); p.upsertRecords('profile-b', [row('same')]); p.upsertRecords('profile-a', [row('same', { amount: 2 })]);
  p.upsertRecords('profile-a', [row('same', { connector_id: 'other-api' })]); assert.equal(p.query().total, 3);
  assert.equal(p.query({ profileIds: ['profile-a'], connectorIds: ['test-api'] }).items[0].amount, 2);
  assert.equal(p.query().items[0].profile_color, '#abc');
  assert.throws(() => p.upsertRecords('profile-a', [row('bad', { profile_id: 'profile-b' })]), { code: 'PROJECTION_PROFILE_MISMATCH' });
  p.upsertRecords('profile-a', [row('new')], { connectorId: 'test-api', replaceConnector: true }); assert.equal(p.query().total, 3);
  p.clearConnector('profile-a', 'test-api'); assert.equal(p.query().total, 2); p.clearProfile('profile-a'); assert.equal(p.query().total, 1);
});

test('Native USD EUR JPY buckets round safely and never expose a mixed amount total', t => {
  const p = make(t); p.upsertRecords('profile-a', [row('one'), row('two', { amount: 0.2 }), row('eur', { currency: 'EUR', amount: 5 }), row('none', { currency: null })]);
  p.upsertRecords('profile-b', [row('jpy', { currency: 'JPY', amount: 100 }), row('usd', { amount: 1 })]);
  const s = p.summarize(); assert.deepEqual(s.by_currency.USD, { count: 3, total_amount: 1.3, profile_count: 2 });
  assert.equal(s.by_currency.EUR.total_amount, 5); assert.equal(s.by_currency.JPY.total_amount, 100); assert.equal(s.unpriced_count, 1);
  assert(!Object.hasOwn(s, 'total_amount')); assert(!Object.hasOwn(s.by_profile['profile-a'], 'total_amount'));
  assert.equal(s.by_profile['profile-a'].currencies.USD.total_amount, 0.3); assert.equal(p.summarize({ profileIds: ['profile-b'] }).count, 2);
});

test('Triage rules prioritize P0 over P1 over P2, preserve done, deduplicate and recompute tags', t => {
  const p = make(t); p.registerTriageRule({ id: 'urgent-rule', priority: 'P0', tag: 'urgent', types: ['core.message.v1'], match: r => r.amount > 1 });
  p.registerTriageRule({ id: 'other-rule', priority: 'P1', tag: 'urgent', match: () => true });
  p.upsertRecords('default', [row('high', { amount: 5 }), row('normal'), row('done', { amount: 5, status: 'done' })]);
  const q = p.query(); assert.deepEqual(q.items.map(r => r.priority), ['P0', 'P1', 'done']); assert.deepEqual(q.items[0].triage_tags, ['urgent']);
  p.unregisterTriageRule('urgent-rule'); p.recomputeTriage(); assert.equal(p.query({ priorities: ['P0'] }).total, 0);
  p.unregisterTriageRule('other-rule'); p.recomputeTriage(); assert.equal(p.query({ tags: ['urgent'] }).total, 0); assert.equal(p.query({ statuses: ['done'] }).items[0].priority, 'done');
});

test('Query filters, numeric and date sorting, pagination and deep copies are read-only', t => {
  const p = make(t); p.upsertRecords('default', [row('alpha', { amount: 3, quantity: 10, title: 'Alpha', triage_tags: ['review'], due_at: '2026-12-09' }), row('beta', { amount: 2, quantity: 20, title: 'Beta', transport: 'browser', due_at: '2026-12-08', data: { nested: { x: 1 } } })]);
  assert.equal(p.query({ types: ['core.message.v1'], transports: ['browser'], search: 'BET' }).total, 1);
  assert.equal(p.query({ tags: ['review'] }).items[0].external_id, 'alpha');
  for (const sortBy of ['amount', 'due_at', 'title', 'quantity', 'updated_at']) assert.equal(p.query({ sortBy, sortDir: 'desc', limit: 1, offset: 1 }).items.length, 1);
  assert.equal(p.query({ sortBy: 'amount' }).items[0].external_id, 'beta'); assert.equal(p.query({ limit: 900 }).limit, 500); assert.equal(p.query({ limit: -1, offset: -1 }).offset, 0);
  const q = p.query({ search: 'Beta' }); q.items[0].data.nested.x = 55; assert.equal(p.query({ search: 'Beta' }).items[0].data.nested.x, 1);
  assert.throws(() => p.query({ profileIds: 'default' }), { code: 'PROJECTION_QUERY_INVALID' });
});

test('subscribeAll clones, unsubscribes and isolates exceptions without changing scoped subscription behavior', t => {
  const bus = new ContextBus(), p = make(t, { contextBus: bus }); let all = 0, scoped = 0;
  bus.subscribe({ profileId: 'default' }, () => scoped++); const stop = bus.subscribeAll(e => { all++; e.data.title = 'changed'; });
  bus.subscribeAll(() => { throw Error('isolated'); }); bus.subscribeAll(async () => { throw Error('async isolated'); });
  assert.throws(() => bus.subscribeAll(null), { code: 'RECORD_SCHEMA_INVALID' });
  const publish = profile => bus.publish({ envelope: 'va.record.v1', id: 'same', type: 'core.message.v1', source_module: 'test-module', profile_id: profile,
    created_at: '2026-12-08T00:00:00Z', updated_at: '2026-12-08T00:00:00Z', data: { title: 'Original' } }, { callerModuleId: 'test-module', callerPermissions: { records_write: ['core.message.v1'] } });
  publish('default'); publish('profile-b'); assert.equal(p.query().total, 2); assert.equal(scoped, 1); assert.equal(all, 2); assert.equal(p.query().items[0].title, 'Original');
  stop(); publish('default'); assert.equal(all, 2);
  p.attachContextBus(bus, () => { throw Error('mapping isolated'); }); publish('profile-c'); assert.equal(p.query().total, 2);
});

test('Unsafe schemes, invalid currencies, values and pollution keys reject the complete transaction', t => {
  const p = make(t);
  for (const deep_link_url of ['javascript:alert(1)', 'data:text/html,x', 'file:///tmp/x', 'http://localhost/x', 'https://u:p@example.org/x'])
    assert.throws(() => p.upsertRecords('default', [row('bad', { deep_link_url })]), { code: 'PROJECTION_RECORD_INVALID' });
  for (const extra of [{ currency: 'usd' }, { amount: Infinity }, { quantity: NaN }, { data: JSON.parse('{"__proto__":{}}') }, { transport: 'shell' }])
    assert.throws(() => p.upsertRecords('default', [row('valid'), row('invalid', extra)]), { code: 'PROJECTION_RECORD_INVALID' });
  assert.equal(p.query().total, 0); p.upsertRecords('default', [row('ok', { deep_link_url: 'https://example.org/x' })]); assert.equal(p.query().total, 1);
});

test('Retention evicts oldest only in the current identity, and persistence refuses corruption', t => {
  const p = make(t, { maxPerProfile: 2, maxProfiles: 2 });
  p.upsertRecords('default', [row('old', { updated_at: '2026-12-01' }), row('mid', { updated_at: '2026-12-02' }), row('new', { updated_at: '2026-12-03' })]);
  assert.equal(p.query({ search: 'old' }).total, 0); p.upsertRecords('profile-b', [row('other')]); assert.throws(() => p.upsertRecords('profile-c', [row('c')]), { code: 'PROJECTION_PROFILE_LIMIT' });
  const restored = new ProjectionIndex({ dataDir: path.dirname(p.file) }); assert.equal(restored.query().total, 3);
  if (process.platform !== 'win32') assert.equal(fs.statSync(p.file).mode & 0o777, 0o600);
  for (const payload of ['{', '{"version":2,"records":[]}', '{"version":1,"records":[{}]}']) { fs.writeFileSync(p.file, payload); assert.throws(() => new ProjectionIndex({ dataDir: path.dirname(p.file) }), { code: 'PROJECTION_STORE_INVALID' }); assert.equal(fs.readFileSync(p.file, 'utf8'), payload); }
});

test('Failed atomic replacement preserves both memory and disk with no temporary debris', t => {
  const p = make(t); p.upsertRecords('default', [row('old')]); const old = fs.readFileSync(p.file), rename = fs.renameSync;
  try { fs.renameSync = () => { throw Error('replace failed'); }; assert.throws(() => p.upsertRecords('default', [row('new')])); } finally { fs.renameSync = rename; }
  assert.equal(p.query().total, 1); assert.deepEqual(fs.readFileSync(p.file), old); assert(!fs.readdirSync(path.dirname(p.file)).some(x => x.endsWith('.tmp')));
});
