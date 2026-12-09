import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { WebMonitor } from '../src/web-monitor.js';
import { ContextBus } from '../src/context-bus.js';
const make = (t, options = {}) => { const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'va-web-monitor-')); t.after(() => fs.rmSync(directory, { recursive: true, force: true })); return new WebMonitor({ dataDir: directory, ...options }); };
const target = (type = 'text', profile = 'default') => ({ profile_id: profile, url: 'https://example.com/page', selector: '#value', type, interval_minutes: 60 });

test('URL and interval gates reject credentials, token URLs, unsafe protocols and sub-hour intervals', t => {
  const monitor = make(t);
  for (const url of ['http://example.com', 'file:///private', 'javascript:alert(1)', 'https://u:p@example.com', 'https://example.com?token=secret']) assert.throws(() => monitor.addTarget({ ...target(), url }));
  assert.throws(() => monitor.addTarget({ ...target(), interval_minutes: 59 }), { code: 'WEB_MONITOR_INTERVAL_INVALID' });
  monitor.addTarget({ ...target(), url: 'http://127.0.0.1:43210/test' }); assert.equal(monitor.listTargets({ profileId: 'default' }).length, 1);
});

test('Text, numeric thresholds and hash changes publish isolated typed events without storing HTML', async t => {
  let now = 0, current = { text: 'before', number: '10', hash: '<html>original secret content</html>' };
  const bus = new ContextBus(), permissions = { records_write: ['core.monitor_event.v1'] }, monitor = make(t, { now: () => now, contextBus: bus, permissions, read: async t => ({ status: 'ok', value: current[t.type] }) });
  for (const type of ['text', 'number', 'hash']) monitor.addTarget({ ...target(type), selector: '#' + type, ...(type === 'number' ? { abs_delta: 2, pct_delta: 10 } : {}) });
  await monitor.run({ profileId: 'default' }); assert.equal(monitor.listAlerts({ profileId: 'default' }).length, 0);
  now += 3600000; current = { text: 'after', number: '11', hash: 'changed' }; await monitor.run({ profileId: 'default' });
  assert.equal(monitor.listAlerts({ profileId: 'default' }).length, 2);
  now += 3600000; current.number = '14'; await monitor.run({ profileId: 'default' }); assert.equal(monitor.listAlerts({ profileId: 'default' }).length, 3);
  assert.equal(bus.query({ profileId: 'default', callerPermissions: { records_read: ['core.monitor_event.v1'] } }).length, 3);
  assert.equal(bus.query({ profileId: 'other-profile', callerPermissions: { records_read: ['*'] } }).length, 0);
  assert(!fs.readFileSync(monitor.file, 'utf8').includes('original secret content')); assert.equal(monitor.listAlerts({ profileId: 'default', limit: 0 }).length, 0);
});

test('Verification and sign-in stop the entire Profile round while preserving its baseline and other targets', async t => {
  let now = 0, blocked = null, calls = 0;
  const monitor = make(t, { now: () => now, read: async () => { calls++; return blocked ? { status: blocked } : { status: 'ok', value: 'baseline' }; } });
  const first = monitor.addTarget(target()); monitor.addTarget({ ...target(), selector: '#other' }); await monitor.run({ profileId: 'default' });
  const before = monitor.listTargets({ profileId: 'default' })[0].snapshots; now += 3600000; blocked = 'verification_required'; calls = 0;
  assert.equal((await monitor.run({ profileId: 'default' })).status, 'verification_required'); assert.equal(calls, 1); assert.deepEqual(monitor.listTargets({ profileId: 'default' })[0].snapshots, before);
  assert.equal((await monitor.run({ profileId: 'default', targetId: first.id })).status, 'rate_limited');
  now += 3600000; blocked = 'sign_in_required'; calls = 0;
  assert.equal((await monitor.run({ profileId: 'default' })).status, 'sign_in_required'); assert.equal(calls, 1); assert.deepEqual(monitor.state.targets[0].snapshots, before);
});

test('Target, snapshot and alert caps are enforced and loaded values stay bounded', async t => {
  let now = 0, value = 0; const monitor = make(t, { now: () => now, read: async () => ({ status: 'ok', value: String(value++) }) });
  monitor.addTarget(target());
  for (let i = 0; i < 220; i++) { await monitor.run({ profileId: 'default' }); now += 3600000; }
  assert.equal(monitor.state.targets[0].snapshots.length, 180); assert.equal(monitor.state.alerts.length, 200);
  for (let i = 1; i < 30; i++) monitor.addTarget({ ...target(), selector: '#item-' + i });
  assert.throws(() => monitor.addTarget({ ...target(), selector: '#overflow' }), { code: 'WEB_MONITOR_LIMIT' });
  const restored = new WebMonitor({ dataDir: path.dirname(monitor.file) }); assert.equal(restored.state.targets[0].snapshots.length, 180);
});

test('Profile reads are isolated, the scheduler never schedules sub-minute polls, and timed-out reads retain baseline', async t => {
  let delay; const monitor = make(t, { readTimeoutMs: 5, read: () => new Promise(() => {}) });
  monitor.addTarget(target()); assert.equal((await monitor.run({ profileId: 'default' })).status, 'unavailable'); assert.equal(monitor.state.targets[0].snapshots.length, 0);
  assert.throws(() => monitor.listTargets(), { code: 'MODULE_PERMISSION_DENIED' }); assert.equal(monitor.listTargets({ profileId: 'other-profile' }).length, 0);
  const scheduled = make(t, { now: () => 0, timers: { setTimeout: (_fn, ms) => { delay = ms; return 1; }, clearTimeout() {} } }); scheduled.addTarget(target()); scheduled.start(); assert(delay >= 3600000); scheduled.close(); monitor.close();
});
