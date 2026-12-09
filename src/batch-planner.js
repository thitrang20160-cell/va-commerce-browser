import path from 'node:path';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { workflowHash } from './workflow-kernel.js';
import { cloneData, loadStore, writeStore, fault, validProfile, validConnector, roundMoney } from './kernel-store.js';

const statuses = ['staged', 'cancelled', 'executing', 'completed', 'partial_failed', 'failed'];
const safeCodes = new Set(['WORKFLOW_ACTIVE_JOB', 'WORKFLOW_UNKNOWN_RECEIPT', 'WORKFLOW_CAPACITY_REACHED', 'BATCH_EXECUTION_FAILED', 'BATCH_EXECUTION_UNKNOWN',
  'BATCH_VERSION_CONFLICT', 'BATCH_PROFILE_UNAVAILABLE', 'CONNECTOR_AUTH_EXPIRED', 'CONNECTOR_RATE_LIMITED', 'CONNECTOR_CREDENTIAL_REQUIRED', 'CONNECTOR_CREDENTIAL_UNAVAILABLE',
  'CONNECTOR_ACTION_UNSUPPORTED', 'CONNECTOR_BROWSER_ONLY', 'CONNECTOR_CHANGED', 'MODULE_SECRET_REFLECTION', 'PROVIDER_HTTP_STATUS', 'PROVIDER_HTTP_TIMEOUT', 'PROVIDER_HTTP_FAILED']);
const errorCode = e => safeCodes.has(e?.code) ? e.code : 'BATCH_EXECUTION_FAILED';
const publicPlan = plan => { const { nonce, ...rest } = plan; return cloneData(rest); };
const valueField = item => ['price', 'quantity'].includes(item.unit_kind) || ['price', 'quantity'].includes(item.field);
const monetary = item => item.unit_kind === 'price' || item.field === 'price' || item.unit_kind === 'amount' || item.field === 'amount';
const finite = v => typeof v === 'number' && Number.isFinite(v);
const clean = (v, max = 500) => typeof v === 'string' && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);

export class BatchPlanner {
  constructor({ dataDir, workflowKernel, apiConnectors = null, getProfile = null, receiptStore = null, maxPlans = 100, nowFn = Date.now }) {
    Object.assign(this, { workflowKernel, apiConnectors, getProfile, receiptStore, nowFn }); this.maxPlans = Math.max(1, Math.min(100, Math.floor(maxPlans) || 100));
    this.file = path.join(dataDir, 'batch-plans.json'); this.guards = new Map(); this.executors = new Map();
    const data = loadStore(this.file, { version: 1, plans: [] }, d => Array.isArray(d.plans) && d.plans.length <= this.maxPlans, 'BATCH_STORE_INVALID');
    try {
      const seen = new Set();
      for (const p of data.plans) {
        if (!clean(p.id) || !p.id || seen.has(p.id) || !statuses.includes(p.status) || !Array.isArray(p.items) || !p.items.length || p.items.length > 200 ||
          !Array.isArray(p.receipts) || !/^[0-9a-f]{32}$/.test(p.nonce) || !/^[0-9a-f]{64}$/.test(p.gate_hash) || !validConnector(p.action_type)) throw Error();
        seen.add(p.id); const keys = new Set(), counts = new Map();
        for (const i of p.items) { this.validateItem(i); const key = JSON.stringify([i.profile_id, i.connector_id, i.external_id, i.field]); if (keys.has(key)) throw Error(); keys.add(key);
          counts.set(i.profile_id, (counts.get(i.profile_id) || 0) + 1); if (counts.get(i.profile_id) > 100) throw Error(); }
        if (this.hash(p) !== p.gate_hash) throw Error();
      }
    } catch { throw fault('BATCH_STORE_INVALID'); }
    this.plans = data.plans;
    // Interrupted dispatches require reconciliation; they are never retried automatically.
    for (const p of this.plans) if (p.status === 'executing') { p.status = 'failed'; p.recovery_required = true;
      for (const i of p.items.filter(x => x.selected && !p.receipts.some(r => r.item_id === x.item_id))) p.receipts.push(this.receipt(i, 'failed', 'BATCH_EXECUTION_UNKNOWN'));
    }
    this.defaults();
    workflowKernel.registerWorkflow('core.batch_execute', { label: 'Apply reviewed changes', stages: [{ id: 'apply_item', run: ctx => this.applyItem(ctx) }] });
    if (this.plans.some(p => p.recovery_required)) this.persist();
  }
  persist(next = this.plans) { writeStore(this.file, { version: 1, plans: next }, 'BATCH_STORE_INVALID'); this.plans = next; }
  require(id) { const p = this.plans.find(p => p.id === id); if (!p) throw fault('BATCH_PLAN_NOT_FOUND'); return p; }
  registerSanityGuard({ id, scope, check }) {
    if (!validConnector(id) || !['item', 'plan'].includes(scope) || typeof check !== 'function' || this.guards.has(id)) throw fault('BATCH_GUARD_INVALID');
    this.guards.set(id, { id, scope, check });
  }
  defaults() {
    this.registerSanityGuard({ id: 'negative_value', scope: 'item', check: i => { if (valueField(i) && i.after_value < 0) throw fault('BATCH_INVALID_VALUE'); } });
    this.registerSanityGuard({ id: 'high_decrease_pct', scope: 'item', check: i => {
      if ((i.unit_kind === 'price' || i.field === 'price') && finite(i.before_value) && finite(i.after_value) && i.before_value > 0) {
        const drop_pct = (i.before_value - i.after_value) / i.before_value * 100;
        if (drop_pct > (i.drop_threshold_pct ?? 20)) return { code: 'HIGH_DECREASE_PCT', severity: 'flag', drop_pct: roundMoney(drop_pct) };
      }
    } });
    this.registerSanityGuard({ id: 'zero_quantity', scope: 'item', check: i => (i.unit_kind === 'quantity' || i.field === 'quantity') && i.before_value > 0 && i.after_value === 0 ? { code: 'ZERO_QUANTITY', severity: 'flag' } : null });
    this.registerSanityGuard({ id: 'browser_only', scope: 'item', check: i => i.transport === 'browser_only' ? { code: 'BROWSER_ONLY_DEEP_LINK', severity: 'block', non_overridable: true } : null });
    this.registerSanityGuard({ id: 'multi_profile_scope', scope: 'plan', check: p => {
      const profile_count = new Set(p.items.filter(i => i.selected).map(i => i.profile_id)).size; return profile_count > 5 ? { code: 'MULTI_PROFILE_SCOPE', profile_count } : null;
    } });
    this.registerSanityGuard({ id: 'multi_currency_mix', scope: 'plan', check: p => {
      const currencies = [...new Set(p.items.filter(i => i.selected && monetary(i) && i.currency).map(i => i.currency))].sort();
      return currencies.length > 1 ? { code: 'MULTI_CURRENCY_MIX', currencies } : null;
    } });
  }
  validateItem(i) {
    if (!i || !validProfile(i.profile_id) || !validConnector(i.connector_id) || !clean(i.external_id, 256) || !i.external_id || !clean(i.field, 100) || !i.field ||
      !['api', 'browser_only'].includes(i.transport ?? 'api') || (i.currency != null && (typeof i.currency !== 'string' || !/^[A-Z]{3}$/.test(i.currency))) ||
      !Object.hasOwn(i, 'before_value') || !Object.hasOwn(i, 'after_value') || (valueField(i) && (!finite(i.before_value) || !finite(i.after_value))) ||
      (i.drop_threshold_pct !== undefined && (!finite(i.drop_threshold_pct) || i.drop_threshold_pct < 0 || i.drop_threshold_pct > 100))) throw fault('BATCH_INPUT_INVALID');
  }
  hash(p) { return workflowHash({ id: p.id, action_type: p.action_type, kind: p.kind, nonce: p.nonce,
    selected_items: p.items.filter(i => i.selected).map(i => ({ item_id: i.item_id, profile_id: i.profile_id, connector_id: i.connector_id,
      external_id: i.external_id, field: i.field, before_value: i.before_value, after_value: i.after_value, currency: i.currency,
      expected_version: i.expected_version, override_reason: i.override_reason })) }); }
  refresh(p) {
    p.flags = [];
    for (const g of this.guards.values()) if (g.scope === 'plan') { const flag = g.check(publicPlan(p)); if (flag) p.flags.push(cloneData(flag, { noSecrets: true })); }
    const groups = new Map(), summary = Object.create(null);
    for (const i of p.items) {
      let profile; try { profile = this.getProfile?.(i.profile_id); } catch {}
      if (!groups.has(i.profile_id)) groups.set(i.profile_id, { profile_id: i.profile_id, profile_name: profile?.name ?? i.profile_id, profile_color: profile?.color ?? '', selected_count: 0, flagged_count: 0, currency_deltas: Object.create(null), item_ids: [] });
      const g = groups.get(i.profile_id); g.item_ids.push(i.item_id); if (i.flagged) g.flagged_count++; if (!i.selected) continue; g.selected_count++;
      if (monetary(i) && i.currency && finite(i.before_value) && finite(i.after_value)) {
        for (const target of [g.currency_deltas, summary]) {
          const b = target[i.currency] ??= { before_total: 0, after_total: 0, delta: 0, count: 0 }; b.before_total += i.before_value; b.after_total += i.after_value; b.count++;
        }
      }
    }
    for (const target of [summary, ...[...groups.values()].map(g => g.currency_deltas)]) for (const b of Object.values(target)) {
      const delta = b.after_total - b.before_total; b.before_total = roundMoney(b.before_total); b.after_total = roundMoney(b.after_total); b.delta = roundMoney(delta);
    }
    p.diff_groups = [...groups.values()]; p.currency_summary = summary; p.nonce = randomBytes(16).toString('hex'); p.gate_hash = this.hash(p);
  }
  stagePlan({ title, createdBy = 'agent', actionType, summary = '', reason = '', items, sourcePlanId = null, kind = 'normal' }) {
    if (!clean(title, 200) || !title.trim() || !clean(createdBy, 100) || !validConnector(actionType) || !clean(summary, 4000) || !clean(reason, 4000) ||
      !['normal', 'retry', 'rollback'].includes(kind) || !Array.isArray(items) || items.length < 1 || items.length > 200) throw fault('BATCH_INPUT_INVALID');
    const input = cloneData(items, { code: 'BATCH_INPUT_INVALID', noSecrets: true, maxBytes: 800000 }); const counts = new Map(), keys = new Set();
    const normalized = input.map(raw => {
      this.validateItem(raw); counts.set(raw.profile_id, (counts.get(raw.profile_id) || 0) + 1); if (counts.get(raw.profile_id) > 100) throw fault('BATCH_PROFILE_ITEM_LIMIT');
      const key = JSON.stringify([raw.profile_id, raw.connector_id, raw.external_id, raw.field]); if (keys.has(key)) throw fault('BATCH_DUPLICATE_ITEM'); keys.add(key);
      let action;
      if (this.apiConnectors) { const definition = this.apiConnectors.get(raw.connector_id); action = definition.actions[actionType]; if (!action) throw fault('CONNECTOR_ACTION_UNSUPPORTED'); }
      const i = { ...raw, item_id: randomUUID(), transport: raw.transport === 'browser_only' ? 'browser_only' : action?.transport ?? raw.transport ?? 'api', reversible: action?.reversible ?? raw.reversible !== false,
        currency: raw.currency ?? null, expected_version: raw.expected_version ?? null, override_reason: '', selected: raw.selected !== false, flagged: false, non_overridable: false, flags: [] };
      for (const g of this.guards.values()) if (g.scope === 'item') {
        const flag = g.check(cloneData(i)); if (flag) { i.flags.push(cloneData(flag, { noSecrets: true })); i.flagged = true; i.selected = false; if (flag.non_overridable || flag.severity === 'block') i.non_overridable = true; }
      }
      return i;
    });
    const p = { id: randomUUID(), title, created_by: createdBy, action_type: actionType, summary, reason, kind, source_plan_id: sourcePlanId,
      status: 'staged', created_at: new Date(this.nowFn()).toISOString(), items: normalized, receipts: [], flags: [], nonce: '', gate_hash: '' };
    this.refresh(p);
    const next = [...this.plans, p]; while (next.length > this.maxPlans) { const index = next.findIndex(r => !['staged', 'executing'].includes(r.status)); if (index < 0) throw fault('BATCH_PLAN_LIMIT'); next.splice(index, 1); }
    this.persist(next); return publicPlan(p);
  }
  toggleItem({ planId, itemId, selected, overrideReason = '' }) {
    const p = cloneData(this.require(planId)); if (p.status !== 'staged') throw fault('BATCH_STATE_INVALID');
    const i = p.items.find(i => i.item_id === itemId); if (!i || typeof selected !== 'boolean' || !clean(overrideReason, 2000)) throw fault('BATCH_INPUT_INVALID');
    if (selected && i.non_overridable) throw fault('BATCH_ITEM_NON_OVERRIDABLE');
    if (selected && i.flagged && !overrideReason.trim()) throw fault('BATCH_OVERRIDE_REASON_REQUIRED');
    i.selected = selected; i.override_reason = selected ? overrideReason.trim() : ''; this.refresh(p);
    this.persist(this.plans.map(row => row.id === p.id ? p : row)); return publicPlan(p);
  }
  cancelPlan(id) { const p = cloneData(this.require(id)); if (p.status !== 'staged') throw fault('BATCH_STATE_INVALID'); p.status = 'cancelled'; this.persist(this.plans.map(r => r.id === id ? p : r)); return publicPlan(p); }
  receipt(i, status, error_code = null, new_version = null) { return { item_id: i.item_id, profile_id: i.profile_id, connector_id: i.connector_id, external_id: i.external_id,
    status, before_value: i.before_value, after_value: i.after_value, error_code, new_version, executed_at: new Date(this.nowFn()).toISOString() }; }
  async applyItem(ctx) {
    const p = this.require(ctx.params.plan_id), i = p.items.find(i => i.item_id === ctx.item.item_id);
    if (p.status !== 'executing' || !i?.selected || i.profile_id !== ctx.profile_id) return { status: 'skipped', error_code: 'BATCH_EXECUTION_FAILED' };
    let receipt;
    try {
      if (this.getProfile && !this.getProfile(i.profile_id)) throw fault('BATCH_PROFILE_UNAVAILABLE');
      const executor = this.executors.get(p.id);
      const result = await (executor ? executor({ ...cloneData(i), profileId: i.profile_id, connectorId: i.connector_id, actionType: p.action_type, item: cloneData(i) }) :
        this.apiConnectors?.executeAction({ profileId: i.profile_id, connectorId: i.connector_id, actionType: p.action_type, item: cloneData(i) }));
      if (!result || result.ok === false) throw fault('BATCH_EXECUTION_FAILED');
      const version = cloneData(result.version ?? result.new_version ?? null, { noSecrets: true });
      // Only the result version is retained; arbitrary transport payloads never enter the audit.
      receipt = this.receipt(i, 'succeeded', null, version);
    } catch (e) { receipt = this.receipt(i, 'failed', errorCode(e)); }
    p.receipts = [...p.receipts.filter(r => r.item_id !== i.item_id), receipt]; this.persist(); return cloneData(receipt);
  }
  async approveAndExecute({ planId, gateHash, confirmedProfileCount, remote = false, actor = 'local-ui', executor = null }) {
    if (remote === true || actor !== 'local-ui') throw fault('BATCH_HUMAN_APPROVAL_REQUIRED');
    const p = this.require(planId); if (p.status !== 'staged') throw fault('BATCH_STATE_INVALID');
    const selected = p.items.filter(i => i.selected), profileIds = [...new Set(selected.map(i => i.profile_id))];
    if (!selected.length) throw fault('BATCH_NOTHING_SELECTED');
    if (confirmedProfileCount !== profileIds.length) throw fault('BATCH_PROFILE_COUNT_MISMATCH');
    if (typeof gateHash !== 'string' || !/^[0-9a-fA-F]{64}$/.test(gateHash) || !timingSafeEqual(Buffer.from(gateHash, 'hex'), Buffer.from(p.gate_hash, 'hex'))) throw fault('BATCH_STALE_GATE');
    if (executor !== null && typeof executor !== 'function') throw fault('BATCH_INPUT_INVALID');
    const next = cloneData(p); next.status = 'executing'; this.persist(this.plans.map(r => r.id === p.id ? next : r));
    if (executor) this.executors.set(p.id, executor);
    const active = this.require(p.id);
    try {
      await Promise.all(profileIds.map(async profileId => {
        const own = selected.filter(i => i.profile_id === profileId); let failure = 'BATCH_EXECUTION_UNKNOWN';
        try {
          if (this.workflowKernel.tasks.has(profileId) || this.workflowKernel.list({ profileId }).some(j => !['completed', 'cancelled', 'failed'].includes(j.state))) throw fault('WORKFLOW_ACTIVE_JOB');
          const job = this.workflowKernel.start({ request_id: 'batch-' + p.id + '-' + profileId, workflow_id: 'core.batch_execute', profile_id: profileId, items: own,
            approved: true, params: { plan_id: p.id } });
          const settled = await this.workflowKernel.settled(job.id); if (settled.state === 'completed') failure = 'BATCH_EXECUTION_FAILED';
        } catch (e) { failure = errorCode(e); }
        for (const i of own) if (!active.receipts.some(r => r.item_id === i.item_id)) active.receipts.push(this.receipt(i, 'failed', failure));
        this.persist();
      }));
      for (const i of active.items.filter(i => !i.selected)) active.receipts.push(this.receipt(i, 'skipped'));
      const succeeded = active.receipts.filter(r => r.status === 'succeeded').length, failed = active.receipts.filter(r => r.status === 'failed').length;
      active.status = failed ? succeeded ? 'partial_failed' : 'failed' : 'completed'; active.completed_at = new Date(this.nowFn()).toISOString(); this.persist();
      this.receiptStore?.set('batch:' + p.id, { status: 'completed', tool: 'core.batch_execute', risk_tier: 'commit', at: active.completed_at,
        result: { planId: p.id, actionType: p.action_type, profileCount: profileIds.length, succeeded, failed } });
      this.receiptStore?.save?.();
      return publicPlan(active);
    } finally { this.executors.delete(p.id); }
  }
  stageRetryPlan(id, { createdBy = 'local-ui' } = {}) {
    const p = this.require(id); if (!['completed', 'partial_failed', 'failed'].includes(p.status)) throw fault('BATCH_STATE_INVALID');
    if (p.recovery_required || p.receipts.some(r => r.error_code === 'BATCH_EXECUTION_UNKNOWN')) throw fault('BATCH_UNKNOWN_OUTCOME');
    const ids = new Set(p.receipts.filter(r => r.status === 'failed').map(r => r.item_id)), items = p.items.filter(i => ids.has(i.item_id));
    if (!items.length) throw fault('BATCH_NOTHING_TO_RETRY');
    return this.stagePlan({ title: p.title, createdBy, actionType: p.action_type, items, kind: 'retry', sourcePlanId: id });
  }
  createRollbackDraft(id, { createdBy = 'local-ui' } = {}) {
    const p = this.require(id); if (!['completed', 'partial_failed', 'failed'].includes(p.status)) throw fault('BATCH_STATE_INVALID');
    const receipts = new Map(p.receipts.filter(r => r.status === 'succeeded').map(r => [r.item_id, r]));
    const items = p.items.filter(i => receipts.has(i.item_id) && i.reversible !== false).map(i => ({ ...i, before_value: i.after_value, after_value: i.before_value,
      expected_version: receipts.get(i.item_id).new_version ?? i.expected_version, selected: true }));
    if (!items.length) throw fault('BATCH_NOTHING_TO_ROLLBACK');
    return this.stagePlan({ title: p.title, createdBy, actionType: p.action_type, items, kind: 'rollback', sourcePlanId: id });
  }
  getPlan(id) { return publicPlan(this.require(id)); }
  listPlans({ status, limit = 50 } = {}) { return this.plans.filter(p => !status || p.status === status).slice(-Math.max(1, Math.min(100, Math.floor(Number(limit)) || 50))).reverse().map(publicPlan); }
}
