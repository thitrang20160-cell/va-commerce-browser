import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { WorkflowKernel } from '../src/workflow-kernel.js';
const dir = t => { const value = fs.mkdtempSync(path.join(os.tmpdir(), 'va-workflow-')); t.after(() => fs.rmSync(value, { recursive: true, force: true })); return value; };
const input = (id, profile = 'default') => ({ request_id: id, workflow_id: 'notes.flow', profile_id: profile, items: [{ id: 'one' }], approved: true });
const define = (kernel, run = async () => ({ note: 'Done' }), extra = {}) => kernel.registerWorkflow('notes.flow', { label: 'Notes', stages: [{ id: 'read', label: 'Read', run, ...extra }] });

test('Profile tasks progress independently, with same-Profile locks and canonical idempotent starts', async t => {
  const kernel = new WorkflowKernel({ dataDir: dir(t) }); let release;
  define(kernel, ctx => ctx.profile_id === 'store-a' ? new Promise(r => release = r) : { ok: true });
  const a = kernel.start(input('run-a', 'store-a')), b = kernel.start(input('run-b', 'store-b'));
  assert.equal(kernel.start(input('run-a', 'store-a')).id, a.id);
  assert.throws(() => kernel.start({ ...input('run-a', 'store-a'), items: [{ id: 'changed' }] }), { code: 'WORKFLOW_REQUEST_CONFLICT' });
  assert.throws(() => kernel.start(input('run-c', 'store-a')), { code: 'WORKFLOW_ACTIVE_JOB' });
  assert.equal((await kernel.settled(b.id)).state, 'completed'); release({ ok: true }); assert.equal((await kernel.settled(a.id)).state, 'completed');
  assert.equal(kernel.list({ profileId: 'store-b' }).length, 1);
  assert.throws(() => kernel.start({ ...input('no-consent'), approved: false }), { code: 'WORKFLOW_CONSENT_REQUIRED' });
  assert.throws(() => kernel.start({ ...input('bad-budget'), budget: -1 }), { code: 'WORKFLOW_INPUT_INVALID' });
});

test('Human gates require exact current hashes, persist evidence, reject safely and update standard surfaces', async t => {
  const surfaces = [], kernel = new WorkflowKernel({ dataDir: dir(t), onSurfaceUpdate: data => surfaces.push(data) });
  define(kernel, async () => ({ count: 2, note: 'Review two notes' }), { gate: result => ({ code: 'human_approval', count: result.count }) });
  const started = kernel.start(input('human-one')); const paused = await kernel.settled(started.id);
  assert.equal(paused.state, 'paused_gate'); assert(paused.gate_hash); assert.equal(surfaces.at(-1).gate.code, 'human_approval');
  for (const hash of [undefined, 'old-hash']) assert.throws(() => kernel.control({ job_id: started.id, action: 'approve_gate', gate_hash: hash }), { code: 'WORKFLOW_STALE_GATE' });
  kernel.control({ job_id: started.id, action: 'approve_gate', gate_hash: paused.gate_hash }); assert.equal((await kernel.settled(started.id)).state, 'completed');
  assert.equal(surfaces.at(-1).progress, 100); assert.equal(surfaces.at(-1).stages[0].note, 'Review two notes');
  const next = kernel.start(input('human-two')); const gate = await kernel.settled(next.id);
  assert.notEqual(gate.gate_hash, paused.gate_hash); kernel.control({ job_id: next.id, action: 'reject_gate', gate_hash: gate.gate_hash });
  assert.equal(kernel.status(next.id).state, 'cancelled');
});

test('Zero-cost jobs run with zero budget; positive estimates stop before dispatch until approved', async t => {
  const kernel = new WorkflowKernel({ dataDir: dir(t) }); let calls = 0;
  define(kernel, async () => { calls++; return {}; }, { estimateCost: () => 2 });
  const job = kernel.start(input('budget-one')); const paused = await kernel.settled(job.id);
  assert.equal(paused.gate.code, 'budget'); assert.equal(calls, 0);
  kernel.control({ job_id: job.id, action: 'approve_gate', gate_hash: paused.gate_hash, decision: { budget: 2 } });
  const complete = await kernel.settled(job.id); assert.equal(complete.state, 'completed'); assert.equal(complete.spent, 2); assert.equal(calls, 1);
});

test('Crash recovery turns claimed into unknown, blocks replay, and requires scoped explicit reconciliation', async t => {
  const directory = dir(t), original = new WorkflowKernel({ dataDir: directory }); let calls = 0;
  define(original, () => { calls++; return new Promise(() => {}); }); const job = original.start(input('crash-one'));
  await new Promise(r => setImmediate(r));
  const recovered = new WorkflowKernel({ dataDir: directory }); define(recovered, () => { calls++; return {}; });
  const paused = recovered.status(job.id), receipt = Object.values(recovered.data.receipts)[0];
  assert.equal(receipt.status, 'unknown'); assert.equal(paused.state, 'paused_gate'); assert.equal(paused.gate.code, 'unknown'); assert.equal(calls, 1);
  assert.throws(() => recovered.control({ job_id: job.id, action: 'approve_gate', gate_hash: paused.gate_hash }), { code: 'WORKFLOW_GATE_RECHECK_REQUIRED' });
  assert.throws(() => recovered.start(input('another')), { code: 'WORKFLOW_UNKNOWN_RECEIPT' });
  recovered.control({ job_id: job.id, action: 'resolve_unknown', gate_hash: paused.gate_hash, receipt_key: receipt.key, resolution: { status: 'completed', result: { recovered: true } } });
  assert.equal(calls, 1); recovered.control({ job_id: job.id, action: 'resume' }); assert.equal((await recovered.settled(job.id)).state, 'completed'); assert.equal(calls, 1);
});

test('Pause during a running stage preserves its pending gate on resume without repeating the stage', async t => {
  const kernel = new WorkflowKernel({ dataDir: dir(t) }); let release, calls = 0;
  define(kernel, () => { calls++; return new Promise(r => release = r); }, { gate: () => ({ code: 'custom', reason: 'review' }) });
  const job = kernel.start(input('pause-one')); await new Promise(r => setImmediate(r)); kernel.control({ job_id: job.id, action: 'pause' }); release({ ok: true });
  assert.equal((await kernel.settled(job.id)).state, 'paused_user'); kernel.control({ job_id: job.id, action: 'resume' });
  const gate = await kernel.settled(job.id); assert.equal(gate.state, 'paused_gate'); assert.equal(calls, 1);
});

test('Atomic replacement failures leave a parseable prior checkpoint and no temporary file', async t => {
  const directory = dir(t), kernel = new WorkflowKernel({ dataDir: directory }); define(kernel); const job = kernel.start(input('atomic-one')); await kernel.settled(job.id);
  const file = path.join(directory, 'workflows.json'), old = fs.readFileSync(file), rename = fs.renameSync;
  try { fs.renameSync = () => { throw Error('simulated replacement failure'); }; assert.throws(() => kernel.persist()); }
  finally { fs.renameSync = rename; }
  assert.deepEqual(fs.readFileSync(file), old); assert(!fs.readdirSync(directory).some(f => f.endsWith('.tmp')));
});

test('History stays bounded and a clean restart pauses a running checkpoint without auto-execution', async t => {
  const directory = dir(t), kernel = new WorkflowKernel({ dataDir: directory }); define(kernel);
  for (let i = 0; i < 55; i++) { const j = kernel.start(input('history-' + i)); await kernel.settled(j.id); }
  assert.equal(kernel.data.history.length, 50);
  const saved = JSON.parse(fs.readFileSync(kernel.file)); saved.jobs.default.state = 'running'; fs.writeFileSync(kernel.file, JSON.stringify(saved));
  const restart = new WorkflowKernel({ dataDir: directory }); assert.equal(restart.data.jobs.default.state, 'paused_user'); assert.equal(restart.data.jobs.default.reason, 'runtime_restarted');
});

test('Cancellation waits for settlement; unknown outcomes remain reconcilable and never restart the cancelled job', async t => {
  const kernel = new WorkflowKernel({ dataDir: dir(t) }); let reject;
  define(kernel, () => new Promise((_, fail) => reject = fail)); const job = kernel.start(input('cancel-in-flight')); await new Promise(r => setImmediate(r));
  kernel.control({ job_id: job.id, action: 'cancel' }); reject(Error('connection lost'));
  const pending = await kernel.settled(job.id); assert.equal(pending.gate.code, 'unknown');
  const receipt = Object.values(kernel.data.receipts)[0]; kernel.control({ job_id: job.id, action: 'resolve_unknown', gate_hash: pending.gate_hash, receipt_key: receipt.key, resolution: 'not_dispatched' });
  assert.equal(kernel.status(job.id).state, 'cancelled'); assert.equal(kernel.hasUnknown('default'), false);
});

test('Recorded costs are not counted twice during reconciliation and request IDs do not inherit object properties', async t => {
  const kernel = new WorkflowKernel({ dataDir: dir(t) }); let evaluations = 0;
  define(kernel, async () => ({ ok: true }), { estimateCost: () => 1, gate: () => { if (!evaluations++) throw Error('local evaluator failed'); return null; } });
  const job = kernel.start({ ...input('constructor', 'constructor'), budget: 1 }); const unknown = await kernel.settled(job.id);
  const receipt = Object.values(kernel.data.receipts)[0]; assert.equal(unknown.spent, 1);
  kernel.control({ job_id: job.id, action: 'resolve_unknown', gate_hash: unknown.gate_hash, receipt_key: receipt.key, resolution: { status: 'completed', result: { ok: true } } });
  kernel.control({ job_id: job.id, action: 'resume' }); const result = await kernel.settled(job.id); assert.equal(result.spent, 1); assert.equal(result.state, 'completed');
});
