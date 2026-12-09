import fs from 'node:fs';
import path from 'node:path';
import { isIP } from 'node:net';
import { randomUUID } from 'node:crypto';
import { normalizeNetworkProxyConfig, parseProxyEndpoint } from './network-proxy.js';

const fault = code => Object.assign(new Error(code), { code });
const clone = v => JSON.parse(JSON.stringify(v));
const clean = (value, max = 160) => typeof value === 'string' && value.length <= max && !/[\x00-\x1f\x7f-\x9f]/.test(value);
const validId = id => typeof id === 'string' && /^[a-z][a-z0-9_-]{1,63}$/.test(id);
export function expiryStatus(expiresAt, nowMs = Date.now()) {
  if (!expiresAt || !Number.isFinite(Date.parse(expiresAt))) return { status: 'none', days_left: null };
  const left = (Date.parse(expiresAt) - nowMs) / 86400000;
  return { status: left <= 0 ? 'expired' : left <= 7 ? 'expiring_soon' : 'ok', days_left: Math.ceil(left) };
}
export function parseFormattedProxyLine(rawLine, defaultScheme = 'http') {
  try {
    if (!['http','https','socks5'].includes(defaultScheme) || typeof rawLine !== 'string') throw Error();
    const line = rawLine.trim(); if (!line || line.startsWith('#')) return null;
    if (!clean(rawLine, 8192)) throw Error();
    let address = line, credential = null;
    const schemeMatch = /^(https?|socks5h?):\/\//i.exec(address);
    if (!schemeMatch && address.includes('://')) throw Error();
    const scheme = schemeMatch ? schemeMatch[1].toLowerCase().replace('socks5h','socks5') : defaultScheme;
    if (schemeMatch) address = address.slice(schemeMatch[0].length);
    const decode = value => decodeURIComponent(value);
    if (address.includes('@')) {
      const at = address.lastIndexOf('@'), auth = address.slice(0, at), colon = auth.indexOf(':');
      if (colon < 1) throw Error();
      credential = { username: decode(auth.slice(0, colon)), password: decode(auth.slice(colon + 1)) }; address = address.slice(at + 1);
    } else if (!schemeMatch) {
      const match = /^(\[[^\]]+\]|[^:]+):(\d+):([^:]+):(.*)$/.exec(address);
      if (match) { address = match[1] + ':' + match[2]; credential = { username: decode(match[3]), password: decode(match[4]) }; }
    }
    if (credential && (!credential.username || !credential.password || !clean(credential.username, 512) || !clean(credential.password, 4096))) throw Error();
    const parts = /^(\[[^\]]+\]|[^:\s/?#@]+):(\d+)$/.exec(address); if (!parts) throw Error();
    const host = parts[1].replace(/^\[|\]$/g, ''), port = Number(parts[2]);
    if (parts[1].startsWith('[') && isIP(host) !== 6) throw Error();
    if (!Number.isInteger(port) || port < 1 || port > 65535 || !(isIP(host) || (host.length <= 253 && host.split('.').every(v => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(v))))) throw Error();
    if (/^[\d.]+$/.test(host) && !isIP(host)) throw Error();
    const url = new URL(scheme + '://' + (isIP(host) === 6 ? '[' + host + ']' : host) + ':' + port);
    return { proxy_rules: scheme + '://' + url.hostname.toLowerCase() + ':' + port, credential };
  } catch { throw fault('PROXY_POOL_FORMAT_INVALID'); }
}
function endpointKey(rules) {
  const p = parseProxyEndpoint(rules); if (!p) return null;
  return p.scheme.toLowerCase() + '://' + p.host.toLowerCase().replace(/^\[|\]$/g, '') + ':' + p.port;
}
export function detectProxyCollisions(profiles = [], endpoints = []) {
  const by_profile = Object.create(null), groups = [], maps = new Map();
  for (const p of profiles) {
    if (p.network?.mode !== 'fixed_servers') continue;
    const endpoint = endpoints.find(row => row.id === p.network.endpoint_ref);
    const ip = p.egress_last_check?.ip || endpoint?.last_ip;
    for (const [kind, value] of [['endpoint_ref', p.network.endpoint_ref], ['proxy_endpoint', endpointKey(p.network.proxy_rules || endpoint?.proxy_rules)], ['egress_ip', isIP(ip || '') ? new URL('http://' + (isIP(ip) === 6 ? '[' + ip + ']' : ip)).hostname : null]]) {
      if (!value) continue; const key = kind + '|' + value;
      if (!maps.has(key)) maps.set(key, { kind, value, profiles: [] }); maps.get(key).profiles.push(p);
    }
  }
  for (const group of maps.values()) if (group.profiles.length > 1) {
    groups.push({ kind: group.kind, value: group.value, profile_ids: group.profiles.map(p => p.id), profile_names: group.profiles.map(p => p.name) });
    for (const p of group.profiles) { by_profile[p.id] ||= []; by_profile[p.id].push({ kind: group.kind, value: group.value,
      other_profile_ids: group.profiles.filter(o => o.id !== p.id).map(o => o.id), other_profile_names: group.profiles.filter(o => o.id !== p.id).map(o => o.name) }); }
  }
  return { by_profile, groups };
}
function normalize(input) {
  if (!input || !clean(input.proxy_rules, 512) || input.proxy_rules.includes('@') || !input.proxy_rules.trim() ||
      input.proxy_rules.split(/[;,]/).some(v => !parseProxyEndpoint(v)) || (input.bypass_rules !== undefined && !clean(input.bypass_rules, 2048))) throw fault('PROXY_POOL_ENDPOINT_INVALID');
  if ((input.fail_closed !== undefined && typeof input.fail_closed !== 'boolean') || (input.fail_closed && input.bypass_rules && input.bypass_rules !== '<local>')) throw fault('PROXY_POOL_ENDPOINT_INVALID');
  const proxy = normalizeNetworkProxyConfig({ mode: 'fixed_servers', proxy_rules: input.proxy_rules, bypass_rules: input.bypass_rules || '', fail_closed: input.fail_closed === true });
  if (proxy.mode !== 'fixed_servers' || !clean(input.label || '', 160) || (input.country != null && !/^[A-Z]{2}$/.test(input.country)) ||
      (input.tags !== undefined && (!Array.isArray(input.tags) || input.tags.length > 30 || input.tags.some(v => !clean(v, 80))))) throw fault('PROXY_POOL_ENDPOINT_INVALID');
  if ((input.expires_at != null && !/^\d{4}-\d{2}-\d{2}T/.test(input.expires_at)) || (input.expires_at != null && !Number.isFinite(Date.parse(input.expires_at))) ||
      !['unknown','datacenter','isp','residential'].includes(input.ip_type || 'unknown') || (input.last_ip != null && !isIP(input.last_ip)) || (input.notes != null && typeof input.notes !== 'string')) throw fault('PROXY_POOL_ENDPOINT_INVALID');
  if ((input.provider_id != null && !validId(input.provider_id)) || (input.external_id != null && (!clean(input.external_id, 200) || !input.external_id)) ||
      !['active','provider_missing','released'].includes(input.provider_status || 'active') || [input.last_profile_id,input.last_profile_name].some(v => v != null && !clean(v, 160))) throw fault('PROXY_POOL_ENDPOINT_INVALID');
  return { provider_id: input.provider_id || null, external_id: input.external_id || null, provider_status: input.provider_status || 'active',
    last_profile_id: input.last_profile_id || null, last_profile_name: input.last_profile_name || null,
    expires_at: input.expires_at ? new Date(input.expires_at).toISOString() : null, ip_type: input.ip_type || 'unknown',
    notes: (input.notes || '').replace(/[\x00-\x1f\x7f-\x9f]/g, '').slice(0, 200), last_ip: input.last_ip || null, proxy_rules: proxy.proxy_rules, bypass_rules: proxy.bypass_rules, label: input.label || '', country: input.country || null, tags: [...new Set(input.tags || [])], fail_closed: input.fail_closed === true };
}

export class NetworkProviderRegistry {
  constructor() { this.providers = new Map(); }
  register(provider) {
    if (!validId(provider?.id) || this.providers.has(provider.id) || ['listEndpoints', 'resolveEndpoint', 'checkHealth'].some(name => typeof provider[name] !== 'function') ||
      (provider.kind && !['builtin','adapter','mcp'].includes(provider.kind)) || (provider.capabilities && (!Array.isArray(provider.capabilities) || provider.capabilities.some(v => typeof v !== 'string' || !/^[a-z_]{1,40}$/.test(v))))) throw fault('NETWORK_PROVIDER_INVALID');
    this.providers.set(provider.id, provider); return provider;
  }
  get(id) { const p = this.providers.get(id); if (!p) throw fault('NETWORK_PROVIDER_NOT_FOUND'); return p; }
  list() { return [...this.providers.values()].map(p => ({ id: p.id, label: p.label || p.id, capabilities: [...(p.capabilities || ['list','resolve','health'])], kind: p.kind || 'builtin' })); }
  listEndpoints(id) { return this.get(id).listEndpoints(); }
  resolveEndpoint(id, ref) { return this.get(id).resolveEndpoint(ref); }
  checkHealth(id, ref, options) { return this.get(id).checkHealth(ref, options); }
}

export class ByoProxyProvider {
  constructor(dataDir, { secretVault, probeFn } = {}) {
    this.id = 'byo-proxy'; this.label = 'Bring your own proxy'; this.file = path.join(dataDir, 'proxy-pool.json');
    this.secretVault = secretVault; this.probeFn = probeFn; this.queue = Promise.resolve(); this.rows = [];
    if (fs.existsSync(this.file)) {
      try {
        if (fs.statSync(this.file).size > 16 * 1024 ** 2) throw Error();
        const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (data.version !== 1 || !Array.isArray(data.endpoints) || data.endpoints.length > 500) throw Error();
        const seen = new Set();
        this.rows = data.endpoints.map(row => {
          if (!validId(row.id) || seen.has(row.id) || 'password' in row || 'username' in row) throw Error(); seen.add(row.id);
          if (!Number.isFinite(Date.parse(row.created_at)) || !Number.isFinite(Date.parse(row.updated_at))) throw Error();
          const last = row.last_health;
          const health = last ? { ok: last.ok === true, checked_at: String(last.checked_at || '').slice(0, 40),
            latency_ms: Number.isFinite(last.latency_ms) ? Math.max(0, Math.min(30000, last.latency_ms)) : 0,
            country: /^[A-Z]{2}$/.test(last.country || '') ? last.country : null, error: last.ok === true ? null : 'PROVIDER_PROBE_FAILED' } : null;
          return { id: row.id, ...normalize(row), has_credential: row.has_credential === true, last_health: health, created_at: row.created_at, updated_at: row.updated_at };
        });
      } catch { throw fault('PROXY_POOL_STORE_INVALID'); }
    }
  }
  serial(run) { const task = this.queue.then(run); this.queue = task.catch(() => {}); return task; }
  save(rows = this.rows) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true }); const temporary = this.file + '.' + randomUUID() + '.tmp';
    try { const fd = fs.openSync(temporary, 'wx', 0o600); try { fs.writeFileSync(fd, JSON.stringify({ version: 1, endpoints: rows })); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } fs.renameSync(temporary, this.file); }
    finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
    this.rows = rows;
  }
  listEndpoints() { return clone(this.rows); }
  resolveEndpoint(id) { const row = this.rows.find(r => r.id === id); if (!row) throw fault('PROXY_POOL_NOT_FOUND'); return clone(row); }
  async credential(input) {
    if (input.username === undefined && input.password === undefined) return undefined;
    if (!this.secretVault || !clean(input.username, 512) || !clean(input.password, 4096) || !input.username || !input.password) throw fault('PROXY_POOL_CREDENTIAL_INVALID');
    return { username: input.username, password: input.password };
  }
  add(input) { return this.serial(async () => {
    if (this.rows.length >= 500) throw fault('PROXY_POOL_LIMIT');
    const value = normalize(input), credential = await this.credential(input), id = 'endpoint-' + randomUUID(), now = new Date().toISOString();
    if (credential) await this.secretVault.set('proxy-pool/' + id, credential);
    const row = { id, ...value, has_credential: Boolean(credential), last_health: null, created_at: now, updated_at: now };
    try { this.save([...this.rows, row]); } catch (e) { if (credential) await this.secretVault.delete('proxy-pool/' + id); throw e; }
    return clone(row);
  }); }
  importBatch(lines) { return this.serial(async () => {
    const inputs = Array.isArray(lines) ? lines : typeof lines === 'string' ? lines.split(/\r?\n/) : null;
    if (!inputs || inputs.length > 500) throw fault('PROXY_POOL_BATCH_INVALID');
    const values = inputs.filter(v => v !== '').map(value => {
      if (!clean(value, 512) || value.includes('@')) throw fault('PROXY_POOL_ENDPOINT_INVALID'); return normalize({ proxy_rules: value });
    });
    if (this.rows.length + values.length > 500) throw fault('PROXY_POOL_LIMIT');
    const now = new Date().toISOString(), rows = values.map(v => ({ id: 'endpoint-' + randomUUID(), ...v, has_credential: false, last_health: null, created_at: now, updated_at: now }));
    this.save([...this.rows, ...rows]); return clone(rows);
  }); }
  importFormattedBatch(text, { defaultScheme = 'http', failClosed = false, expiresAt = null, ipType = 'unknown', tags = [] } = {}) { return this.serial(async () => {
    if (typeof text !== 'string' || text.length > 4 * 1024 * 1024 || !['http','https','socks5'].includes(defaultScheme)) throw fault('PROXY_POOL_BATCH_INVALID');
    const parsed = text.split(/\r?\n/).map(line => parseFormattedProxyLine(line, defaultScheme)).filter(Boolean);
    if (parsed.length > 500 || this.rows.length + parsed.length > 500) throw fault('PROXY_POOL_LIMIT');
    const now = new Date().toISOString(), credentials = new Map();
    const rows = parsed.map(p => { const id = 'endpoint-' + randomUUID();
      if (p.credential) credentials.set(id, p.credential);
      return { id, ...normalize({ proxy_rules: p.proxy_rules, fail_closed: failClosed, expires_at: expiresAt, ip_type: ipType, tags }),
        has_credential: Boolean(p.credential), last_health: null, created_at: now, updated_at: now }; });
    if (credentials.size && (!this.secretVault || typeof this.secretVault.set !== 'function' || typeof this.secretVault.delete !== 'function')) throw fault('PROXY_POOL_CREDENTIAL_UNAVAILABLE');
    const written = [];
    try {
      for (const [id, credential] of credentials) { written.push(id); await this.secretVault.set('proxy-pool/' + id, credential); }
      this.save([...this.rows, ...rows]);
    } catch {
      let rollbackFailed = false;
      for (const id of written.reverse()) { try { await this.secretVault.delete('proxy-pool/' + id); } catch { rollbackFailed = true; } }
      throw fault(rollbackFailed ? 'PROXY_POOL_ROLLBACK_FAILED' : 'PROXY_POOL_IMPORT_FAILED');
    } finally { credentials.clear(); }
    return { imported_count: rows.length, with_credentials_count: rows.filter(r => r.has_credential).length, endpoints: clone(rows) };
  }); }
  update(id, patch) { return this.serial(async () => {
    const previous = this.resolveEndpoint(id), value = normalize({ ...previous, ...patch }), credential = await this.credential(patch);
    const priorCredential = credential ? await this.secretVault.get('proxy-pool/' + id) : null;
    const row = { ...previous, ...value, has_credential: credential ? true : previous.has_credential, last_health: null,
      updated_at: new Date(Math.max(Date.now(), Date.parse(previous.updated_at) + 1)).toISOString() };
    try { if (credential) await this.secretVault.set('proxy-pool/' + id, credential); this.save(this.rows.map(r => r.id === id ? row : r)); }
    catch { if (credential) { try { if (priorCredential) await this.secretVault.set('proxy-pool/' + id, priorCredential); else await this.secretVault.delete('proxy-pool/' + id); } catch { throw fault('PROXY_POOL_ROLLBACK_FAILED'); } } throw fault('PROXY_POOL_UPDATE_FAILED'); }
    return clone(row);
  }); }
  upsertSyncedEndpoints(providerId, items = [], { markMissing = true } = {}) { return this.serial(async () => {
    if (!validId(providerId) || !Array.isArray(items) || items.length > 500) throw fault('PROXY_POOL_BATCH_INVALID');
    const externalIds = new Set(), now = new Date().toISOString(), writes = new Map(); let created = 0, updated = 0, missing = 0;
    const incoming = [];
    try {
      for (const item of items) {
        if (!item || !clean(item.external_id, 200) || !item.external_id || externalIds.has(item.external_id)) throw fault('PROXY_POOL_ENDPOINT_INVALID');
        externalIds.add(item.external_id);
        const old = this.rows.find(r => r.provider_id === providerId && r.external_id === item.external_id), id = old?.id || 'endpoint-' + randomUUID();
        const value = normalize({ ...old, ...item, provider_id: providerId, provider_status: 'active' });
        const credential = item.credential ? await this.credential(item.credential) : undefined;
        if (credential) writes.set(id, credential);
        incoming.push({ ...old, ...value, id, has_credential: Boolean(credential || old?.has_credential), last_health: null, created_at: old?.created_at || now,
          updated_at: new Date(Math.max(Date.parse(now), Date.parse(old?.updated_at || now) + (old ? 1 : 0))).toISOString() });
        if (old) updated++; else created++;
      }
      if (this.rows.length + created > 500) throw fault('PROXY_POOL_LIMIT');
      const rows = this.rows.map(row => {
        const replacement = incoming.find(r => r.id === row.id); if (replacement) return replacement;
        if (markMissing && row.provider_id === providerId && row.provider_status === 'active' && !externalIds.has(row.external_id)) { missing++; return { ...row, provider_status: 'provider_missing', updated_at: now }; }
        return row;
      });
      rows.push(...incoming.filter(r => !this.rows.some(old => old.id === r.id)));
      const previous = new Map(), attempted = [];
      try {
        for (const [id,credential] of writes) { previous.set(id, await this.secretVault.get('proxy-pool/' + id)); attempted.push(id); await this.secretVault.set('proxy-pool/' + id, credential); }
        this.save(rows);
      } catch {
        let rollbackFailed = false;
        for (const id of attempted.reverse()) { try { const old = previous.get(id); if (old) await this.secretVault.set('proxy-pool/' + id, old); else await this.secretVault.delete('proxy-pool/' + id); } catch { rollbackFailed = true; } }
        throw fault(rollbackFailed ? 'PROXY_POOL_ROLLBACK_FAILED' : 'PROXY_POOL_SYNC_FAILED');
      }
      return { total: incoming.length, created, updated, missing, with_credentials: incoming.filter(r => r.has_credential).length };
    } catch (e) { throw fault(/^PROXY_POOL_[A-Z_]+$/.test(e.code || '') ? e.code : 'PROXY_POOL_SYNC_FAILED'); }
    finally { writes.clear(); incoming.forEach(r => { delete r.credential; delete r.username; delete r.password; }); }
  }); }
  upsertSyncedEndpoint(providerId, item) { return this.upsertSyncedEndpoints(providerId, [item], { markMissing: false }); }
  remove(id, { cooldownStore, profileStore, cooldownDays } = {}) { return this.serial(async () => {
    const original = this.resolveEndpoint(id), owners = profileStore?.list().filter(p => p.network.endpoint_ref === id) || [];
    if (!owners.length && (original.last_profile_id || original.last_ip)) owners.push({ id: original.last_profile_id, name: original.last_profile_name });
    for (const p of owners) cooldownStore?.recordRelease({ endpointId: id, proxyRules: original.proxy_rules, egressIp: p.egress_last_check?.ip || original.last_ip,
      providerId: original.provider_id, externalId: original.external_id, profileId: p.id || null, profileName: p.name || null, reason: 'endpoint_removed', cooldownDays });
    const row = this.resolveEndpoint(id), credential = row.has_credential ? await this.secretVault.get('proxy-pool/' + id) : null;
    try { if (row.has_credential) await this.secretVault.delete('proxy-pool/' + id); this.save(this.rows.filter(r => r.id !== id)); }
    catch { if (credential) { try { await this.secretVault.set('proxy-pool/' + id, credential); } catch { throw fault('PROXY_POOL_ROLLBACK_FAILED'); } } throw fault('PROXY_POOL_REMOVE_FAILED'); }
    return { removed: true };
  }); }
  async checkHealth(id, options = {}) {
    const original = this.resolveEndpoint(id);
    let result;
    try { result = this.probeFn ? await this.probeFn(original, options) : { ok: false, error: 'PROVIDER_PROBE_UNAVAILABLE' }; }
    catch { result = { ok: false, error: 'PROVIDER_PROBE_FAILED' }; }
    const health = { ok: result?.ok === true, checked_at: new Date().toISOString(), latency_ms: Number.isFinite(result?.latency_ms) ? Math.max(0, Math.min(30000, result.latency_ms)) : 0,
      country: typeof result?.country === 'string' && /^[A-Z]{2}$/.test(result.country) ? result.country : null,
      error: result?.ok === true ? null : 'PROVIDER_PROBE_FAILED' };
    return this.serial(async () => {
      const current = this.resolveEndpoint(id);
      if (current.updated_at !== original.updated_at) throw fault('PROXY_POOL_ENDPOINT_CHANGED');
      this.save(this.rows.map(r => r.id === id ? { ...r, last_health: health, last_ip: result?.ok && isIP(result?.ip || '') ? result.ip : r.last_ip } : r)); return clone(health);
    });
  }
  bindToProfile({ endpointId, profileId, profileStore, envRuntime, cooldownStore, allowCollision = false, allowCooldownOverride = false, cooldownDays }) { return this.serial(async () => {
    const row = this.resolveEndpoint(endpointId); const original = profileStore.require(profileId);
    const cooldown = cooldownStore?.checkConflict({ endpointId, proxyRules: row.proxy_rules, egressIp: row.last_ip, targetProfileId: profileId });
    if (cooldown?.blocked && !allowCooldownOverride) throw Object.assign(fault('PROXY_IN_COOLDOWN'), { cooldown_matches: cooldown.matches.map(r => ({ profile_name: r.last_profile_name, cooldown_until: r.cooldown_until, proxy: parseProxyEndpoint(r.proxy_key) ? new URL(r.proxy_key).host : '' })) });
    const candidate = { ...original, egress_last_check: row.last_ip ? { ip: row.last_ip } : null, network: { ...original.network, mode: 'fixed_servers', endpoint_ref: row.id, proxy_rules: row.proxy_rules } };
    const conflicts = detectProxyCollisions([...profileStore.list().filter(p => p.id !== profileId), candidate], this.rows).by_profile[profileId] || [];
    if (!allowCollision && conflicts.length) throw Object.assign(fault('PROXY_COLLISION_DETECTED'), { conflicts });
    const priorCredential = this.secretVault && await this.secretVault.get('proxy/' + profileId); let release;
    try {
    if (row.has_credential) {
      const credential = await this.secretVault.get('proxy-pool/' + row.id);
      if (!credential || !clean(credential.username, 512) || !clean(credential.password, 4096)) throw fault('PROXY_POOL_CREDENTIAL_INVALID');
      await this.secretVault.set('proxy/' + profileId, credential);
    } else if (profileStore.require(profileId).network.credential_ref && this.secretVault) await this.secretVault.delete('proxy/' + profileId);
    profileStore.update(profileId, { network: { mode: 'fixed_servers', proxy_rules: row.proxy_rules, bypass_rules: row.bypass_rules, fail_closed: row.fail_closed,
      provider_id: this.id, endpoint_ref: row.id, credential_ref: row.has_credential ? 'vault://proxy/' + profileId : null } });
    await envRuntime?.resetProxyAuth?.(profileId); await envRuntime?.applyProxy?.(profileStore.require(profileId));
    if (original.network.mode === 'fixed_servers' && (original.network.endpoint_ref !== row.id || original.network.proxy_rules !== row.proxy_rules)) {
      const old = this.rows.find(r => r.id === original.network.endpoint_ref);
      release = cooldownStore?.recordRelease({ endpointId: original.network.endpoint_ref, proxyRules: original.network.proxy_rules, egressIp: original.egress_last_check?.ip || old?.last_ip,
        providerId: old?.provider_id || null, externalId: old?.external_id || null, profileId, profileName: original.name, reason: 'endpoint_rebound', cooldownDays });
    }
    this.save(this.rows.map(r => r.id === row.id ? { ...r, last_profile_id: profileId, last_profile_name: original.name } : r));
    } catch {
      try { profileStore.update(profileId, { network: original.network });
        if (this.secretVault) { if (priorCredential) await this.secretVault.set('proxy/' + profileId, priorCredential); else await this.secretVault.delete('proxy/' + profileId); }
        await envRuntime?.resetProxyAuth?.(profileId); await envRuntime?.applyProxy?.(profileStore.require(profileId)); if (release) cooldownStore.clearEntry(release.id);
      } catch { throw fault('PROXY_POOL_ROLLBACK_FAILED'); }
      throw fault('PROXY_POOL_BIND_FAILED');
    }
    return profileStore.describe(profileId);
  }); }
}

export function createMcpNetworkProvider({ moduleHost, moduleId, profileId = 'default' }) {
  const call = async (toolName, args) => {
    const result = await moduleHost.callModuleTool({ moduleId, toolName, args, profileId, client: 'network-provider' });
    return result?.structuredContent || result;
  };
  const endpoint = raw => {
    if (!validId(raw?.id)) throw fault('PROXY_POOL_ENDPOINT_INVALID');
    return { id: raw.id, ...normalize(raw), has_credential: raw.has_credential === true, last_health: null };
  };
  return { id: moduleId, label: moduleHost.getModule(moduleId).name, kind: 'mcp', capabilities: ['list','resolve','health'],
    async listEndpoints() { const reply = await call('list_endpoints', {}); if (!Array.isArray(reply.endpoints) || reply.endpoints.length > 500) throw fault('NETWORK_PROVIDER_INVALID'); return reply.endpoints.map(endpoint); },
    async resolveEndpoint(ref) { return endpoint(await call('resolve_endpoint', { ref })); },
    async checkHealth(ref, options = {}) { const reply = await call('check_health', { ref, timeout_ms: Math.min(30000, Number(options.timeoutMs) || 5000) }); return { ok: reply.ok === true }; },
  };
}

export function syncMcpNetworkProviders({ registry, moduleHost, profileId = 'default' }) {
  const modules = moduleHost.listModules({ profileId, kind: 'network_provider' }).filter(m => m.enabled !== false && m.profile_enabled !== false && m.id !== 'mod-byo-proxy' && m.kinds?.includes('mcp_service'));
  const ids = new Set(modules.map(m => m.id));
  for (const [id, p] of registry.providers) if (p.kind === 'mcp' && !ids.has(id)) registry.providers.delete(id);
  for (const m of modules) registry.providers.set(m.id, createMcpNetworkProvider({ moduleHost, moduleId: m.id, profileId }));
  return registry.list();
}
