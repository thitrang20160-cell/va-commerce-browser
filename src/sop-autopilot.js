import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import {validDiscoveryId,discoveryIdentity} from './discovery-schema.js';

const clone = value => structuredClone(value);
const fault = code => Object.assign(new Error(code), { code });
const stable = value => value && typeof value === 'object' ? (Array.isArray(value) ? value.map(stable) : Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])]))) : value;
export const sopHash = value => createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
const terminal = new Set(['completed', 'cancelled', 'failed']);
const uncertain = receipt => ['claimed', 'unknown'].includes(receipt.status);
const money = n => Math.round(n * 1000) / 1000;
const validNumber = n => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const modes = ['boutique', 'distribution'];

export function scanGate(report, similarityThreshold = .78) {
  const refs = report?.refs || [];
  const tro = (report?.hits || []).some(h => h.isTro === true) || (report?.tro_hits || []).length > 0;
  const high = refs.some(r => /design|外观/.test(r.dim || '') && Number(r.similarity) >= similarityThreshold);
  if (!report || report.scanned === false || !Object.keys(report.dims || {}).length || Object.values(report.dims).some(d => d.scanned !== true)) return 'unscanned';
  // A cached provider verdict uses its default threshold. Re-evaluate its raw
  // similarity evidence under the current user policy, without another charge.
  const similarityOnly = report.risk_basis === 'design_similarity';
  if (tro || high || (report.compliance_status === 'rejected' && !similarityOnly)) return 'risk';
  if (report.compliance_status !== 'passed' && !similarityOnly) return 'review';
  return null;
}

/** One runner per desktop. Receipts and checkpoint commit together; no automatic replay
 * of a dispatched operation whose result is unknown. No credentials in this journal. */
export class SopAutopilot {
  constructor({ dataDir, adapter, emit = () => {} }) {
    this.file = path.join(dataDir, 'sop-autopilot.json'); this.adapter = adapter; this.emit = emit; this.task = null;
    fs.mkdirSync(dataDir, { recursive: true });
    this.data = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : { version: 1, job: null, receipts: {}, starts: {} };
    if (this.data.version !== 1 || !this.data.receipts || !this.data.starts) throw fault('AUTOPILOT_CHECKPOINT_INVALID');
    let dirty = false;
    for (const r of Object.values(this.data.receipts)) if (r.status === 'claimed') { r.status = 'unknown'; dirty = true; }
    if (this.data.job?.state === 'running') { this.data.job.state = 'paused_user'; this.data.job.reason = 'browser_restarted'; dirty = true; }
    if (this.hasUnknown() && this.data.job && !terminal.has(this.data.job.state)) { this.gate('unknown'); dirty = true; }
    if (dirty) this.persist();
  }
  hasUnknown() { return Object.values(this.data.receipts).some(uncertain); }
  persist() {
    if(this.data.job) this.data.job.revision=(this.data.job.revision||0)+1;
    const temp = this.file + '.' + randomUUID() + '.tmp';
    const fd = fs.openSync(temp, 'wx', 0o600);
    try { fs.writeFileSync(fd, JSON.stringify(this.data)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(temp, this.file); this.emit(this.status());
  }
  status() { return this.data.job ? { ...clone(this.data.job), gate_hash:this.data.job.gate?sopHash(this.data.job.gate):null, settling: Boolean(this.task) } : null; }
  gate(code, evidence = {}) {
    const j = this.data.job; j.state = 'paused_gate'; j.gate = { code, ...clone(evidence) }; j.reason = code;
  }
  start(input) {
    if (input.approved !== true) throw fault('AUTOPILOT_CONSENT_REQUIRED');
    if (!/^[\w-]{1,100}$/.test(input.request_id || '') || !modes.includes(input.mode)) throw fault('AUTOPILOT_INPUT_INVALID');
    const budget = input.max_scoin_budget ?? 100;
    if (!validNumber(budget) || budget > 100000) throw fault('AUTOPILOT_BUDGET_INVALID');
    const minScore = input.min_score ?? 65, threshold = input.similarity_threshold ?? .78;
    if (!validNumber(minScore) || minScore > 100 || !validNumber(threshold) || threshold > 1) throw fault('AUTOPILOT_GATE_INVALID');
    if (!Array.isArray(input.items) || !input.items.length || input.items.length > 100) throw fault('AUTOPILOT_ITEMS_INVALID');
    const seen = new Set();
    const items = input.items.map(i => {
      if (!validDiscoveryId(i.asin) || seen.has(i.asin)) throw fault('AUTOPILOT_ASIN_INVALID'); seen.add(i.asin);
      if(input.mode==='distribution'&&(i.supports_sellerstar_collect===false||(i.marketplace&&i.marketplace!=='amazon_us')||/^(TT|TM)\d{3,32}$/.test(i.asin)))throw fault('AUTOPILOT_COLLECTION_UNSUPPORTED');
      const identity=i.marketplace||/^(TT|TM)\d{3,32}$/.test(i.asin)?discoveryIdentity(i):{};
      // Only product inputs; never accept cached scan results or credentials as evidence.
      return { ...identity,asin: i.asin, title: String(i.title || '').slice(0,500), url: identity.url||String(i.url || '').slice(0,1000),
        image: String(i.image || '').slice(0,2000), keyword: String(i.keyword || '').slice(0,300), category: String(i.category || '').slice(0,120),
        price: Number.isFinite(i.price)?i.price:null, rating:Number.isFinite(i.rating)?i.rating:null, reviews:Number.isFinite(i.reviews)?i.reviews:null,
        brand: String(i.brand || '').slice(0,200), decision: i.decision || 'eligible', diff_note: String(i.diff_note || '').slice(0,1000) };
    });
    const wanted = input.mode === 'distribution' ? ['filter','safesell'] : input.stages;
    if (!Array.isArray(wanted) || !wanted.length || wanted.some(s => !['filter','sellerlens','safesell','cad','sourcing','export'].includes(s))) throw fault('AUTOPILOT_STAGES_INVALID');
    const stages = ['filter','sellerlens','safesell','cad','sourcing','export'].filter(s => wanted.includes(s)).flatMap(s => s === 'safesell' ? ['safesell_text','safesell_design'] : [s]);
    const spec = { mode: input.mode, items, stages, min_score: minScore, similarity_threshold: threshold, max_scoin_budget: budget,
      tenant_id: input.tenant_id || null, collection_mode: input.collection_mode === 'main_only' ? 'main_only' : 'all_variants' };
    const hash = sopHash(spec), prev = this.data.starts[input.request_id];
    if (prev) { if (prev !== hash) throw fault('AUTOPILOT_REQUEST_CONFLICT'); if (this.data.job?.id !== input.request_id) throw fault('AUTOPILOT_ALREADY_RECORDED'); return this.status(); }
    if (this.hasUnknown()) throw fault('AUTOPILOT_UNKNOWN_RECEIPT');
    if (this.task || (this.data.job && !terminal.has(this.data.job.state))) throw fault('AUTOPILOT_ACTIVE_JOB');
    const identities = Object.fromEntries([...stages,'submit'].map(s => [s, this.adapter.identity(s)]));
    this.data.job = { id: input.request_id, ...spec, identities, state: 'idle', cursor: 0, stage_index: 0,
      rows: items.map(item => ({ item, outcome: 'pending', stages: {} })), spent: 0, reserved: 0, estimated_next: 0,
      safe_pool: [], gate: null, decisions: [], accounted: [], created_at: new Date().toISOString() };
    this.data.starts[input.request_id] = hash; this.persist(); this.data.job.state = 'running'; this.persist(); this.kick(); return this.status();
  }
  control(input) {
    const j = this.data.job; if (!j || terminal.has(j.state)) throw fault('AUTOPILOT_STATE_INVALID');
    const action = input.action;
    if(input.job_id && input.job_id!==j.id) throw fault('AUTOPILOT_STALE_JOB');
    if (action === 'cancel') { j.state = 'cancelled'; j.gate = null; this.adapter.pauseExternal?.(j); this.persist(); return this.status(); }
    if (action === 'pause') { if (j.state === 'running') { j.state = 'paused_user'; this.adapter.pauseExternal?.(j); this.persist(); } return this.status(); }
    if (this.task) throw fault('AUTOPILOT_STILL_SETTLING');
    if (action === 'resume' && j.pending_gate) {
      j.state='paused_gate'; j.gate=j.pending_gate; j.pending_gate=null; this.persist(); return this.status();
    }
    if (action === 'resume') {
      if (this.hasUnknown()) throw fault('AUTOPILOT_UNKNOWN_RECEIPT');
      if (input.max_scoin_budget !== undefined) {
        if (input.approved !== true) throw fault('AUTOPILOT_CONSENT_REQUIRED');
        if (!validNumber(input.max_scoin_budget) || input.max_scoin_budget <= j.spent || input.max_scoin_budget < j.max_scoin_budget || input.max_scoin_budget > 100000) throw fault('AUTOPILOT_BUDGET_INVALID');
        j.max_scoin_budget = input.max_scoin_budget; j.decisions.push({ action:'budget', value:j.max_scoin_budget, at:new Date().toISOString() });
      }
      if (j.state === 'paused_gate' && !['budget','balance','provider','global_pause'].includes(j.gate?.code)) throw fault('AUTOPILOT_GATE_DECISION_REQUIRED');
    } else if (['reject','redesign','force'].includes(action)) {
      if (input.approved !== true) throw fault('AUTOPILOT_CONSENT_REQUIRED');
      if (j.state !== 'paused_gate' || !['risk','unscanned','review','score_missing'].includes(j.gate?.code) || (action !== 'reject' && !['risk','review'].includes(j.gate.code))) throw fault('AUTOPILOT_GATE_ACTION_INVALID');
      if(input.gate_hash && input.gate_hash!==sopHash(j.gate)) throw fault('AUTOPILOT_STALE_GATE');
      const row = j.rows[j.cursor];
      j.decisions.push({ action, asin:row.item.asin, evidence:clone(j.gate), at:new Date().toISOString() });
      row.outcome = action === 'reject' ? 'rejected' : action === 'force' ? 'override' : 'redesign';
      if (action === 'reject' || (action === 'redesign' && j.mode === 'distribution')) { this.adapter.apply?.('decision',row.item,{action},j); j.cursor++; j.stage_index=0; }
      else if (action === 'redesign') { while (j.stages[j.stage_index]?.startsWith('safesell')) j.stage_index++; }
    } else if (action === 'submit') {
      if (input.approved !== true) throw fault('AUTOPILOT_CONSENT_REQUIRED');
      if (j.gate?.code !== 'final_confirmation' || input.confirmation_hash !== j.gate.confirmation_hash) throw fault('AUTOPILOT_CONFIRMATION_MISMATCH');
      j.decisions.push({action,hash:input.confirmation_hash,at:new Date().toISOString()}); j.submit_approved = input.confirmation_hash;
    } else throw fault('AUTOPILOT_ACTION_INVALID');
    j.state = 'running'; j.gate = null; j.reason = null; this.persist(); this.kick(); return this.status();
  }
  kick() {
    if (this.task) return;
    this.task = Promise.resolve().then(()=>this.run()).catch(err=>{ if (!terminal.has(this.data.job.state)) { this.data.job.state='failed'; this.data.job.error=err.code || 'AUTOPILOT_EXECUTION_FAILED'; this.persist(); } })
      .finally(()=>{ this.task=null; this.emit(this.status()); });
  }
  async settled() { await this.task; return this.status(); }
  async operation(stage, item) {
    const j=this.data.job;
    if (this.adapter.paused?.()) { this.gate('global_pause'); this.persist(); return null; }
    if (this.adapter.identity(stage) !== j.identities[stage]) { this.gate('account_changed'); this.persist(); return null; }
    const key = sopHash({version:1, stage, item, identity:j.identities[stage],
      ...(stage==='filter'?{run_id:j.id,tenant:j.tenant_id}:{}),
      ...(this.adapter.revision?{revision:this.adapter.revision(stage,item)}:{}),
      ...(stage==='submit'?{tenant:j.tenant_id,collection_mode:j.collection_mode}:{})});
    const prior=this.data.receipts[key];
    if (prior?.status==='completed') return {result:clone(prior.result),key,cached:true};
    if (this.hasUnknown()) { this.gate('unknown',{receipt:key}); this.persist(); return null; }
    let q;
    try { q=await this.adapter.quote(stage,item,j); }
    catch { if(j.state==='running'){this.gate('provider',{stage});this.persist();} return null; }
    if (j.state!=='running') return null;
    if (this.adapter.identity(stage)!==j.identities[stage]) { this.gate('account_changed');this.persist();return null; }
    if (this.adapter.paused?.()) { this.gate('global_pause');this.persist();return null; }
    if (!validNumber(q?.cost) || !validNumber(q?.balance)) {this.gate('provider',{stage});this.persist();return null;}
    j.estimated_next=q.cost;
    if (j.spent>=j.max_scoin_budget || money(j.spent+q.cost)>j.max_scoin_budget) {this.gate('budget',{required:q.cost});this.persist();return null;}
    if (q.balance<q.cost) {this.gate('balance',{required:q.cost});this.persist();return null;}
    const receipt={status:'claimed',key,stage,identity:j.identities[stage],cost:q.cost,run_id:j.id,at:new Date().toISOString()};
    this.data.receipts[key]=receipt; j.reserved=q.cost; this.persist();
    try {
      const result=await this.adapter.execute(stage,clone(item),clone(j),key);
      receipt.result=clone(result); receipt.status='completed'; receipt.completed_at=new Date().toISOString();
      const actual=result?.charged_scoin;
      receipt.charged=validNumber(actual)?actual:q.cost; receipt.charge_basis=validNumber(actual)?'reported':'reserved_estimate';
      j.spent=money(j.spent+receipt.charged);j.reserved=0;j.accounted.push(key);
      this.persist(); return {result,key,cached:false};
    } catch (err) {
      receipt.status='unknown';receipt.error=err.code || 'OUTCOME_UNKNOWN';
      if(!terminal.has(j.state)) this.gate('unknown',{receipt:key,stage}); this.persist(); return null;
    }
  }
  async run() {
    const j=this.data.job;
    while(j.state==='running') {
      if(j.pending_evaluation) { this.evaluatePending(); if(j.state!=='running') return; }
      if(j.spent>=j.max_scoin_budget) { this.gate('budget');this.persist();return; }
      if(j.cursor>=j.rows.length) {
        j.safe_pool=j.rows.filter(r=>['ready','override'].includes(r.outcome)).map(r=>r.item);
        if(j.mode==='distribution' && j.safe_pool.length) {
          const confirmation=sopHash({items:j.safe_pool,tenant:j.tenant_id,mode:j.collection_mode,decisions:j.decisions.filter(d=>d.action==='force')});
          if(j.submit_approved!==confirmation) {this.gate('final_confirmation',{confirmation_hash:confirmation,count:j.safe_pool.length});this.persist();return;}
          j.current_stage='submit';this.persist();
          const result=await this.operation('submit',{items:j.safe_pool}); if(!result)return;
          j.submission=result.result;
          if(j.state!=='running'){this.adapter.pauseExternal?.(j);this.persist();return;}
        }
        j.state='completed';j.completed_at=new Date().toISOString();this.persist();return;
      }
      const row=j.rows[j.cursor],stage=j.stages[j.stage_index];
      if(!stage) {if(row.outcome==='pending')row.outcome='ready';j.cursor++;j.stage_index=0;this.persist();continue;}
      j.current_stage=stage;this.persist();
      const done=await this.operation(stage,row.item);if(!done)return;
      // Apply is local and replayable. Keep cursor unchanged if it throws, so a
      // persisted external receipt is safely reapplied after recovery.
      this.adapter.apply?.(stage,row.item,done.result,j);
      row.stages[stage]={...done,completed_at:new Date().toISOString()}; j.stage_index++;
      j.pending_evaluation={cursor:j.cursor,stage,result:done.result}; this.persist();
      this.evaluatePending();

    }
  }
  evaluatePending() {
    const j=this.data.job, pending=j.pending_evaluation;if(!pending)return;
    const {stage,result}=pending,row=j.rows[pending.cursor];delete j.pending_evaluation;
    if(terminal.has(j.state)){this.persist();return;}
    if(stage==='filter' && result.eligible!==true) {row.outcome='rejected';row.rejection=result;j.cursor++;j.stage_index=0;}
    if(stage==='sellerlens') {
      const score=result.composite_score;
      if(!validNumber(score)) {this.resultGate('score_missing',{report:result});return;}
      if(score<j.min_score || /^NO[\s_-]?GO$/i.test(result.ai_verdict || '')) {row.outcome='rejected';row.rejection={code:'score',score,verdict:result.ai_verdict};j.cursor++;j.stage_index=0;}
    }
    if(stage.startsWith('safesell')) {const code=scanGate(result,j.similarity_threshold);if(code){this.resultGate(code,{asin:row.item.asin,report:result});return;}}
    this.persist();
  }
  resultGate(code,evidence) {
    if(this.data.job.state==='paused_user') this.data.job.pending_gate={code,...clone(evidence)};
    else this.gate(code,evidence);
    this.persist();
  }
}
