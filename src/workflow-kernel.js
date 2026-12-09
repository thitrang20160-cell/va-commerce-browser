import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const fault = code => Object.assign(new Error(code), { code });
const terminal = state => ['completed', 'cancelled', 'failed'].includes(state);
const uncertain = r => ['claimed', 'unknown'].includes(r.status);
const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(value);
const canonical = v => v && typeof v === 'object' ? Array.isArray(v) ? v.map(canonical) : Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])) : v;
export const workflowHash = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
function copy(value, max = 1048576) {
  const text = JSON.stringify(value);
  if (!text || text.length > max || /"(?:__proto__|prototype|constructor)"\s*:/.test(text)) throw fault('WORKFLOW_INPUT_INVALID');
  return JSON.parse(text);
}
const amount = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1e9;

export class WorkflowKernel {
  constructor({ dataDir, emit = () => {}, onSurfaceUpdate = null }) {
    this.file = path.join(dataDir, 'workflows.json'); this.emit = emit; this.onSurfaceUpdate = onSurfaceUpdate;
    this.definitions = new Map(); this.tasks = new Map(); this.closed = false;
    this.data = { version: 1, jobs: {}, history: [], receipts: {}, starts: {} };
    if (fs.existsSync(this.file)) {
      try {
        if (fs.statSync(this.file).size > 24 * 1024 ** 2) throw Error();
        const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (raw.version !== 1 || !raw.jobs || !raw.receipts || !raw.starts || !Array.isArray(raw.history) ||
            Object.keys(raw.jobs).length > 100 || Object.keys(raw.receipts).length > 2000 || Object.keys(raw.starts).length > 2000 || raw.history.length > 50) throw Error();
        for (const [id, j] of Object.entries(raw.jobs)) if (j.profile_id !== id || !identifier(j.id) || !Array.isArray(j.items) || !Array.isArray(j.stages)) throw Error();
        this.data = raw;
      } catch { throw fault('WORKFLOW_CHECKPOINT_INVALID'); }
    }
    let dirty = false;
    for (const receipt of Object.values(this.data.receipts)) if (receipt.status === 'claimed') { receipt.status = 'unknown'; dirty = true; }
    for (const job of Object.values(this.data.jobs)) {
      if (job.state === 'running') { job.state = 'paused_user'; job.reason = 'runtime_restarted'; dirty = true; }
      if (this.hasUnknown(job.profile_id) && !terminal(job.state)) { this.gate(job, 'unknown', { receipt_key: this.unknownFor(job.profile_id)?.key }); dirty = true; }
    }
    if (dirty) this.persist();
  }
  registerWorkflow(id, { label = id, stages } = {}) {
    if (!identifier(id) || this.definitions.has(id) || !Array.isArray(stages) || !stages.length || stages.length > 50 ||
        new Set(stages.map(s => s.id)).size !== stages.length || stages.some(s => !identifier(s.id) || typeof s.run !== 'function' ||
          (s.gate !== undefined && typeof s.gate !== 'function') || (s.estimateCost !== undefined && typeof s.estimateCost !== 'function'))) throw fault('WORKFLOW_DEFINITION_INVALID');
    this.definitions.set(id, { label: String(label).slice(0, 200), stages: stages.map(s => ({ ...s, label: String(s.label || s.id).slice(0, 200) })) });
  }
  unknownFor(profileId) { return Object.values(this.data.receipts).find(r => r.profile_id === profileId && uncertain(r)); }
  hasUnknown(profileId) { return Boolean(this.unknownFor(profileId)); }
  require(id) {
    const job = Object.values(this.data.jobs).find(j => j.id === id) || this.data.history.find(j => j.id === id);
    if (!job) throw fault('WORKFLOW_NOT_FOUND'); return job;
  }
  status(id) {
    const j = this.require(id);
    return { ...copy(j, 24 * 1024 ** 2), gate_hash: j.gate ? workflowHash(j.gate) : null, settling: this.tasks.has(j.profile_id) };
  }
  list({ profileId } = {}) { return [...Object.values(this.data.jobs), ...this.data.history].filter(j => !profileId || j.profile_id === profileId).map(j => this.status(j.id)); }
  surface(job) {
    const done = job.cursor * job.stages.length + job.stage_index;
    return { title: job.label, status: job.state, progress: terminal(job.state) && job.state === 'completed' ? 100 : Math.round(done * 100 / (job.items.length * job.stages.length)),
      stages: job.stages.map((s, i) => ({ id: s.id, label: s.label, status: job.state === 'completed' || i < job.stage_index ? 'completed' : i === job.stage_index ? job.state : 'pending',
        note: String(job.results.findLast(r => r.stage === s.id)?.result?.note || (i === job.stage_index ? job.reason || '' : '')).slice(0, 1000) })),
      gate: job.gate ? { code: job.gate.code, summary: String(job.gate.evidence.summary || job.reason || '').slice(0, 1000),
        gate_hash: workflowHash(job.gate), ...(job.gate.evidence.receipt_key ? { receipt_key: job.gate.evidence.receipt_key } : {}) } : null };
  }
  persist(changed = null) {
    const payload = JSON.stringify(this.data);
    if (Buffer.byteLength(payload) > 24 * 1024 ** 2) throw fault('WORKFLOW_CAPACITY_REACHED');
    fs.mkdirSync(path.dirname(this.file), { recursive: true }); const temporary = this.file + '.' + randomUUID() + '.tmp';
    try {
      const fd = fs.openSync(temporary, 'wx', 0o600);
      try { fs.writeFileSync(fd, payload); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(temporary, this.file);
    } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
    const jobs = changed ? [changed] : Object.values(this.data.jobs);
    for (const job of jobs) {
      try { const result = this.onSurfaceUpdate?.(this.surface(job), this.status(job.id)); result?.catch?.(() => {}); } catch {}
      try { this.emit(this.status(job.id)); } catch {}
    }
  }
  gate(job, code, evidence = {}, beforeRun = false) {
    job.gate = { code, evidence: copy(evidence), before_run: beforeRun, stage_index: job.stage_index, cursor: job.cursor, nonce: randomUUID() };
    job.state = 'paused_gate'; job.reason = code;
  }
  start({ request_id, workflow_id, profile_id = 'default', items, budget = 0, approved = true, params = {} }) {
    if (approved !== true) throw fault('WORKFLOW_CONSENT_REQUIRED');
    if (this.closed || !identifier(request_id) || !/^[a-z][a-z0-9_-]{1,39}$/.test(profile_id) || !Array.isArray(items) || !items.length || items.length > 100 || !amount(budget)) throw fault('WORKFLOW_INPUT_INVALID');
    const definition = this.definitions.get(workflow_id); if (!definition) throw fault('WORKFLOW_NOT_REGISTERED');
    const spec = copy({ workflow_id, profile_id, items, budget, params }), hash = workflowHash(spec), previous = Object.hasOwn(this.data.starts, request_id) ? this.data.starts[request_id] : null;
    if (previous) { if (previous.hash !== hash) throw fault('WORKFLOW_REQUEST_CONFLICT'); return this.status(previous.job_id); }
    if (this.hasUnknown(profile_id)) throw fault('WORKFLOW_UNKNOWN_RECEIPT');
    const current = Object.hasOwn(this.data.jobs, profile_id) ? this.data.jobs[profile_id] : null;
    if (this.tasks.has(profile_id) || (current && !terminal(current.state))) throw fault('WORKFLOW_ACTIVE_JOB');
    if (Object.keys(this.data.starts).length >= 2000 || (!current && Object.keys(this.data.jobs).length >= 100)) throw fault('WORKFLOW_CAPACITY_REACHED');
    const previousHistory = this.data.history;
    if (current) this.data.history = [...this.data.history, current].slice(-50);
    const job = { id: request_id, ...spec, label: definition.label, stages: definition.stages.map(({ id, label }) => ({ id, label })), state: 'running',
      cursor: 0, stage_index: 0, spent: 0, results: [], decisions: [], gate: null, pending: null, reason: null, created_at: new Date().toISOString() };
    this.data.jobs[profile_id] = job; this.data.starts[request_id] = { hash, job_id: job.id };
    try { this.persist(job); }
    catch (error) {
      if (current) this.data.jobs[profile_id] = current; else delete this.data.jobs[profile_id];
      this.data.history = previousHistory; delete this.data.starts[request_id]; throw error;
    }
    this.kick(job); return this.status(job.id);
  }
  control({ job_id, action, gate_hash, decision, receipt_key, resolution }) {
    const j = this.require(job_id);
    if (terminal(j.state)) throw fault('WORKFLOW_STATE_INVALID');
    if (['approve_gate', 'reject_gate', 'resolve_unknown'].includes(action) && (!j.gate || !gate_hash || gate_hash !== workflowHash(j.gate))) throw fault('WORKFLOW_STALE_GATE');
    if (action === 'pause' || action === 'cancel') {
      if (action === 'cancel') {
        if (this.tasks.has(j.profile_id)) { j.cancel_requested = true; j.state = 'paused_user'; j.reason = 'cancel_requested'; }
        else { j.state = 'cancelled'; j.gate = null; }
      }
      else if (j.state === 'running') { j.state = 'paused_user'; j.reason = 'user_pause'; }
      this.persist(j); return this.status(j.id);
    }
    if (this.tasks.has(j.profile_id)) throw fault('WORKFLOW_STILL_SETTLING');
    if (action === 'resolve_unknown') {
      const receipt = this.data.receipts[receipt_key], kind = typeof resolution === 'string' ? resolution : resolution?.status;
      if (j.gate?.code !== 'unknown' || !receipt || receipt.job_id !== j.id || receipt.profile_id !== j.profile_id || !uncertain(receipt) || !['completed', 'not_dispatched'].includes(kind)) throw fault('WORKFLOW_RESOLUTION_INVALID');
      if (kind === 'completed') {
        receipt.status = 'completed'; receipt.result = copy(resolution?.result ?? decision ?? {});
        if (!receipt.accounted) { j.spent += receipt.cost; receipt.accounted = true; }
        const index = j.results.findIndex(r => r.item_index === j.cursor && r.stage === receipt.stage);
        if (index >= 0) j.results[index].result = copy(receipt.result);
      } else { if (receipt.accounted) throw fault('WORKFLOW_RESOLUTION_INVALID'); delete this.data.receipts[receipt_key]; }
      j.pending = null; j.decisions.push({ action, receipt_key, resolution: kind }); j.state = j.cancel_requested ? 'cancelled' : 'paused_user'; j.gate = null; j.reason = 'reconciled'; this.persist(j); return this.status(j.id);
    }
    if (action === 'reject_gate') { j.decisions.push({ action, gate_hash }); j.state = 'cancelled'; j.gate = null; this.persist(j); return this.status(j.id); }
    if (action === 'approve_gate') {
      if (j.state !== 'paused_gate' || ['unknown', 'verification_handoff', 'policy'].includes(j.gate.code)) throw fault('WORKFLOW_GATE_RECHECK_REQUIRED');
      if (j.gate.code === 'budget') {
        if (!amount(decision?.budget) || decision.budget < j.spent + (j.gate.evidence.required || 0)) throw fault('WORKFLOW_BUDGET_INVALID'); j.budget = decision.budget;
      }
      const before = j.gate.before_run; j.decisions.push({ action, gate_hash }); j.gate = null; j.reason = null;
      if (!before) { j.pending = null; j.stage_index++; }
    } else if (action === 'resume') {
      if (this.hasUnknown(j.profile_id)) throw fault('WORKFLOW_UNKNOWN_RECEIPT');
      if (j.state === 'paused_gate') throw fault('WORKFLOW_GATE_DECISION_REQUIRED');
    } else throw fault('WORKFLOW_ACTION_INVALID');
    j.state = 'running'; this.persist(j); this.kick(j); return this.status(j.id);
  }
  kick(job) {
    if (this.closed || this.tasks.has(job.profile_id)) return;
    const task = Promise.resolve().then(() => this.run(job)).catch(() => {
      if (!terminal(job.state)) { job.state = 'failed'; job.reason = 'checkpoint_or_handler_failed'; try { this.persist(job); } catch {} }
    }).finally(() => {
      this.tasks.delete(job.profile_id);
      if (job.cancel_requested && !this.hasUnknown(job.profile_id) && !terminal(job.state)) { job.state = 'cancelled'; job.gate = null; try { this.persist(job); } catch {} }
    });
    this.tasks.set(job.profile_id, task);
  }
  async settled(jobId) { const j = this.require(jobId); await this.tasks.get(j.profile_id); return this.status(jobId); }
  context(j, item, key) { return { job: this.status(j.id), profile_id: j.profile_id, item: copy(item), params: copy(j.params), results: copy(j.results, 24 * 1024 ** 2), receipt_key: key }; }
  async evaluate(j, handler) {
    if (!j.pending) return;
    const result = j.pending.result, ctx = this.context(j, j.items[j.cursor], j.pending.key);
    let gate = ['verification_required', 'sign_in_required'].includes(result?.status) ? { code: 'verification_handoff', status: result.status } : await handler.gate?.(copy(result), ctx);
    if (gate === true) gate = { code: 'human_approval' };
    if (gate) { this.gate(j, gate.code || 'custom', gate); this.persist(j); return; }
    j.pending = null; j.stage_index++; this.persist(j);
  }
  async run(j) {
    const definition = this.definitions.get(j.workflow_id);
    if (!definition || workflowHash(definition.stages.map(({ id, label }) => ({ id, label }))) !== workflowHash(j.stages)) { this.gate(j, 'policy', { reason: 'definition_changed' }); this.persist(j); return; }
    while (!this.closed && j.state === 'running') {
      if (j.cursor >= j.items.length) { j.state = 'completed'; j.completed_at = new Date().toISOString(); this.persist(j); return; }
      if (j.stage_index >= definition.stages.length) { j.cursor++; j.stage_index = 0; this.persist(j); continue; }
      const stage = definition.stages[j.stage_index], item = j.items[j.cursor];
      if (j.pending) { await this.evaluate(j, stage); continue; }
      if (this.hasUnknown(j.profile_id)) { this.gate(j, 'unknown', { receipt_key: this.unknownFor(j.profile_id).key }); this.persist(j); return; }
      const key = workflowHash({ job: j.id, profile: j.profile_id, cursor: j.cursor, stage: stage.id }), prior = this.data.receipts[key];
      if (prior?.status === 'completed') {
        if (!j.results.some(r => r.item_index === j.cursor && r.stage === stage.id)) j.results.push({ item_index: j.cursor, stage: stage.id, result: copy(prior.result) });
        j.pending = { key, result: copy(prior.result) }; await this.evaluate(j, stage); continue;
      }
      const ctx = this.context(j, item, key), cost = stage.estimateCost ? await stage.estimateCost(ctx) : 0;
      if (j.state !== 'running' || this.closed) return;
      if (!amount(cost)) { this.gate(j, 'policy', { reason: 'invalid_cost' }, true); this.persist(j); return; }
      if (j.spent + cost > j.budget) { this.gate(j, 'budget', { required: cost }, true); this.persist(j); return; }
      if (Object.keys(this.data.receipts).length >= 2000) {
        const removable = Object.entries(this.data.receipts).find(([, r]) => !uncertain(r) && r.job_id !== j.id && !Object.values(this.data.jobs).some(v => v.id === r.job_id && !terminal(v.state)));
        if (!removable) throw fault('WORKFLOW_CAPACITY_REACHED'); delete this.data.receipts[removable[0]];
      }
      const receipt = { key, job_id: j.id, profile_id: j.profile_id, stage: stage.id, status: 'claimed', cost, at: new Date().toISOString() };
      this.data.receipts[key] = receipt; this.persist(j);
      try {
        const result = copy((await stage.run(ctx)) ?? {});
        if (Buffer.byteLength(JSON.stringify(this.data)) + 3 * Buffer.byteLength(JSON.stringify(result)) > 24 * 1024 ** 2 - 4096) throw fault('WORKFLOW_CAPACITY_REACHED');
        receipt.status = 'completed'; receipt.result = result; receipt.accounted = true; j.spent += cost; j.results.push({ item_index: j.cursor, stage: stage.id, result });
        if (j.cancel_requested) { j.state = 'cancelled'; j.gate = null; }
        j.pending = { key, result }; this.persist(j);
        if (j.state === 'running') await this.evaluate(j, stage);
      } catch {
        receipt.status = 'unknown'; if (j.cancel_requested || !terminal(j.state)) this.gate(j, 'unknown', { receipt_key: key }); this.persist(j); return;
      }
    }
  }
  close() { this.closed = true; for (const j of Object.values(this.data.jobs)) if (j.state === 'running') { j.state = 'paused_user'; j.reason = 'runtime_stopped'; } this.persist(); }
}
