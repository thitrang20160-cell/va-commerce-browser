import path from 'node:path';
import { createHash } from 'node:crypto';
import { cloneData, loadStore, writeStore, fault, validProfile, validConnector, safeLink, roundMoney } from './kernel-store.js';

const levels = { P0: 0, P1: 1, P2: 2, done: 3 };
const code = 'PROJECTION_RECORD_INVALID';
const text = (v, fallback = '', max = 1000) => {
  if (v == null) return fallback;
  if (typeof v !== 'string' || v.length > max || /[\u0000-\u001f\u007f]/.test(v)) throw fault(code);
  return v;
};
const tags = v => { if (!Array.isArray(v) || v.length > 100) throw fault(code); return [...new Set(v.map(x => text(x, '', 100)))]; };
const date = (v, fallback = null) => { if (v == null) return fallback; if (typeof v !== 'string' || !Number.isFinite(Date.parse(v))) throw fault(code); return new Date(v).toISOString(); };
const publicRecord = r => { const { _source_tags, ...rest } = r; return cloneData(rest); };
export class ProjectionIndex {
  constructor({ dataDir, contextBus = null, getProfile = null, maxPerProfile = 5000, maxProfiles = 100, nowFn = Date.now }) {
    this.file = path.join(dataDir, 'deck-index.json'); Object.assign(this, { getProfile, nowFn });
    this.maxPerProfile = Math.max(1, Math.min(5000, Math.floor(maxPerProfile) || 5000)); this.maxProfiles = Math.max(1, Math.min(100, Math.floor(maxProfiles) || 100));
    this.rules = new Map(); this.rows = new Map();
    const raw = loadStore(this.file, { version: 1, records: [] }, v => Array.isArray(v.records) && v.records.length <= this.maxPerProfile * this.maxProfiles, 'PROJECTION_STORE_INVALID');
    try {
      for (const r of raw.records) {
        const row = this.normalize(r.profile_id, r, r.connector_id);
        if (row.record_key !== r.record_key || row.id !== r.id || this.rows.has(row.record_key)) throw Error();
        this.rows.set(row.record_key, row);
      }
      const counts = new Map(); for (const r of this.rows.values()) counts.set(r.profile_id, (counts.get(r.profile_id) || 0) + 1);
      if (counts.size > this.maxProfiles || [...counts.values()].some(n => n > this.maxPerProfile)) throw Error();
    } catch { throw fault('PROJECTION_STORE_INVALID'); }
    if (contextBus) this.attachContextBus(contextBus);
  }
  normalize(profileId, raw, connectorId = null) {
    const r = cloneData(raw, { code, noSecrets: true });
    if (!validProfile(profileId)) throw fault(code);
    if (r.profile_id !== undefined && r.profile_id !== profileId) throw fault('PROJECTION_PROFILE_MISMATCH');
    const connector = r.connector_id ?? connectorId;
    if (!validConnector(connector) || (connectorId && connector !== connectorId)) throw fault(code);
    const type = text(r.type, '', 128), external = text(r.external_id, '', 256);
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(type) || !external || external.includes('::')) throw fault(code);
    const base = r.base_priority ?? r.priority ?? 'P2';
    if (!Object.hasOwn(levels, base) || (r.priority !== undefined && !Object.hasOwn(levels, r.priority)) || !['api', 'browser'].includes(r.transport ?? 'api') || (r.currency != null && (typeof r.currency !== 'string' || !/^[A-Z]{3}$/.test(r.currency)))) throw fault(code);
    for (const key of ['amount', 'quantity']) if (r[key] != null && (typeof r[key] !== 'number' || !Number.isFinite(r[key]))) throw fault(code);
    const record_key = [profileId, connector, type, external].join('::');
    let profile; try { profile = this.getProfile?.(profileId); } catch {}
    return { id: createHash('sha256').update(record_key).digest('hex'), record_key, type, profile_id: profileId,
      profile_name: text(profile?.name ?? r.profile_name, profileId, 200), profile_color: text(profile?.color ?? r.profile_color, '', 100),
      connector_id: connector, external_id: external, transport: r.transport ?? 'api', priority: r.priority ?? base, base_priority: base,
      status: text(r.status, 'pending', 100), title: text(r.title), subtitle: text(r.subtitle), currency: r.currency ?? null,
      amount: r.amount ?? null, quantity: r.quantity ?? null, version: r.version ?? null, due_at: date(r.due_at),
      deep_link_url: safeLink(r.deep_link_url, code), triage_tags: tags(r.triage_tags ?? []), _source_tags: tags(r._source_tags ?? r.triage_tags ?? []),
      updated_at: date(r.updated_at, new Date(this.nowFn()).toISOString()), data: r.data ?? {} };
  }
  triage(row) {
    const r = cloneData(row); r.priority = r.status === 'done' ? 'done' : r.base_priority; r.triage_tags = [...r._source_tags];
    for (const rule of this.rules.values()) if ((!rule.types || rule.types.includes(r.type)) && rule.match(publicRecord(r))) {
      if (r.status !== 'done' && levels[rule.priority] < levels[r.priority]) r.priority = rule.priority;
      if (rule.tag && !r.triage_tags.includes(rule.tag)) r.triage_tags.push(rule.tag);
    }
    return r;
  }
  commit(rows) { writeStore(this.file, { version: 1, records: [...rows.values()] }, 'PROJECTION_STORE_INVALID'); this.rows = rows; }
  registerTriageRule({ id, types = null, priority, tag = null, match }) {
    if (!validConnector(id) || this.rules.has(id) || !['P0', 'P1', 'P2'].includes(priority) || typeof match !== 'function' ||
      (types !== null && (!Array.isArray(types) || types.some(t => typeof t !== 'string'))) || (tag !== null && (typeof tag !== 'string' || !tag || tag.length > 100))) throw fault('PROJECTION_RULE_INVALID');
    this.rules.set(id, { id, types: types ? [...types] : null, priority, tag, match });
  }
  unregisterTriageRule(id) { return this.rules.delete(id); }
  recomputeTriage() { const rows = new Map([...this.rows].map(([key, r]) => [key, this.triage(r)])); this.commit(rows); }
  upsertRecords(profileId, records, { connectorId = null, replaceConnector = false } = {}) {
    if (!validProfile(profileId) || !Array.isArray(records) || records.length > 5000 || (connectorId !== null && !validConnector(connectorId))) throw fault(code);
    const normalized = records.map(r => this.triage(this.normalize(profileId, r, connectorId)));
    const rows = new Map([...this.rows].filter(([, r]) => !(replaceConnector && connectorId && r.profile_id === profileId && r.connector_id === connectorId)));
    for (const r of normalized) rows.set(r.record_key, r);
    if (new Set([...rows.values()].map(r => r.profile_id)).size > this.maxProfiles) throw fault('PROJECTION_PROFILE_LIMIT');
    const own = [...rows.values()].filter(r => r.profile_id === profileId).sort((a, b) => a.updated_at.localeCompare(b.updated_at));
    for (const r of own.slice(0, Math.max(0, own.length - this.maxPerProfile))) rows.delete(r.record_key);
    this.commit(rows); return { count: normalized.length };
  }
  attachContextBus(contextBus, mapper = e => ({ ...e.data, type: e.type, external_id: e.data?.external_id ?? e.id, connector_id: e.data?.connector_id ?? e.source_module,
    profile_id: e.profile_id, updated_at: e.updated_at })) {
    if (typeof contextBus?.subscribeAll !== 'function' || typeof mapper !== 'function') throw fault('PROJECTION_BUS_INVALID');
    this.unsubscribe?.();
    this.unsubscribe = contextBus.subscribeAll(envelope => {
      if (envelope.envelope !== 'va.record.v1') return;
      try { const result = mapper(cloneData(envelope)); if (result) this.upsertRecords(envelope.profile_id, Array.isArray(result) ? result : [result]); } catch {}
    });
    return this.unsubscribe;
  }
  filtered({ profileIds, connectorIds, types, priorities, statuses, transports, tags: requiredTags, search } = {}) {
    const filters = [[profileIds, 'profile_id'], [connectorIds, 'connector_id'], [types, 'type'], [priorities, 'priority'], [statuses, 'status'], [transports, 'transport']];
    if (filters.some(([v]) => v !== undefined && (!Array.isArray(v) || v.some(x => typeof x !== 'string'))) || (requiredTags !== undefined && !Array.isArray(requiredTags)) || (search !== undefined && typeof search !== 'string')) throw fault('PROJECTION_QUERY_INVALID');
    const needle = search?.toLowerCase();
    return [...this.rows.values()].filter(r => filters.every(([v, key]) => !v || v.includes(r[key])) && (!requiredTags || requiredTags.every(t => r.triage_tags.includes(t))) &&
      (!needle || [r.title, r.subtitle, r.external_id, r.profile_name].some(x => x.toLowerCase().includes(needle))));
  }
  query({ sortBy = 'priority', sortDir = 'asc', limit = 50, offset = 0, ...filters } = {}) {
    if (!['priority', 'due_at', 'updated_at', 'amount', 'quantity', 'title'].includes(sortBy) || !['asc', 'desc'].includes(sortDir)) throw fault('PROJECTION_QUERY_INVALID');
    limit = Math.max(1, Math.min(500, Math.floor(Number(limit)) || 1)); offset = Math.max(0, Math.floor(Number(offset)) || 0);
    if (!Number.isFinite(offset)) offset = 0;
    const rows = this.filtered(filters), direction = sortDir === 'desc' ? -1 : 1;
    rows.sort((a, b) => {
      const x = sortBy === 'priority' ? levels[a.priority] : a[sortBy], y = sortBy === 'priority' ? levels[b.priority] : b[sortBy];
      if (x == null || y == null) return x == null && y == null ? a.record_key.localeCompare(b.record_key) : x == null ? 1 : -1;
      return direction * (typeof x === 'string' ? x.localeCompare(y) : x - y) || a.record_key.localeCompare(b.record_key);
    });
    return { total: rows.length, offset, limit, items: rows.slice(offset, offset + limit).map(publicRecord) };
  }
  summarize({ profileIds, connectorIds, types } = {}) {
    const rows = this.filtered({ profileIds, connectorIds, types });
    const result = { count: rows.length, unpriced_count: 0, by_currency: Object.create(null), by_priority: { P0: 0, P1: 0, P2: 0, done: 0 }, by_type: Object.create(null), by_profile: Object.create(null) };
    const owners = new Map();
    for (const r of rows) {
      result.by_priority[r.priority]++; result.by_type[r.type] = (result.by_type[r.type] || 0) + 1;
      const p = result.by_profile[r.profile_id] ??= { count: 0, profile_name: r.profile_name, profile_color: r.profile_color, currencies: Object.create(null) }; p.count++;
      if (!r.currency) { result.unpriced_count++; continue; }
      const bucket = result.by_currency[r.currency] ??= { count: 0, total_amount: 0, profile_count: 0 };
      bucket.count++; bucket.total_amount += r.amount ?? 0;
      if (!owners.has(r.currency)) owners.set(r.currency, new Set()); owners.get(r.currency).add(r.profile_id);
      const own = p.currencies[r.currency] ??= { count: 0, total_amount: 0 }; own.count++; own.total_amount += r.amount ?? 0;
    }
    for (const [iso, bucket] of Object.entries(result.by_currency)) { bucket.total_amount = roundMoney(bucket.total_amount); bucket.profile_count = owners.get(iso).size; }
    for (const p of Object.values(result.by_profile)) for (const b of Object.values(p.currencies)) b.total_amount = roundMoney(b.total_amount);
    return cloneData(result);
  }
  clearProfile(profileId) { this.commit(new Map([...this.rows].filter(([, r]) => r.profile_id !== profileId))); }
  clearConnector(profileId, connectorId) { this.commit(new Map([...this.rows].filter(([, r]) => r.profile_id !== profileId || r.connector_id !== connectorId))); }
}
