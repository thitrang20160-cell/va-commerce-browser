import path from 'node:path';
import { safeProviderFetch, validateProviderUrl, assertNoSecretReflection } from './ip-provider-runtime.js';
import { cloneData, loadStore, writeStore, fault, validProfile, validConnector, safeLink } from './kernel-store.js';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const codes = new Set(['CONNECTOR_AUTH_EXPIRED', 'CONNECTOR_RATE_LIMITED', 'CONNECTOR_CREDENTIAL_REQUIRED', 'CONNECTOR_CREDENTIAL_UNAVAILABLE', 'CONNECTOR_CREDENTIAL_INVALID', 'CONNECTOR_ACTION_UNSUPPORTED',
  'CONNECTOR_RESULT_INVALID', 'CONNECTOR_CHANGED', 'CONNECTOR_FAILED', 'MODULE_SECRET_REFLECTION', 'PROVIDER_URL_INVALID',
  'PROVIDER_QUERY_CREDENTIAL_FORBIDDEN', 'PROVIDER_ADDRESS_BLOCKED', 'PROVIDER_HTTP_STATUS', 'PROVIDER_HTTP_TIMEOUT', 'PROVIDER_HTTP_FAILED', 'PROVIDER_RESPONSE_TOO_LARGE']);
export const connectorErrorCode = e => codes.has(e?.code) ? e.code : 'CONNECTOR_FAILED';
const bindingKey = (p, c) => p + '::' + c;
const bindingValid = r => validProfile(r?.profile_id) && validConnector(r?.connector_id) && typeof r.has_credentials === 'boolean' &&
  ['configured', 'unconfigured', 'ok', 'expired', 'error'].includes(r.auth_status) && (r.cursor === null || typeof r.cursor === 'string') &&
  (r.last_sync_at === null || typeof r.last_sync_at === 'string') && Number.isInteger(r.last_sync_count) && r.last_sync_count >= 0 &&
  (r.last_error_code === null || codes.has(r.last_error_code));

export class TokenBucketLimiter {
  constructor({ capacity = 5, refillPerSec = 2, nowFn = Date.now } = {}) {
    if (!Number.isFinite(capacity) || capacity < 1 || capacity > 10000 || !Number.isFinite(refillPerSec) || refillPerSec <= 0 || refillPerSec > 10000) throw fault('CONNECTOR_RATE_LIMIT_INVALID');
    Object.assign(this, { capacity, refillPerSec, nowFn, tokens: capacity, last: nowFn() });
  }
  refill() { const now = this.nowFn(); this.tokens = Math.min(this.capacity, this.tokens + Math.max(0, now - this.last) * this.refillPerSec / 1000); this.last = now; }
  checkCost(cost) { if (!Number.isFinite(cost) || cost <= 0 || cost > this.capacity) throw fault('CONNECTOR_RATE_LIMIT_INVALID'); }
  tryConsume(cost = 1) { this.checkCost(cost); this.refill(); if (this.tokens < cost) return false; this.tokens -= cost; return true; }
  waitMs(cost = 1) { this.checkCost(cost); this.refill(); return Math.max(0, Math.ceil((cost - this.tokens) * 1000 / this.refillPerSec)); }
}
export async function executeWithRetry(fn, { maxRetries = 3, baseDelayMs = 250, maxDelayMs = 10000, sleepFn = pause } = {}) {
  if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 10 || !Number.isFinite(baseDelayMs) || baseDelayMs < 0 || !Number.isFinite(maxDelayMs) || maxDelayMs < 0) throw fault('CONNECTOR_RETRY_INVALID');
  for (let attempt = 0; ; attempt++) {
    try { return await fn(); }
    catch (e) {
      if (e?.status === 401 || e?.status === 403 || e?.code === 'CONNECTOR_AUTH_EXPIRED') throw fault('CONNECTOR_AUTH_EXPIRED');
      if (!(e?.status === 429 || e?.code === 'CONNECTOR_RATE_LIMITED')) throw e;
      if (attempt >= maxRetries) throw fault('CONNECTOR_RATE_LIMITED');
      await sleepFn(Number.isFinite(e.retryAfterMs) && e.retryAfterMs >= 0 ? Math.min(e.retryAfterMs, maxDelayMs) : Math.min(baseDelayMs * 2 ** attempt, maxDelayMs));
    }
  }
}
function collectSecrets(obj, out = []) {
  if (typeof obj === 'string' && obj.length >= 6) out.push(obj);
  else if (obj && typeof obj === 'object') for (const value of Object.values(obj)) collectSecrets(value, out);
  return out;
}
function credentialCopy(value) {
  const result = cloneData(value, { code: 'CONNECTOR_CREDENTIAL_INVALID', maxBytes: 16384 });
  if (!result || Array.isArray(result) || typeof result !== 'object' || !Object.keys(result).length) throw fault('CONNECTOR_CREDENTIAL_INVALID');
  const check = v => { if (typeof v === 'string' && /[\u0000-\u001f\u007f-\u009f]/.test(v)) throw fault('CONNECTOR_CREDENTIAL_INVALID');
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (/[\u0000-\u001f\u007f-\u009f]/.test(k)) throw fault('CONNECTOR_CREDENTIAL_INVALID'); check(x); } };
  check(result); return result;
}
export class ApiConnectorRegistry {
  constructor({ dataDir, secretVault, fetchImpl, sleepFn = pause, nowFn = Date.now }) {
    Object.assign(this, { secretVault, fetchImpl, sleepFn, nowFn });
    this.file = path.join(dataDir, 'connector-state.json'); this.definitions = new Map(); this.buckets = new Map(); this.pending = new Map(); this.epochs = new Map();
    this.data = loadStore(this.file, { version: 1, bindings: [] }, v => Array.isArray(v.bindings) && v.bindings.length <= 2000 && v.bindings.every(bindingValid) &&
      new Set(v.bindings.map(r => bindingKey(r.profile_id, r.connector_id))).size === v.bindings.length, 'CONNECTOR_STATE_INVALID');
  }
  register(definition) {
    const d = definition;
    if (!d || !validConnector(d.id) || this.definitions.has(d.id) || typeof d.name !== 'string' || !d.name.trim() || d.name.length > 200 ||
      !['oauth2', 'api_key', 'hmac', 'custom_bridge'].includes(d.auth_type) || !d.actions || Array.isArray(d.actions) || typeof d.actions !== 'object' ||
      ['sync', 'execute', 'getDeepLink', 'checkAuth', 'onCredentialsCleared'].some(k => d[k] !== undefined && typeof d[k] !== 'function') ||
      (d.requires_credentials !== undefined && typeof d.requires_credentials !== 'boolean')) throw fault('CONNECTOR_DEFINITION_INVALID');
    const actions = cloneData(d.actions, { code: 'CONNECTOR_DEFINITION_INVALID', noSecrets: true });
    for (const [id, action] of Object.entries(actions)) if (!validConnector(id) || !action || !['read', 'draft', 'commit', 'irreversible'].includes(action.risk_tier) ||
      typeof action.reversible !== 'boolean' || !['api', 'browser_only'].includes(action.transport)) throw fault('CONNECTOR_DEFINITION_INVALID');
    const metadata = {};
    for (const key of ['name_en', 'docs_note', 'docs_note_en']) if (d[key] !== undefined) {
      if (typeof d[key] !== 'string' || d[key].length > 2000) throw fault('CONNECTOR_DEFINITION_INVALID');
      metadata[key] = d[key];
    }
    if (d.credential_fields !== undefined) {
      const fields = cloneData(d.credential_fields, { code: 'CONNECTOR_DEFINITION_INVALID', noSecrets: true });
      if (!Array.isArray(fields) || fields.length > 20 || new Set(fields.map(f => f?.key)).size !== fields.length) throw fault('CONNECTOR_DEFINITION_INVALID');
      for (const f of fields) if (!f || Object.keys(f).some(k => !['key', 'label', 'label_en', 'required', 'masked', 'placeholder', 'options'].includes(k)) ||
        typeof f.key !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(f.key) || typeof f.label !== 'string' || !f.label || f.label.length > 200 ||
        ['label_en', 'placeholder'].some(k => f[k] !== undefined && (typeof f[k] !== 'string' || f[k].length > 500)) ||
        ['required', 'masked'].some(k => f[k] !== undefined && typeof f[k] !== 'boolean') ||
        (f.options !== undefined && (!Array.isArray(f.options) || f.options.length > 50 || f.options.some(v => typeof v !== 'string' || v.length > 200)))) throw fault('CONNECTOR_DEFINITION_INVALID');
      metadata.credential_fields = fields;
    }
    cloneData(metadata, { code: 'CONNECTOR_DEFINITION_INVALID', noSecrets: true });
    if (d.rate_limit) new TokenBucketLimiter(d.rate_limit);
    this.definitions.set(d.id, { ...d, ...metadata, actions, ...(d.rate_limit ? { rate_limit: { capacity: d.rate_limit.capacity ?? 5, refillPerSec: d.rate_limit.refillPerSec ?? 2 } } : {}) });
    return this.get(d.id);
  }
  unregister(id) { for (const key of this.buckets.keys()) if (key.endsWith('::' + id)) this.buckets.delete(key); return this.definitions.delete(id); }
  require(id) { const d = this.definitions.get(id); if (!d) throw fault('CONNECTOR_NOT_FOUND'); return d; }
  get(id) { const d = this.require(id), metadata = {};
    for (const key of ['name_en', 'docs_note', 'docs_note_en', 'credential_fields']) if (d[key] !== undefined) metadata[key] = d[key];
    return cloneData({ id: d.id, name: d.name, auth_type: d.auth_type, actions: d.actions, requires_credentials: d.requires_credentials !== false, rate_limit: d.rate_limit || null, ...metadata }); }
  list() { return [...this.definitions.keys()].map(id => this.get(id)); }
  key(profileId, connectorId) { if (!validProfile(profileId) || !validConnector(connectorId)) throw fault('CONNECTOR_BINDING_INVALID'); return `connector/${profileId}/${connectorId}`; }
  serial(key, fn) { const next = (this.pending.get(key) || Promise.resolve()).catch(() => {}).then(fn); this.pending.set(key, next); return next.finally(() => { if (this.pending.get(key) === next) this.pending.delete(key); }); }
  binding(p, c) { return this.data.bindings.find(r => r.profile_id === p && r.connector_id === c) || { profile_id: p, connector_id: c, has_credentials: false, cursor: null, last_sync_at: null, last_sync_count: 0, last_error_code: null, auth_status: 'unconfigured' }; }
  save(row) {
    const next = { version: 1, bindings: [...this.data.bindings.filter(r => r.profile_id !== row.profile_id || r.connector_id !== row.connector_id), row] };
    if (next.bindings.length > 2000) throw fault('CONNECTOR_BINDING_LIMIT');
    writeStore(this.file, next, 'CONNECTOR_STATE_INVALID'); this.data = next;
  }
  saveCredentials(p, c, value) {
    const key = this.key(p, c); this.require(c); const credentials = credentialCopy(value);
    return this.serial(p, async () => { try { if (!this.secretVault) throw fault('CONNECTOR_CREDENTIAL_UNAVAILABLE');
      if (this.data.bindings.length >= 2000 && !this.data.bindings.some(r => r.profile_id === p && r.connector_id === c)) throw fault('CONNECTOR_BINDING_LIMIT');
      try { await this.secretVault.set(key, credentials); } catch { throw fault('CONNECTOR_CREDENTIAL_UNAVAILABLE'); }
      this.epochs.set(p, (this.epochs.get(p) || 0) + 1); this.require(c).onCredentialsCleared?.(p);
      this.save({ ...this.binding(p, c), has_credentials: true, auth_status: 'configured', last_error_code: null }); return { configured: true };
    } finally { for (const k of Object.keys(credentials)) credentials[k] = null; } });
  }
  clearCredentials(p, c) { const key = this.key(p, c); return this.serial(p, async () => { this.epochs.set(p, (this.epochs.get(p) || 0) + 1);
    this.require(c).onCredentialsCleared?.(p);
    try { await this.secretVault?.delete(key); } catch { throw fault('CONNECTOR_CREDENTIAL_UNAVAILABLE'); }
    this.save({ ...this.binding(p, c), has_credentials: false, auth_status: 'unconfigured', cursor: null }); return { configured: false }; }); }
  async hasCredentials(p, c) { const key = this.key(p, c); try { return Boolean(await this.secretVault?.has(key)); } catch { throw fault('CONNECTOR_CREDENTIAL_UNAVAILABLE'); } }
  listBindings({ profileId, connectorId } = {}) { return cloneData(this.data.bindings.filter(r => (!profileId || r.profile_id === profileId) && (!connectorId || r.connector_id === connectorId))); }
  async invoke(p, c, operation) {
    const key = this.key(p, c), d = this.require(c), epoch = this.epochs.get(p) || 0; let credentials = null, secrets = [];
    try {
      try { credentials = await this.secretVault?.get(key) ?? null; } catch { throw fault('CONNECTOR_CREDENTIAL_UNAVAILABLE'); }
      if (!credentials && d.requires_credentials !== false) throw fault('CONNECTOR_CREDENTIAL_REQUIRED');
      if (credentials) {
        // Only explicitly declared, unmasked configuration fields are public metadata.
        const publicKeys = new Set((d.credential_fields || []).filter(f => f.masked !== true).map(f => f.key));
        secrets = collectSecrets(Object.fromEntries(Object.entries(credentials).filter(([k]) => !publicKeys.has(k))));
      }
      const bucketId = bindingKey(p, c);
      if (!this.buckets.has(bucketId)) this.buckets.set(bucketId, new TokenBucketLimiter({ ...d.rate_limit, nowFn: this.nowFn }));
      const result = await executeWithRetry(async () => {
        const bucket = this.buckets.get(bucketId);
        while (!bucket.tryConsume()) await this.sleepFn(bucket.waitMs());
        if ((this.epochs.get(p) || 0) !== epoch || this.definitions.get(c) !== d) throw fault('CONNECTOR_CHANGED');
        return operation(d, { profileId: p, connectorId: c, credentials, nowFn: this.nowFn, fetch: async (u, o = {}) => {
          validateProviderUrl(u);
          while (!bucket.tryConsume()) await this.sleepFn(bucket.waitMs());
          if ((this.epochs.get(p) || 0) !== epoch || this.definitions.get(c) !== d) throw fault('CONNECTOR_CHANGED');
          return safeProviderFetch(u, { ...o, fetchImpl: this.fetchImpl });
        } });
      }, { sleepFn: this.sleepFn });
      if ((this.epochs.get(p) || 0) !== epoch || this.definitions.get(c) !== d) throw fault('CONNECTOR_CHANGED');
      assertNoSecretReflection(result, secrets);
      return cloneData(result, { code: 'CONNECTOR_RESULT_INVALID', noSecrets: true });
    } catch (e) { if (e?.code === 'CONNECTOR_AUTH_EXPIRED' || e?.status === 401 || e?.status === 403) d.onCredentialsCleared?.(p); throw fault(connectorErrorCode(e)); }
    finally { secrets.fill(null); if (credentials) for (const key of Object.keys(credentials)) credentials[key] = null; credentials = null; }
  }
  async checkProfileAuth({ profileId: p, connectorId: c }) {
    this.key(p, c); const epoch = this.epochs.get(p) || 0;
    try {
      const result = await this.invoke(p, c, (d, ctx) => {
        if (!d.checkAuth) throw fault('CONNECTOR_ACTION_UNSUPPORTED');
        return d.checkAuth(ctx);
      });
      if (result?.ok !== true) throw fault('CONNECTOR_RESULT_INVALID');
      const has_credentials = await this.hasCredentials(p, c);
      if ((this.epochs.get(p) || 0) !== epoch) throw fault('CONNECTOR_CHANGED');
      this.save({ ...this.binding(p, c), has_credentials, auth_status: 'ok', last_error_code: null });
      return result;
    } catch (e) { const code = connectorErrorCode(e);
      if ((this.epochs.get(p) || 0) === epoch) this.save({ ...this.binding(p, c), auth_status: code === 'CONNECTOR_AUTH_EXPIRED' ? 'expired' : 'error', last_error_code: code });
      throw fault(code);
    }
  }
  async syncProfileConnector({ profileId: p, connectorId: c, options = {} }) {
    this.key(p, c); const epoch = this.epochs.get(p) || 0;
    try {
      const result = await this.invoke(p, c, async (d, ctx) => {
        if (!d.sync) throw fault('CONNECTOR_RESULT_INVALID');
        return d.sync({ ...ctx, cursor: this.binding(p, c).cursor, options: cloneData(options, { code: 'CONNECTOR_RESULT_INVALID', noSecrets: true }) });
      });
      if (!Array.isArray(result.records) || result.records.length > 5000 || (result.next_cursor != null && (typeof result.next_cursor !== 'string' || result.next_cursor.length > 8192)) ||
        (result.replace_existing !== undefined && typeof result.replace_existing !== 'boolean')) throw fault('CONNECTOR_RESULT_INVALID');
      const has_credentials = await this.hasCredentials(p, c);
      if ((this.epochs.get(p) || 0) !== epoch) throw fault('CONNECTOR_CHANGED');
      this.save({ ...this.binding(p, c), has_credentials, cursor: result.next_cursor ?? null,
        last_sync_at: new Date(this.nowFn()).toISOString(), last_sync_count: result.records.length, last_error_code: null, auth_status: 'ok' });
      return result;
    } catch (e) { const code = connectorErrorCode(e); if ((this.epochs.get(p) || 0) === epoch) this.save({ ...this.binding(p, c), auth_status: code === 'CONNECTOR_AUTH_EXPIRED' ? 'expired' : 'error', last_error_code: code }); throw fault(code); }
  }
  async executeAction({ profileId: p, connectorId: c, actionType, item }) {
    this.key(p, c); const d = this.require(c), action = Object.hasOwn(d.actions, actionType) ? d.actions[actionType] : null;
    if (!action) throw fault('CONNECTOR_ACTION_UNSUPPORTED');
    item = cloneData(item, { code: 'CONNECTOR_RESULT_INVALID', noSecrets: true });
    if (item?.profile_id !== undefined && item.profile_id !== p) throw fault('CONNECTOR_BINDING_INVALID');
    if (action.transport === 'browser_only') throw Object.assign(fault('CONNECTOR_BROWSER_ONLY'), { deep_link_url: safeLink(await d.getDeepLink?.({ profileId: p, connectorId: c, actionType, item: cloneData(item) }) ?? null, 'CONNECTOR_RESULT_INVALID') });
    const epoch = this.epochs.get(p) || 0;
    let result;
    try { result = await this.invoke(p, c, async (definition, ctx) => {
      if (!definition.execute) throw fault('CONNECTOR_RESULT_INVALID');
      return definition.execute({ ...ctx, actionType, item: cloneData(item) });
    }); } catch (e) {
      if ((this.epochs.get(p) || 0) === epoch) this.save({ ...this.binding(p, c), auth_status: e.code === 'CONNECTOR_AUTH_EXPIRED' ? 'expired' : 'error', last_error_code: connectorErrorCode(e) });
      throw e;
    }
    return { ok: result.ok === true, external_id: result.external_id ?? null, version: result.version ?? null, data: result.data ?? null, deep_link_url: safeLink(result.deep_link_url, 'CONNECTOR_RESULT_INVALID') };
  }
  clearProfile(p) {
    if (!validProfile(p)) throw fault('CONNECTOR_BINDING_INVALID');
    this.epochs.set(p, (this.epochs.get(p) || 0) + 1);
    for (const d of this.definitions.values()) d.onCredentialsCleared?.(p);
    return this.serial(p, async () => {
      const ids = new Set([...this.definitions.keys(), ...this.data.bindings.filter(r => r.profile_id === p).map(r => r.connector_id)]);
      let unavailable = false;
      try { for (const key of await this.secretVault?.listKeys?.(`connector/${p}/`) || []) ids.add(key.split('/')[2]); } catch { unavailable = true; }
      for (const id of ids) { try { await this.secretVault?.delete(this.key(p, id)); } catch { unavailable = true; } }
      const next = { version: 1, bindings: this.data.bindings.filter(r => r.profile_id !== p) }; writeStore(this.file, next, 'CONNECTOR_STATE_INVALID'); this.data = next;
      for (const key of this.buckets.keys()) if (key.startsWith(p + '::')) this.buckets.delete(key);
      if (unavailable) throw fault('CONNECTOR_CREDENTIAL_UNAVAILABLE');
    });
  }
}
