import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { randomUUID, randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { parseProxyEndpoint } from './network-proxy.js';
import { NetworkProviderRegistry, syncMcpNetworkProviders } from './network-provider.js';
import { validateCidr, generateProxyCredentials } from '../modules/ip-providers/cloud-bootstrap.js';
import { COUNTRY_REGIONS as tencentRegions } from '../modules/ip-providers/tencent-lighthouse/provider.js';
import { COUNTRY_REGIONS as aliyunRegions } from '../modules/ip-providers/aliyun-swas/provider.js';

const fault = code => Object.assign(new Error(code), { code });
const clone = value => structuredClone(value);
const clean = (v, max = 160) => typeof v === 'string' && v.length <= max && !/[\x00-\x1f\x7f-\x9f]/.test(v);
const validId = v => clean(v, 50) && /^[a-z][a-z0-9-]{1,49}$/.test(v);
const days = v => { if (!Number.isInteger(v) || v < 7 || v > 180) throw fault('COOLDOWN_CONFIG_INVALID'); return v; };
const canonicalIp = value => {
  if (!value) return null;
  if (!isIP(value)) throw fault('PROVIDER_IP_INVALID');
  const ip = new URL('https://' + (isIP(value) === 6 ? '[' + value + ']' : value)).hostname.replace(/^\[|\]$/g, '');
  const mapped = /^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/i.exec(ip);
  if (mapped) { const a = parseInt(mapped[1],16), b = parseInt(mapped[2],16); return [a >> 8,a & 255,b >> 8,b & 255].join('.'); }
  return ip;
};
function proxyKey(rules) {
  if (!rules) return null;
  const p = parseProxyEndpoint(rules);
  if (!p || rules.includes('@') || /[;,]/.test(rules)) throw fault('PROVIDER_ENDPOINT_INVALID');
  const unwrapped = p.host.replace(/^\[|\]$/g, ''), host = isIP(unwrapped) ? canonicalIp(unwrapped) : p.host.toLowerCase();
  return p.scheme.toLowerCase() + '://' + (isIP(host) === 6 ? '[' + host + ']' : host) + ':' + p.port;
}
function atomicWrite(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.' + randomUUID() + '.tmp';
  try { const fd = fs.openSync(tmp, 'wx', 0o600); try { fs.writeFileSync(fd, JSON.stringify(data)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } fs.renameSync(tmp, file); }
  finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
}

export class ProxyCooldownStore {
  constructor(dataDir, { defaultCooldownDays = 30, nowFn = Date.now } = {}) {
    this.file = path.join(dataDir, 'proxy-cooldown.json'); this.defaultCooldownDays = days(defaultCooldownDays); this.nowFn = nowFn; this.rows = [];
    if (fs.existsSync(this.file)) {
      try {
        if (fs.statSync(this.file).size > 4 * 1024 ** 2) throw Error();
        const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (saved.version !== 1 || !Array.isArray(saved.entries) || saved.entries.length > 2000) throw Error();
        const seen = new Set();
        this.rows = saved.entries.map(r => {
          if (!clean(r.id) || seen.has(r.id) || !Number.isFinite(Date.parse(r.released_at)) || !Number.isFinite(Date.parse(r.cooldown_until)) || Date.parse(r.cooldown_until) < Date.parse(r.released_at)) throw Error();
          seen.add(r.id);
          for (const key of ['endpoint_id','provider_id','external_id','last_profile_id','last_profile_name','reason']) if (r[key] !== null && !clean(r[key], 200)) throw Error();
          return { id: r.id, endpoint_id: r.endpoint_id, proxy_key: proxyKey(r.proxy_key), egress_ip: canonicalIp(r.egress_ip), provider_id: r.provider_id,
            external_id: r.external_id, last_profile_id: r.last_profile_id, last_profile_name: r.last_profile_name, reason: r.reason, released_at: r.released_at, cooldown_until: r.cooldown_until };
        });
      } catch { throw fault('COOLDOWN_STORE_INVALID'); }
    }
  }
  recordRelease({ endpointId = null, proxyRules, egressIp, providerId = null, externalId = null, profileId = null, profileName = null, reason = 'manual_release', cooldownDays = this.defaultCooldownDays }) {
    days(cooldownDays);
    for (const v of [endpointId, providerId, externalId, profileId, profileName, reason]) if (v !== null && !clean(v, 200)) throw fault('COOLDOWN_ENTRY_INVALID');
    const now = this.nowFn(), row = { id: 'cooldown-' + randomUUID(), endpoint_id: endpointId, proxy_key: proxyKey(proxyRules), egress_ip: canonicalIp(egressIp),
      provider_id: providerId, external_id: externalId, last_profile_id: profileId, last_profile_name: profileName, reason,
      released_at: new Date(now).toISOString(), cooldown_until: new Date(now + cooldownDays * 86400000).toISOString() };
    if (!row.endpoint_id && !row.proxy_key && !row.egress_ip) throw fault('COOLDOWN_ENTRY_INVALID');
    const rows = [...this.rows];
    while (rows.length >= 2000) {
      const expired = rows.filter(r => Date.parse(r.cooldown_until) <= now).sort((a,b) => Date.parse(a.released_at) - Date.parse(b.released_at))[0];
      if (!expired) throw fault('COOLDOWN_LIMIT'); rows.splice(rows.indexOf(expired), 1);
    }
    this.save([...rows, row]); return clone(row);
  }
  checkConflict({ endpointId, proxyRules, egressIp, targetProfileId }) {
    const key = proxyKey(proxyRules), ip = canonicalIp(egressIp);
    const matches = this.rows.filter(r => Date.parse(r.cooldown_until) > this.nowFn() && r.last_profile_id !== targetProfileId &&
      ((endpointId && r.endpoint_id === endpointId) || (key && r.proxy_key === key) || (ip && r.egress_ip === ip)));
    return { blocked: matches.length > 0, matches: clone(matches) };
  }
  save(rows) { atomicWrite(this.file, { version: 1, entries: rows }); this.rows = rows; }
  list({ includeExpired = false } = {}) { return clone(this.rows.filter(r => includeExpired || Date.parse(r.cooldown_until) > this.nowFn())); }
  clearEntry(id) { const rows = this.rows.filter(r => r.id !== id), cleared = rows.length !== this.rows.length; this.save(rows); return { cleared }; }
}

// Reject non-public addresses before resolving and pin the validated DNS result at connect time.
export function isPublicProviderAddress(address) {
  if (isIP(address) === 4) {
    const [a,b] = address.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0)) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && [18,19].includes(b)));
  }
  if (isIP(address) !== 6) return false;
  const ip = canonicalIp(address);
  // IPv4-mapped, transition and unspecified ranges are refused as well.
  return /^2[0-9a-f]{3}:/.test(ip) && !/^2002:|^2001:(?:0:|:|db8:)/i.test(ip);
}
export function validateProviderUrl(raw) {
  try {
    if (!clean(raw, 2048) || raw.includes('\\') || /%(?:0[0-9a-f]|1[0-9a-f]|7f)/i.test(raw)) throw Error();
    const u = new URL(raw), host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
    if (u.protocol !== 'https:' || u.username || u.password || u.hash || /(?:^|\.)localhost$|\.local$|\.internal$/.test(host) || (isIP(host) && !isPublicProviderAddress(host))) throw Error();
    // These two exact names carry opaque pagination state, never authentication.
    for (const key of u.searchParams.keys()) if (/key|token|password|secret|authorization|credential/i.test(key) && !['NextToken', 'nextToken'].includes(key)) throw fault('PROVIDER_QUERY_CREDENTIAL_FORBIDDEN');
    return u;
  } catch (e) { throw fault(e.code === 'PROVIDER_QUERY_CREDENTIAL_FORBIDDEN' ? e.code : 'PROVIDER_URL_INVALID'); }
}
export function assertNoSecretReflection(payload, secrets = []) {
  const encoded = JSON.stringify(payload) || '';
  for (const secret of secrets) if (typeof secret === 'string' && secret.length >= 6 && (encoded.includes(secret) || encoded.includes(JSON.stringify(secret).slice(1,-1)))) throw fault('MODULE_SECRET_REFLECTION');
  return payload;
}
export async function safeProviderFetch(raw, { fetchImpl, lookupImpl = lookup, timeoutMs = 20000, maxBytes = 2 * 1024 ** 2, ...options } = {}) {
  const url = validateProviderUrl(raw);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 20000 || !Number.isInteger(maxBytes) || maxBytes < 1 || maxBytes > 2 * 1024 ** 2) throw fault('PROVIDER_HTTP_OPTIONS_INVALID');
  const abort = new AbortController(), timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    let response;
    if (fetchImpl) response = await fetchImpl(url.href, { ...options, redirect: 'error', signal: abort.signal });
    else {
      const host = url.hostname.replace(/^\[|\]$/g, '');
      const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await Promise.race([
        lookupImpl(host, { all: true, verbatim: true }), new Promise((_, reject) => abort.signal.addEventListener('abort', () => reject(fault('PROVIDER_HTTP_TIMEOUT')), { once: true })),
      ]);
      if (!addresses.length || addresses.some(r => !isPublicProviderAddress(r.address))) throw fault('PROVIDER_ADDRESS_BLOCKED');
      response = await new Promise((resolve, reject) => {
        const request = https.request(url, { method: options.method || 'GET', headers: options.headers, agent: false, signal: abort.signal,
          lookup: (_host, opts, callback) => opts.all ? callback(null, addresses) : callback(null, addresses[0].address, addresses[0].family) }, res => resolve({ status: res.statusCode, headers: res.headers, body: res }));
        request.on('error', reject); if (options.body) request.write(options.body); request.end();
      });
    }
    if (response.status < 200 || response.status >= 300) {
      response.body?.destroy?.(); await response.body?.cancel?.();
      const retry = response.headers?.get?.('retry-after') ?? response.headers?.['retry-after'];
      const retryAfterMs = typeof retry === 'string' && /^\d+(?:\.\d+)?$/.test(retry) ? Number(retry) * 1000 :
        typeof retry === 'string' && Number.isFinite(Date.parse(retry)) ? Math.max(0, Date.parse(retry) - Date.now()) : undefined;
      throw Object.assign(fault('PROVIDER_HTTP_STATUS'), { status: response.status, ...(Number.isFinite(retryAfterMs) ? { retryAfterMs } : {}) });
    }
    const chunks = []; let length = 0;
    if (response.body) {
      for await (const chunk of response.body) { const bytes = Buffer.from(chunk); length += bytes.length; if (length > maxBytes) { abort.abort(); throw fault('PROVIDER_RESPONSE_TOO_LARGE'); } chunks.push(bytes); }
    } else { const bytes = Buffer.from(await response.text()); if (bytes.length > maxBytes) throw fault('PROVIDER_RESPONSE_TOO_LARGE'); chunks.push(bytes); }
    const body = Buffer.concat(chunks).toString('utf8');
    if (response.status === 204 && !body.trim()) return null;
    return JSON.parse(body);
  } catch (e) {
    const error = fault(/^PROVIDER_[A-Z_]+$/.test(e.code || '') ? e.code : abort.signal.aborted ? 'PROVIDER_HTTP_TIMEOUT' : 'PROVIDER_HTTP_FAILED');
    if (e.code === 'PROVIDER_HTTP_STATUS') { error.status = e.status; if (Number.isFinite(e.retryAfterMs)) error.retryAfterMs = e.retryAfterMs; }
    throw error;
  }
  finally { clearTimeout(timer); }
}

const templates = ['generic-http','ipfoxy','kookeey','tencent-lighthouse','aliyun-swas'];
const providerLabels = { 'generic-http':'Custom REST HTTP', ipfoxy:'Static ISP Line', kookeey:'Gateway Channel', 'tencent-lighthouse':'Tencent Cloud Lighthouse', 'aliyun-swas':'Alibaba Cloud SWAS' };
const isCloud = id => ['tencent-lighthouse','aliyun-swas'].includes(id);
const DEFAULT_ID = 'default';
const configKeys = ['id','template_id','label','enabled','base_url','auth_header','secret_header','auth_scheme','extra_headers','field_map','endpoints_config','cooldown_days','last_sync_at','last_sync_summary','last_error_code'];
function configValue(raw) {
  if (!raw || Object.keys(raw).some(k => !configKeys.includes(k)) || !validId(raw.id) || !templates.includes(raw.template_id) || !clean(raw.label || '', 160)) throw fault('PROVIDER_CONFIG_INVALID');
  if (raw.base_url) { const url = validateProviderUrl(raw.base_url); if (url.search) throw fault('PROVIDER_CONFIG_INVALID'); }
  if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') throw fault('PROVIDER_CONFIG_INVALID');
  for (const header of [raw.auth_header,raw.secret_header]) if (header && (!/^[A-Za-z][A-Za-z0-9-]{0,63}$/.test(header) || /^(host|cookie|content-length|connection)$/i.test(header))) throw fault('PROVIDER_CONFIG_INVALID');
  if (raw.auth_scheme && !['bearer','header'].includes(raw.auth_scheme)) throw fault('PROVIDER_QUERY_CREDENTIAL_FORBIDDEN');
  for (const [key, value] of Object.entries(raw.extra_headers || {})) if (!/^[a-z][a-z0-9-]{0,63}$/i.test(key) || /key|token|secret|password|auth|cookie|host|connection|content-length/i.test(key) || !clean(value, 200)) throw fault('PROVIDER_CONFIG_INVALID');
  for (const [key,value] of Object.entries(raw.field_map || {})) if (!clean(key, 80) || !clean(value, 160) || value.split('.').some(k => ['__proto__','prototype','constructor'].includes(k))) throw fault('PROVIDER_CONFIG_INVALID');
  for (const [key,v] of Object.entries(raw.endpoints_config || {})) {
    if (!['summary','list','quote','acquire','renew','release'].includes(key) || !v || Object.keys(v).some(k => !['method','path','encoding'].includes(k)) || !['GET','POST','PUT','DELETE'].includes(v.method) || !clean(v.path, 512) || !/^\/(?!\/)/.test(v.path) || v.path.includes('..') || /[?#\\]/.test(v.path) || (v.encoding && !['json','form','multipart'].includes(v.encoding))) throw fault('PROVIDER_CONFIG_INVALID');
  }
  return { ...clone(raw), label: raw.label || raw.id, enabled: raw.enabled !== false, cooldown_days: days(raw.cooldown_days ?? 30) };
}

export class IpProviderRuntime {
  constructor({ dataDir, secretVault, proxyPool, cooldownStore, profileStore, envRuntime, receiptStore, policyEngine, fetchImpl, nowFn = Date.now }) {
    Object.assign(this, { secretVault, proxyPool, cooldownStore, profileStore, envRuntime, receiptStore, policyEngine, fetchImpl, nowFn });
    this.file = path.join(dataDir, 'ip-providers.json'); this.rows = new Map(); this.quotes = new Map(); this.queue = Promise.resolve(); this.registry = new NetworkProviderRegistry();
    for (const id of templates) this.rows.set(id, configValue({ id, template_id: id, label: providerLabels[id] }));
    if (fs.existsSync(this.file)) {
      try { if (fs.statSync(this.file).size > 1024 ** 2) throw Error(); const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (data.version !== 2 || !Array.isArray(data.providers) || data.providers.length > 100) throw Error();
        const seen = new Set(); for (const raw of data.providers) { if (seen.has(raw.id)) throw Error(); seen.add(raw.id); this.rows.set(raw.id, configValue({ ...raw, label: /ipfoxy|kookeey/i.test(raw.label || '') ? providerLabels[raw.template_id] : raw.label })); }
      } catch { throw fault('PROVIDER_STORE_INVALID'); }
    }
  }
  serial(fn) { const task = this.queue.then(fn); this.queue = task.catch(() => {}); return task; }
  require(id) { const row = this.rows.get(id); if (!row) throw fault('PROVIDER_NOT_FOUND'); return clone(row); }
  cooldownDaysFor(id) { return this.rows.get(id)?.cooldown_days ?? this.cooldownStore?.defaultCooldownDays ?? 30; }
  save(row) { const rows = new Map(this.rows); rows.set(row.id, row); atomicWrite(this.file, { version: 2, providers: [...rows.values()] }); this.rows = rows; }
  invalidateQuotes(id) { for (const [key,q] of this.quotes) if (q.provider_id === id) this.quotes.delete(key); }
  async list() {
    return Promise.all([...this.rows.values()].map(async row => ({ ...clone(row), has_api_key: await this.hasApiKey(row.id), kind: 'adapter',
      capabilities: ['list','resolve','health','summary','sync','quote','acquire','renew','release'] })));
  }
  configure(providerId, patch) { return this.serial(async () => {
    const prior = this.rows.get(providerId) || { id: providerId, template_id: patch.template_id };
    if (this.rows.size >= 100 && !this.rows.has(providerId)) throw fault('PROVIDER_LIMIT');
    if (Object.keys(patch).some(k => !configKeys.includes(k) || ['id','last_sync_at','last_sync_summary','last_error_code'].includes(k))) throw fault('PROVIDER_CONFIG_INVALID');
    const row = configValue({ ...prior, ...patch, id: providerId });
    const key = await this.secretVault?.get('network-provider/' + providerId + '/api_key');
    assertNoSecretReflection(row, [key?.apiKey,key?.apiSecret]); this.save(row); this.invalidateQuotes(providerId); return { ...row, has_api_key: Boolean(key) };
  }); }
  saveApiKey(id, { apiKey, apiSecret = '' }) { return this.serial(async () => {
    const config=this.require(id);
    if (!clean(apiKey, 4096) || !apiKey.trim() || !clean(apiSecret, 4096)) throw fault('PROVIDER_CREDENTIAL_INVALID');
    if (isCloud(config.template_id) && !apiSecret.trim()) throw fault('PROVIDER_CREDENTIAL_INVALID');
    assertNoSecretReflection(this.require(id), [apiKey,apiSecret]);
    try { await this.secretVault.set('network-provider/' + id + '/api_key', { apiKey, apiSecret }); }
    catch { throw fault('PROVIDER_CREDENTIAL_UNAVAILABLE'); }
    this.invalidateQuotes(id); return { has_api_key: true };
  }); }
  clearApiKey(id) { return this.serial(async () => { this.require(id); await this.secretVault.delete('network-provider/' + id + '/api_key'); this.invalidateQuotes(id); return { has_api_key: false }; }); }
  async hasApiKey(id) { this.require(id); try { return this.secretVault?.has ? await this.secretVault.has('network-provider/' + id + '/api_key') : Boolean(await this.secretVault?.get('network-provider/' + id + '/api_key')); } catch { return false; } }
  async context(id) {
    const config = this.require(id); if (!config.enabled) throw fault('PROVIDER_DISABLED');
    let credentials; try { credentials = await this.secretVault.get('network-provider/' + id + '/api_key'); } catch { throw fault('PROVIDER_CREDENTIAL_UNAVAILABLE'); }
    if (!credentials?.apiKey) throw fault('PROVIDER_CREDENTIAL_REQUIRED');
    const adapter = await import(new URL('../modules/ip-providers/' + config.template_id + '/provider.js', import.meta.url));
    return { config, credentials, adapter: adapter.createProvider({ config, credentials, checkPayload: payload => assertNoSecretReflection(payload, Object.values(credentials)), fetch: (url, options) => safeProviderFetch(url, { ...options, fetchImpl: this.fetchImpl }) }) };
  }
  async withProvider(id, action) {
    const ctx = await this.context(id);
    try { return await action(ctx); }
    catch (e) {
      const code = /^(?:PROVIDER_|PROXY_POOL_|MODULE_SECRET_REFLECTION|COOLDOWN_)[A-Z_]*$/.test(e.code || '') ? e.code : 'PROVIDER_REQUEST_FAILED';
      try { this.save({ ...this.require(id), last_error_code: code }); } catch { /* Preserve the original fixed error if the store is unavailable. */ }
      throw fault(code);
    }
    finally { ctx.credentials = null; ctx.adapter = null; }
  }
  getAccountSummary(id) { return this.serial(() => this.withProvider(id, async ({adapter,credentials}) => {
    const raw = await adapter.getAccountSummary(); assertNoSecretReflection(raw, Object.values(credentials));
    return { ok: true, balance: raw.balance ?? null, currency: raw.currency || null, active_count: raw.active_count ?? null, expiring_count: raw.expiring_count ?? null, fetched_at: new Date(this.nowFn()).toISOString() };
  })); }
  async mergeEndpoints(id, items, credentials, markMissing = true) {
    if (!Array.isArray(items) || items.length > 500) throw fault('PROVIDER_ENDPOINT_LIMIT');
    const secrets = [...Object.values(credentials), ...items.flatMap(item => [item.username,item.password,item.credential?.username,item.credential?.password])];
    const mapped = items.map(item => {
      const { username, password, credential, ...metadata } = item;
      assertNoSecretReflection(metadata, secrets);
      return { ...metadata, ...((username !== undefined || password !== undefined || credential) ? { credential: credential || { username, password } } : {}) };
    });
    try { return await this.proxyPool.upsertSyncedEndpoints(id, mapped, { markMissing }); }
    finally { for (const item of mapped) { item.credential = null; } for (const item of items) { delete item.username; delete item.password; delete item.credential; } secrets.fill(null); }
  }
  syncEndpoints(id) { return this.serial(() => this.withProvider(id, async ({ adapter, credentials, config }) => {
    const result = await this.mergeEndpoints(id, await adapter.listEndpoints(), credentials, !isCloud(config.template_id));
    const synced_at = new Date(this.nowFn()).toISOString(), summary = { provider_id: id, synced_at, ...result };
    assertNoSecretReflection(summary, Object.values(credentials)); this.save({ ...this.require(id), last_sync_at: synced_at, last_sync_summary: summary, last_error_code: null }); return summary;
  })); }
  quoteOrder(id, { action, params = {}, remote = false } = {}) { return this.serial(() => this.withProvider(id, async ({ adapter, credentials }) => {
    if (!['acquire','renew'].includes(action) || !params || Array.isArray(params) || JSON.stringify(params).length > 16384 || /"(?:api[_-]?(?:key|secret)|access[_-]?key|token|password|secret|username|authorization|credential)"\s*:/i.test(JSON.stringify(params))) throw fault('PROVIDER_QUOTE_INVALID');
    assertNoSecretReflection(params, Object.values(credentials));
    const raw = await adapter.quoteOrder({ action, params }); assertNoSecretReflection(raw, Object.values(credentials));
    if (!Number.isFinite(raw.amount) || raw.amount < 0 || !/^[A-Z]{3}$/.test(raw.currency) || !Number.isInteger(raw.quantity) || raw.quantity < 1 || raw.quantity > 500 || !Number.isInteger(raw.duration_days) || raw.duration_days < 1 || raw.duration_days > 3650 || !clean(raw.summary || '', 500)) throw fault('PROVIDER_QUOTE_INVALID');
    for (const [key,q] of this.quotes) if (Date.parse(q.expires_at) <= this.nowFn()) this.quotes.delete(key);
    if (this.quotes.size >= 200) throw fault('PROVIDER_QUOTE_LIMIT');
    const quote = { quote_id: 'quote-' + randomUUID(), provider_id: id, action, summary: raw.summary || action, amount: raw.amount, currency: raw.currency,
      quantity: raw.quantity, duration_days: raw.duration_days, expires_at: new Date(this.nowFn() + 600000).toISOString() };
    const nonce = randomBytes(16).toString('hex'), quote_hash = createHash('sha256').update(JSON.stringify({ ...quote, params, nonce })).digest('hex');
    this.quotes.set(quote.quote_id, { ...quote, quote_hash, params: clone(params), nonce, remote }); return { ...quote, quote_hash };
  })); }
  executePaidOrder({ quoteId, quoteHash, confirmed = false, remote = false, actor = 'local-ui', action, autoBindProfileId = null, expectedCountry, enableSafety = true, safety } = {}) {
    if (remote === true || actor !== 'local-ui') return Promise.reject(fault('PROVIDER_PAYMENT_APPROVAL_REQUIRED'));
    return this.serial(async () => {
      const q = this.quotes.get(quoteId);
      if (confirmed !== true || !q || (action && q.action !== action) || typeof quoteHash !== 'string' || !/^[a-f0-9]{64}$/.test(quoteHash) || !timingSafeEqual(Buffer.from(q.quote_hash), Buffer.from(quoteHash))) throw fault('PROVIDER_QUOTE_INVALID');
      if (Date.parse(q.expires_at) <= this.nowFn()) { this.quotes.delete(quoteId); throw fault('PROVIDER_QUOTE_EXPIRED'); }
      if (autoBindProfileId) this.profileStore.require(autoBindProfileId);
      this.quotes.delete(quoteId);
      const audit = { request_id: q.quote_id, tool: 'ip-provider-' + q.action, client: actor, status: 'claimed', risk_tier: 'irreversible', at: new Date(this.nowFn()).toISOString(), provider_id: q.provider_id, amount: q.amount, currency: q.currency };
      const record = (status, extra = {}) => { this.receiptStore?.set(q.quote_id, { ...audit, ...extra, status }); this.receiptStore?.save(); };
      record('claimed');
      try { return await this.withProvider(q.provider_id, async ({ adapter, credentials }) => {
        const result = await adapter[q.action === 'acquire' ? 'acquireEndpoint' : 'renewEndpoint']({ params: clone(q.params), quote: { amount: q.amount, currency: q.currency } });
        if (result?.endpoints) await this.mergeEndpoints(q.provider_id, result.endpoints, credentials, false);
        assertNoSecretReflection(result, Object.values(credentials));
        const reply = { ok: true, quote_id: q.quote_id, provider_id: q.provider_id, action: q.action, ...(result.order_id ? { order_id: result.order_id, sync_required: true } : {}), ...(result.instance_ids ? { instance_ids: result.instance_ids, region: result.region } : {}) };
        record('completed', result.order_id ? { order_id: result.order_id } : {});
        // Delivery is already committed: a local binding error must never invite a second purchase.
        const delivered = this.proxyPool.listEndpoints().find(e => e.provider_id === q.provider_id && result.endpoints?.some(v => v.external_id === e.external_id));
        if (autoBindProfileId && delivered) {
          try { await this.bindWithSafety(delivered.id, autoBindProfileId, expectedCountry || delivered.country, enableSafety, safety); reply.bound_profile_id = autoBindProfileId; }
          catch { reply.binding_required = true; reply.endpoint_id = delivered.id; }
        }
        return reply;
      }); } catch { record('unknown'); throw fault('PROVIDER_ORDER_UNKNOWN'); }
    });
  }
  acquireEndpoint(args) { return this.executePaidOrder({ ...args, action: 'acquire' }); }
  renewEndpoint(args) { return this.executePaidOrder({ ...args, action: 'renew' }); }
  listCatalog(id, options = {}) { return this.serial(async () => {
    const config = this.require(id), regionTable = config.template_id === 'tencent-lighthouse' ? tencentRegions : config.template_id === 'aliyun-swas' ? aliyunRegions : null;
    const country = options.country || 'US', regions = regionTable?.[country] || [];
    if (regionTable && (!regions.length || options.region && !regions.some(r => r.id === options.region))) throw fault('PROVIDER_REGION_INVALID');
    if (await this.hasApiKey(id)) return this.withProvider(id, async ({adapter,credentials}) => {
      if (!adapter.listCatalog) return {live:false,provider_id:id,country,regions:[],plans:[]};
      const raw=await adapter.listCatalog(options); assertNoSecretReflection(raw,Object.values(credentials)); return {...raw,live:true,provider_id:id};
    });
    return {live:false,provider_id:id,country,region:options.region || regions[0]?.id || null,regions,blueprint_id:null,
      reference:config.template_id === 'tencent-lighthouse' ? 'CNY 24–32 / month' : config.template_id === 'aliyun-swas' ? 'CNY 25–34 / month' : 'Dedicated static IPv4',
      plans:regionTable ? [{id:'reference',cpu:2,memory_gb:2,bandwidth_mbps:null,price:null,currency:null}] : []};
  }); }
  listCloudInstances(id, options = {}) { return this.serial(() => this.withProvider(id, async ({adapter,credentials}) => {
    if (!adapter.listInstances) throw fault('PROVIDER_CONFIG_INVALID');
    const rows=await adapter.listInstances(options); assertNoSecretReflection(rows,Object.values(credentials));
    return {instances:rows.map(i=>({...i,provisioned_endpoint_id:this.proxyPool.listEndpoints().find(e=>e.provider_id===id && e.external_id===i.instance_id)?.id || null}))};
  })); }
  async applySafety(profileId, country, {remote = false, actor = 'local-ui', failClosed = true, pauseDrift = true, envSync = true} = {}) {
    if (remote === true || actor !== 'local-ui') throw fault('PROVIDER_PAYMENT_APPROVAL_REQUIRED');
    const p=this.profileStore.require(profileId), normalized=String(country || p.network.expected_country || '').toUpperCase();
    if (!/^[A-Z]{2}$/.test(normalized)) throw fault('PROVIDER_REGION_INVALID');
    this.profileStore.update(profileId,{network:{fail_closed:failClosed !== false,expected_country:normalized,pause_on_ip_drift:pauseDrift !== false},...(envSync !== false ? {env:{webrtc_policy:'disable_non_proxied_udp',timezone:'auto'}} : {})});
    this.policyEngine?.revokeProfile(profileId);
    await this.envRuntime?.applyProxy?.(this.profileStore.require(profileId));
    return {ok:true,profile_id:profileId,safety_applied:true};
  }
  async bindWithSafety(endpointId, profileId, country, enableSafety = true, safety = {}) {
    await this.proxyPool.bindToProfile({endpointId,profileId,profileStore:this.profileStore,envRuntime:this.envRuntime,cooldownStore:this.cooldownStore});
    if (enableSafety !== false) await this.applySafety(profileId,country,safety);
    this.policyEngine?.revokeProfile(profileId);
  }
  provisionCloudInstance(id, {instanceId,region,country,proto = 'socks5',allowCidr,allowAnyIp = false,autoBindProfileId = null,enableSafety = true,remote = false,actor = 'local-ui',safety} = {}) {
    if (remote === true || actor !== 'local-ui') return Promise.reject(fault('PROVIDER_PAYMENT_APPROVAL_REQUIRED'));
    return this.serial(async () => {
      if (autoBindProfileId) this.profileStore.require(autoBindProfileId);
      if (this.proxyPool.listEndpoints().some(e=>e.provider_id===id && e.external_id===instanceId)) throw fault('PROVIDER_INSTANCE_ALREADY_PROVISIONED');
      if (this.receiptStore?.values().some(r=>r.tool==='ip-provider-provision-instance' && r.provider_id===id && r.instance_id===instanceId && ['claimed','unknown'].includes(r.status))) throw fault('PROVIDER_PROVISION_FAILED');
      const ip=this.profileStore?.require(autoBindProfileId || DEFAULT_ID).egress_last_check?.ip || this.profileStore?.require(DEFAULT_ID).egress_last_check?.ip;
      const cidr=allowAnyIp === true ? '0.0.0.0/0' : allowCidr ? validateCidr(allowCidr) : ip ? validateCidr(ip) : null;
      if (!cidr) throw fault('PROVIDER_CIDR_REQUIRED');
      const requestId='provision-'+randomUUID();let invocationId=null;
      const record=(status,extra={})=>{this.receiptStore?.set(requestId,{request_id:requestId,tool:'ip-provider-provision-instance',risk_tier:'commit',client:actor,provider_id:id,instance_id:instanceId,region:region || null,...(invocationId?{invocation_id:invocationId}:{}),status,at:new Date(this.nowFn()).toISOString(),...extra});this.receiptStore?.save();};
      return this.withProvider(id,async ({adapter,credentials})=>{
        if (!adapter.provisionProxy) throw fault('PROVIDER_CONFIG_INVALID');
        const generated=generateProxyCredentials();
        record('claimed'); let res;
        try {
          res=await adapter.provisionProxy({instanceId,region,country,proto,allowCidr:cidr,...generated,onInvocation:value=>{invocationId=value;record('claimed');}});
          await this.mergeEndpoints(id,[res.endpoint],credentials,false);
          const endpoint=this.proxyPool.listEndpoints().find(e=>e.provider_id===id && e.external_id===instanceId);
          if (!endpoint) throw fault('PROVIDER_PROVISION_FAILED');
          record('completed',{invocation_id:res.invocation_id,endpoint_id:endpoint.id});
          let bound=null,binding_required=false;
          if (autoBindProfileId) {try {await this.bindWithSafety(endpoint.id,autoBindProfileId,country || endpoint.country,enableSafety,safety);bound=autoBindProfileId;}catch {binding_required=true;}}
          return {ok:true,invocation_id:res.invocation_id,endpoint_id:endpoint.id,proxy_rules:endpoint.proxy_rules,country:endpoint.country,bound_profile_id:bound,safety_applied:Boolean(bound && enableSafety !== false),binding_required};
        } catch (e) { record(['PROVIDER_INSTANCE_NOT_RUNNING','PROVIDER_REGION_INVALID','PROVIDER_BOOTSTRAP_INVALID','PROVIDER_CIDR_INVALID'].includes(e.code) ? 'failed' : 'unknown'); throw e; }
        finally {generated.username=null;generated.password=null;if(res?.endpoint){delete res.endpoint.username;delete res.endpoint.password;}}
      });
    });
  }
  releaseEndpoint({ endpointId, providerId, profileId, reason = 'manual_release', callUpstream = false, cooldownDays, remote = false }) {
    if (callUpstream && remote) return Promise.reject(fault('PROVIDER_PAYMENT_APPROVAL_REQUIRED'));
    return this.serial(async () => {
      const row = this.proxyPool.resolveEndpoint(endpointId);
      cooldownDays ??= row.provider_id && this.rows.has(row.provider_id) ? this.require(row.provider_id).cooldown_days : this.cooldownStore.defaultCooldownDays;
      if (providerId && providerId !== row.provider_id) throw fault('PROVIDER_ENDPOINT_INVALID');
      const bound = this.profileStore?.list().filter(p => p.network.mode === 'fixed_servers' && p.network.endpoint_ref === endpointId) || [];
      if (profileId && bound.some(p => p.id !== profileId)) throw fault('PROVIDER_ENDPOINT_IN_USE');
      const owners = bound.length ? bound : [profileId ? this.profileStore.require(profileId) : null];
      for (const p of owners) this.cooldownStore.recordRelease({ endpointId, proxyRules: row.proxy_rules, egressIp: p?.egress_last_check?.ip || row.last_ip, providerId: row.provider_id,
        externalId: row.external_id, profileId: p?.id || null, profileName: p?.name || null, reason, cooldownDays });
      for (const p of bound) {
        this.profileStore.update(p.id, { network: { mode: 'direct', proxy_rules: '', bypass_rules: '', fail_closed: false, endpoint_ref: null, credential_ref: null } });
        this.policyEngine?.revokeProfile(p.id); await this.secretVault?.delete('proxy/' + p.id); await this.envRuntime?.resetProxyAuth?.(p.id); await this.envRuntime?.applyProxy?.(this.profileStore.require(p.id));
      }
      if (callUpstream) await this.withProvider(row.provider_id, ({adapter}) => adapter.releaseEndpoint({ params: { external_id: row.external_id } }));
      await this.proxyPool.update(endpointId, { provider_status: 'released' }); return { released: true, endpoint_id: endpointId };
    });
  }
  syncMcpProviders(moduleHost) { return syncMcpNetworkProviders({ registry: this.registry, moduleHost }); }
}
