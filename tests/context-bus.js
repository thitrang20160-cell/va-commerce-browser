import assert from 'node:assert/strict';
import test from 'node:test';
import { ContextBus } from '../src/context-bus.js';
const permissions = { records_read: ['core.message.v1'], records_write: ['core.message.v1'] };
const envelope = (id = 'one', profile = 'default') => ({ envelope: 'va.record.v1', id, type: 'core.message.v1', source_module: 'test-module', profile_id: profile,
  created_at: '2026-12-07T00:00:00Z', updated_at: '2026-12-07T00:00:00Z', data: { text: id } });
const publish = (bus, raw) => bus.publish(raw, { callerModuleId: 'test-module', callerPermissions: permissions });

test('Records are cloned, bounded, physically isolated by Profile, and subscriptions unsubscribe and isolate errors', () => {
  const bus = new ContextBus({ maxPerProfile: 2 }); let seen = 0;
  const stop = bus.subscribe({ profileId: 'default' }, v => { seen++; v.data.text = 'changed'; });
  bus.subscribe({ profileId: 'default' }, () => { throw Error('isolated'); });
  bus.subscribe({ profileId: 'default' }, async () => { throw Error('async isolated'); });
  publish(bus, envelope('one')); publish(bus, envelope('two')); publish(bus, envelope('three')); publish(bus, envelope('private', 'other-profile'));
  const query = () => bus.query({ profileId: 'default', callerPermissions: permissions });
  assert.deepEqual(query().map(v => v.id), ['three', 'two']); assert.equal(query()[0].data.text, 'three'); assert.equal(seen, 3);
  stop(); publish(bus, envelope('four')); assert.equal(seen, 3);
  assert.equal(bus.query({ profileId: 'default', limit: 0, callerPermissions: permissions }).length, 0);
  bus.clearProfile('default'); assert.equal(query().length, 0); assert.equal(bus.buckets.get('other-profile').length, 1);
});

test('Publisher identity and record read/write grants are mandatory, with no cross-Profile query default', () => {
  const bus = new ContextBus();
  for (const opts of [{ callerModuleId: 'spoof-module', callerPermissions: permissions }, { callerModuleId: 'test-module', callerPermissions: { records_write: [] } }, {}])
    assert.throws(() => bus.publish(envelope(), opts), { code: 'MODULE_PERMISSION_DENIED' });
  publish(bus, envelope()); assert.throws(() => bus.query({ callerPermissions: permissions }), { code: 'MODULE_PERMISSION_DENIED' });
  assert.throws(() => bus.query({ profileId: 'default', type: 'core.file.v1', callerPermissions: permissions }), { code: 'MODULE_PERMISSION_DENIED' });
  assert.equal(bus.query({ profileId: 'default', callerPermissions: { records_read: [] } }).length, 0);
  assert.equal(bus.query({ profileId: 'default', callerPermissions: { records_read: ['*'] } }).length, 1);
});

test('Dynamic schemas enforce required fields, field types and nested validation; invalid and oversized records fail closed', () => {
  const bus = new ContextBus({ maxProfiles: 1 });
  bus.registerSchema('notes.item.v1', { type: 'object', required: ['value'], properties: { value: { type: 'integer', minimum: 1 } }, additionalProperties: false });
  const options = { callerModuleId: 'test-module', callerPermissions: { records_write: ['notes.item.v1'] } };
  for (const data of [{}, { value: '1' }, { value: 0 }, { value: 1, extra: true }]) assert.throws(() => bus.publish({ ...envelope(), type: 'notes.item.v1', data }, options), { code: 'RECORD_SCHEMA_INVALID' });
  bus.publish({ ...envelope(), type: 'notes.item.v1', data: { value: 1 } }, options);
  assert.throws(() => publish(bus, envelope('other', 'another')), { code: 'RECORD_PROFILE_LIMIT' });
  assert.throws(() => publish(bus, { ...envelope(), data: { text: 'x'.repeat(262144) } }), { code: 'RECORD_SCHEMA_INVALID' });
  assert.throws(() => bus.registerSchema('notes.item.v1', () => true), { code: 'RECORD_SCHEMA_INVALID' });
});
