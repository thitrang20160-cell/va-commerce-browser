import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { BatchPlanner } from '../src/batch-planner.js';
import { WorkflowKernel } from '../src/workflow-kernel.js';
import { ReceiptStore } from '../src/receipt-store.js';
import { ApiConnectorRegistry } from '../src/api-connector.js';
import { ProjectionIndex } from '../src/projection-index.js';
import { ModuleHost } from '../src/module-host.js';
import { createCommandDeckRuntime } from '../modules/command-deck/runtime.js';

const dir = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'va-batch-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const setup = (t, extra = {}) => { const dataDir = dir(t), kernel = new WorkflowKernel({ dataDir }), receipts = new ReceiptStore(dataDir);
  return { dataDir, kernel, receipts, p: new BatchPlanner({ dataDir, workflowKernel: kernel, receiptStore: receipts, ...extra }) }; };
const item = (id, extra = {}) => ({ profile_id: 'default', connector_id: 'test-api', external_id: id, field: 'price', unit_kind: 'price', before_value: 10, after_value: 9,
  currency: 'USD', expected_version: 1, reversible: true, ...extra });
const stage = (p, items = [item('one')]) => p.stagePlan({ title: 'Review changes', actionType: 'update', items });
const approve = (p, plan, extra = {}) => p.approveAndExecute({ planId: plan.id, gateHash: plan.gate_hash, confirmedProfileCount: new Set(plan.items.filter(i => i.selected).map(i => i.profile_id)).size, executor: async () => ({ ok: true, version: 2 }), ...extra });

test('Six default guards flag high decreases and zero values, block browser-only and reject negatives', t => {
  const { p } = setup(t), plan = stage(p, [item('drop', { after_value: 7 }), item('zero', { field: 'quantity', unit_kind: 'quantity', after_value: 0 }), item('browser', { transport: 'browser_only' }), item('boundary', { after_value: 8 })]);
  assert.deepEqual(plan.items.map(i => [i.flagged, i.selected]), [[true, false], [true, false], [true, false], [false, true]]);
  assert.equal(plan.items[0].flags[0].code, 'HIGH_DECREASE_PCT'); assert.equal(plan.items[0].flags[0].drop_pct, 30);
  assert.throws(() => p.toggleItem({ planId: plan.id, itemId: plan.items[2].item_id, selected: true, overrideReason: 'manual' }), { code: 'BATCH_ITEM_NON_OVERRIDABLE' });
  for (const field of ['price', 'quantity']) assert.throws(() => stage(p, [item('negative', { field, after_value: -1 })]), { code: 'BATCH_INVALID_VALUE' });
});

test('Plan guards warn at more than five identities and preserve native currency groups without mixed totals', t => {
  const { p } = setup(t), plan = stage(p, Array.from({ length: 6 }, (_, n) => item('item-' + n, { profile_id: 'profile-' + n, currency: n % 2 ? 'EUR' : 'USD', before_value: 0.3, after_value: 0.3 })));
  assert.deepEqual(plan.flags.map(f => f.code), ['MULTI_PROFILE_SCOPE', 'MULTI_CURRENCY_MIX']); assert.equal(plan.diff_groups.length, 6);
  assert.equal(plan.currency_summary.USD.before_total, 0.9); assert.equal(plan.currency_summary.EUR.after_total, 0.9); assert(!Object.hasOwn(plan, 'total_amount'));
  for (const g of plan.diff_groups) assert.equal(Object.keys(g.currency_deltas).length, 1);
});

test('A record-level browser-only restriction cannot be weakened by an API action definition', t => {
  const { p } = setup(t, { apiConnectors: { get: () => ({ actions: { update: { transport: 'api', reversible: true } } }) } });
  const plan = stage(p, [item('browser-locked', { transport: 'browser_only' })]);
  assert.equal(plan.items[0].transport, 'browser_only'); assert.equal(plan.items[0].selected, false); assert.equal(plan.items[0].non_overridable, true);
});

test('Flag overrides require reasons, rotate gates and never expose the internal nonce', async t => {
  const { p } = setup(t), a = stage(p, [item('drop', { after_value: 5 })]); assert(!Object.hasOwn(a, 'nonce'));
  assert.throws(() => p.toggleItem({ planId: a.id, itemId: a.items[0].item_id, selected: true }), { code: 'BATCH_OVERRIDE_REASON_REQUIRED' });
  const b = p.toggleItem({ planId: a.id, itemId: a.items[0].item_id, selected: true, overrideReason: 'Reviewed change' }); assert.notEqual(b.gate_hash, a.gate_hash);
  await assert.rejects(approve(p, b, { gateHash: a.gate_hash }), { code: 'BATCH_STALE_GATE' }); assert.equal((await approve(p, b)).status, 'completed');
});

test('Remote callers, non-local actors, wrong profile counts and malformed gates cannot approve', async t => {
  const { p } = setup(t), plan = stage(p);
  for (const extra of [{ remote: true }, { actor: 'agent' }, { actor: '' }]) await assert.rejects(approve(p, plan, extra), { code: 'BATCH_HUMAN_APPROVAL_REQUIRED' });
  await assert.rejects(approve(p, plan, { confirmedProfileCount: 2 }), { code: 'BATCH_PROFILE_COUNT_MISMATCH' });
  await assert.rejects(approve(p, plan, { gateHash: 'bad' }), { code: 'BATCH_STALE_GATE' }); assert.equal(p.getPlan(plan.id).status, 'staged');
});

test('Profile jobs execute concurrently, one item failure does not interrupt its siblings or other identities', async t => {
  const { p, receipts } = setup(t); let release, progressed = false;
  const plan = stage(p, [item('hold', { profile_id: 'profile-a' }), item('fail', { profile_id: 'profile-b' }), item('ok', { profile_id: 'profile-b' })]);
  const running = approve(p, plan, { executor: async i => {
    if (i.external_id === 'hold') return new Promise(resolve => release = () => resolve({ ok: true, version: 3 }));
    if (i.external_id === 'fail') throw Object.assign(Error('private credential payload'), { code: 'ARBITRARY_PRIVATE_TEXT' });
    progressed = true; return { ok: true, version: 4, token: 'never-retained' };
  } });
  await new Promise(setImmediate); assert(progressed); assert.equal(p.getPlan(plan.id).status, 'executing');
  await assert.rejects(approve(p, plan), { code: 'BATCH_STATE_INVALID' }); release();
  const result = await running; assert.equal(result.status, 'partial_failed'); assert.equal(result.receipts.filter(r => r.status === 'succeeded').length, 2);
  assert.equal(result.receipts.find(r => r.external_id === 'fail').error_code, 'BATCH_EXECUTION_FAILED');
  const audit = receipts.get('batch:' + plan.id); assert.equal(audit.risk_tier, 'commit'); assert.equal(audit.result.failed, 1);
  assert.doesNotMatch(JSON.stringify(audit), /private|never-retained|credential/); assert(fs.existsSync(receipts.journalPath));
});

test('An active unrelated workflow fails only its own identity and all other identities still complete', async t => {
  const { p, kernel } = setup(t); let release;
  kernel.registerWorkflow('other.flow', { stages: [{ id: 'hold', run: () => new Promise(resolve => release = resolve) }] });
  const busy = kernel.start({ request_id: 'occupied', workflow_id: 'other.flow', profile_id: 'profile-a', items: [{}] }); await new Promise(setImmediate);
  const result = await approve(p, stage(p, [item('a', { profile_id: 'profile-a' }), item('b', { profile_id: 'profile-b' })]));
  assert.equal(result.status, 'partial_failed'); assert.equal(result.receipts.find(r => r.profile_id === 'profile-a').error_code, 'WORKFLOW_ACTIVE_JOB');
  assert.equal(result.receipts.find(r => r.profile_id === 'profile-b').status, 'succeeded'); release({}); await kernel.settled(busy.id);
});

test('Retry drafts contain failed items only; rollback swaps successful reversible values and uses returned versions', async t => {
  const { p } = setup(t), plan = stage(p, [item('ok'), item('fail'), item('fixed', { reversible: false })]);
  const result = await approve(p, plan, { executor: async i => { if (i.external_id === 'fail') throw Error('failed'); return { ok: true, version: 8 }; } });
  const retry = p.stageRetryPlan(result.id); assert.equal(retry.kind, 'retry'); assert.equal(retry.items.length, 1); assert.equal(retry.items[0].external_id, 'fail'); assert.equal(retry.status, 'staged');
  const rollback = p.createRollbackDraft(result.id); assert.equal(rollback.kind, 'rollback'); assert.equal(rollback.items.length, 1); assert.equal(rollback.items[0].before_value, 9); assert.equal(rollback.items[0].after_value, 10); assert.equal(rollback.items[0].expected_version, 8);
  assert.notEqual(rollback.gate_hash, result.gate_hash); assert.equal(rollback.source_plan_id, result.id);
  await assert.rejects(approve(p, rollback, { remote: true }), { code: 'BATCH_HUMAN_APPROVAL_REQUIRED' }); assert.equal(p.getPlan(rollback.id).status, 'staged');
  assert.equal((await approve(p, retry)).status, 'completed'); assert.throws(() => p.createRollbackDraft(retry.id + '-missing'), { code: 'BATCH_PLAN_NOT_FOUND' });
});

test('Input deduplication, per-profile limits, empty selection, cancel and read-only access fail safely', async t => {
  const { p } = setup(t);
  assert.throws(() => stage(p, [item('same'), item('same')]), { code: 'BATCH_DUPLICATE_ITEM' });
  assert.throws(() => stage(p, Array.from({ length: 101 }, (_, n) => item(String(n)))), { code: 'BATCH_PROFILE_ITEM_LIMIT' });
  assert.throws(() => stage(p, []), { code: 'BATCH_INPUT_INVALID' });
  const empty = stage(p, [item('x', { after_value: 1 })]); await assert.rejects(approve(p, empty), { code: 'BATCH_NOTHING_SELECTED' });
  const plan = stage(p); const copy = p.getPlan(plan.id); copy.items[0].after_value = 999; assert.equal(p.getPlan(plan.id).items[0].after_value, 9);
  p.cancelPlan(plan.id); assert.equal(p.listPlans({ status: 'cancelled' }).length, 1); await assert.rejects(approve(p, plan), { code: 'BATCH_STATE_INVALID' });
  assert.throws(() => p.toggleItem({ planId: plan.id, itemId: plan.items[0].item_id, selected: true }), { code: 'BATCH_STATE_INVALID' });
});

test('Custom guards run on cloned items and drafts remain atomic and bounded', async t => {
  const { p } = setup(t, { maxPlans: 2 }); p.registerSanityGuard({ id: 'custom-rule', scope: 'item', check: i => { i.after_value = 99; return { code: 'REVIEW', severity: 'flag' }; } });
  const first = stage(p); assert.equal(first.items[0].after_value, 9); assert(first.items[0].flagged); p.cancelPlan(first.id);
  stage(p); stage(p); assert.equal(p.listPlans().length, 2); assert.throws(() => stage(p), { code: 'BATCH_PLAN_LIMIT' });
  const old = fs.readFileSync(p.file), rename = fs.renameSync;
  try { fs.renameSync = () => { throw Error('replace failed'); }; assert.throws(() => p.cancelPlan(p.listPlans()[0].id)); } finally { fs.renameSync = rename; }
  assert.deepEqual(fs.readFileSync(p.file), old); assert.equal(p.listPlans()[0].status, 'staged');
});

test('Corrupt, sensitive or gate-tampered stores fail closed; interrupted execution cannot be silently retried', async t => {
  const { p, dataDir } = setup(t); const plan = stage(p);
  if (process.platform !== 'win32') assert.equal(fs.statSync(p.file).mode & 0o777, 0o600);
  const payload = JSON.parse(fs.readFileSync(p.file)); payload.plans[0].status = 'executing'; fs.writeFileSync(p.file, JSON.stringify(payload));
  const recovered = new BatchPlanner({ dataDir, workflowKernel: new WorkflowKernel({ dataDir }) }); assert.equal(recovered.getPlan(plan.id).status, 'failed');
  assert.throws(() => recovered.stageRetryPlan(plan.id), { code: 'BATCH_UNKNOWN_OUTCOME' });
  for (const text of ['{', '{"version":1,"plans":[],"password":"secret"}', JSON.stringify({ ...payload, plans: [{ ...payload.plans[0], gate_hash: 'a'.repeat(64) }] })]) {
    fs.writeFileSync(p.file, text); assert.throws(() => new BatchPlanner({ dataDir, workflowKernel: new WorkflowKernel({ dataDir }) }), { code: 'BATCH_STORE_INVALID' });
  }
});

test('Connector-declared browser-only and non-reversible actions override remote item assertions', t => {
  const dataDir = dir(t), api = new ApiConnectorRegistry({ dataDir }); api.register({ id: 'test-api', name: 'Test', auth_type: 'custom_bridge', requires_credentials: false,
    actions: { update: { risk_tier: 'commit', reversible: false, transport: 'browser_only' } } });
  const p = new BatchPlanner({ dataDir, workflowKernel: new WorkflowKernel({ dataDir }), apiConnectors: api }); const plan = stage(p);
  assert.equal(plan.items[0].transport, 'browser_only'); assert.equal(plan.items[0].reversible, false); assert.equal(plan.items[0].selected, false);
});

test('All six Command Deck tools run end-to-end through ModuleHost gateway with no approval tool', async t => {
  const { p, dataDir } = setup(t), api = new ApiConnectorRegistry({ dataDir }), index = new ProjectionIndex({ dataDir }); let proposed = 0;
  api.register({ id: 'test-api', name: 'Test API', auth_type: 'custom_bridge', requires_credentials: false, actions: { update: { risk_tier: 'commit', reversible: true, transport: 'api' } },
    sync: async ({ profileId }) => { if (profileId === 'profile-b') throw Error('private-error'); return { records: [{ type: 'core.message.v1', external_id: 'one', currency: 'USD', amount: 3 }], replace_existing: true }; } });
  p.apiConnectors = api;
  const runtime = createCommandDeckRuntime({ apiConnectors: api, projectionIndex: index, batchPlanner: p, onPlanProposed: () => proposed++ });
  const host = new ModuleHost(dataDir); host.registerManifest(JSON.parse(fs.readFileSync(new URL('../modules/command-deck/vamoon-module.json', import.meta.url))), { runtime });
  const probed = await host.probeModule('mod-command-deck'); assert.equal(probed.health, 'healthy'); assert.equal(runtime.listTools().tools.length, 6);
  const call = (toolName, args = {}) => host.callModuleTool({ moduleId: 'mod-command-deck', toolName, args, profileId: 'default', remote: true });
  await call('deck_sync', { profile_id: 'default', connector_id: 'test-api' });
  await assert.rejects(api.syncProfileConnector({ profileId: 'profile-b', connectorId: 'test-api' }));
  const sync = await call('deck_sync'); assert.equal(sync.synced.length, 1); assert.equal(sync.errors.length, 1); assert.doesNotMatch(JSON.stringify(sync), /private-error/);
  assert.equal((await call('deck_query')).total, 1); assert.equal((await call('deck_summary')).by_currency.USD.total_amount, 3);
  const draft = await call('deck_propose_batch', { title: 'Draft', actionType: 'update', items: [item('one')] }); assert.equal(draft.created_by, 'remote-agent'); assert(draft.requires_local_approval);
  assert.equal((await call('deck_plan_status', { plan_id: draft.id })).status, 'staged'); assert.equal((await call('deck_summary')).pending_drafts, 1);
  await approve(p, draft); const rollback = await call('deck_rollback_draft', { plan_id: draft.id }); assert(rollback.requires_local_approval); assert.equal(rollback.status, 'staged'); assert.equal(rollback.created_by, 'remote-agent'); assert.equal(proposed, 2);
  await assert.rejects(runtime.callTool({ name: 'deck_approve_batch' }), { code: 'BATCH_HUMAN_APPROVAL_REQUIRED' });
  await assert.rejects(call('deck_approve_batch'), { code: 'MODULE_TOOL_NOT_FOUND' });
  assert.equal(host.promotedEntries().size, 0);
});

test('Unselected items are skipped, full failures and non-reversible successes produce no rollback', async t => {
  const { p } = setup(t), plan = stage(p, [item('apply', { reversible: false }), item('skip', { selected: false })]);
  const result = await approve(p, plan); assert.equal(result.receipts.find(r => r.external_id === 'skip').status, 'skipped');
  assert.throws(() => p.createRollbackDraft(plan.id), { code: 'BATCH_NOTHING_TO_ROLLBACK' });
  assert.throws(() => p.stageRetryPlan(plan.id), { code: 'BATCH_NOTHING_TO_RETRY' });
  const failed = await approve(p, stage(p), { executor: async () => ({ ok: false }) }); assert.equal(failed.status, 'failed');
  const restored = new BatchPlanner({ dataDir: path.dirname(p.file), workflowKernel: new WorkflowKernel({ dataDir: path.dirname(p.file) }) });
  assert.equal(restored.getPlan(failed.id).status, 'failed');
});
