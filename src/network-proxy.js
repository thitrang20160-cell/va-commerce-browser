import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { isValidSafeHttpUrl } from './module-schema.js';

export const PROXY_MODES = Object.freeze(['system', 'direct', 'fixed_servers']);
export const DEFAULT_NETWORK_PROXY = Object.freeze({
  mode: 'system',
  proxy_rules: '',
  bypass_rules: '',
});

const CONTROL_CHARS = /[\x00-\x1f\x7f]/;

function withOptions(config, raw) {
  // Preserve the exact legacy return shape unless extended options are supplied.
  if (!['fail_closed', 'provider_id', 'endpoint_ref', 'credential_ref'].some(key => Object.hasOwn(raw, key))) return config;
  return { ...config, fail_closed: raw.fail_closed === true,
    provider_id: /^[a-z][a-z0-9_-]{1,49}$/.test(raw.provider_id || '') ? raw.provider_id : 'byo-proxy',
    endpoint_ref: typeof raw.endpoint_ref === 'string' && /^[a-zA-Z0-9_.:/-]{1,160}$/.test(raw.endpoint_ref) && !raw.endpoint_ref.includes('..') ? raw.endpoint_ref : null,
    credential_ref: typeof raw.credential_ref === 'string' && /^vault:\/\/proxy\/[a-z][a-z0-9_-]{1,39}$/.test(raw.credential_ref) ? raw.credential_ref : null };
}

export function parseProxyEndpoint(proxyRules) {
  if (typeof proxyRules !== 'string' || CONTROL_CHARS.test(proxyRules) || proxyRules.includes('@')) return null;
  try {
    const first = proxyRules.split(/[;,]/)[0].trim().replace(/^(?:https?|socks)=/i, '');
    const url = new URL(first.includes('://') ? first.replace(/^socks5h:/i, 'socks5:') : 'http://' + first);
    if (!['http:', 'https:', 'socks5:'].includes(url.protocol) || url.username || url.password ||
        !url.hostname || (url.pathname && url.pathname !== '/') || url.search || url.hash) return null;
    const port = Number(url.port || (url.protocol === 'https:' ? 443 : url.protocol === 'socks5:' ? 1080 : 80));
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    return { scheme: url.protocol.slice(0, -1), host: url.hostname, port };
  } catch { return null; }
}

function cleanString(value, maxLen = 1024) {
  if (typeof value !== 'string' || CONTROL_CHARS.test(value)) return '';
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen || CONTROL_CHARS.test(trimmed)) return '';
  return trimmed;
}

export function normalizeNetworkProxyConfig(raw = {}) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_NETWORK_PROXY };
  const mode = typeof raw.mode === 'string' ? raw.mode.trim().toLowerCase() : 'system';
  if (!PROXY_MODES.includes(mode)) return { ...DEFAULT_NETWORK_PROXY };
  const proxyRules = cleanString(raw.proxy_rules ?? raw.proxyRules ?? '', 512);
  const bypassRules = cleanString(raw.bypass_rules ?? raw.bypassRules ?? '', 2048);
  // Never store or emit embedded proxy credentials in user-facing config state.
  if (mode === 'fixed_servers') {
    if (!proxyRules || proxyRules.includes('@') || proxyRules.split(/[;,]/).some(rule => !parseProxyEndpoint(rule))) return { ...DEFAULT_NETWORK_PROXY };
    return withOptions({ mode: 'fixed_servers', proxy_rules: proxyRules.replace(/socks5h:\/\//gi, 'socks5://'), bypass_rules: bypassRules || '<local>' }, raw);
  }
  if (mode === 'direct') {
    return withOptions({ mode: 'direct', proxy_rules: '', bypass_rules: '' }, raw);
  }
  return withOptions({ mode: 'system', proxy_rules: '', bypass_rules: '' }, raw);
}

export function toElectronProxyConfig(raw = {}) {
  const cfg = normalizeNetworkProxyConfig(raw);
  if (cfg.mode === 'direct') return { mode: 'direct' };
  if (cfg.mode === 'fixed_servers') {
    return {
      mode: 'fixed_servers',
      proxyRules: cfg.proxy_rules,
      // A protected fixed proxy must not use an external bypass to pass its
      // own health probe through a direct connection.
      proxyBypassRules: cfg.fail_closed ? '<local>' : (cfg.bypass_rules || '<local>'),
    };
  }
  return { mode: 'system' };
}

export function networkProxyPath(dataDir) {
  return path.join(dataDir, 'network-proxy.json');
}

export function resolveNetworkProxy({ explicitMode = null, explicitRules = null, explicitBypass = null, dataDir = null } = {}) {
  const file = dataDir ? networkProxyPath(dataDir) : null;
  if (explicitMode) {
    const normalized = normalizeNetworkProxyConfig({
      mode: explicitMode,
      proxy_rules: explicitRules || '',
      bypass_rules: explicitBypass || '',
    });
    if (normalized.mode === String(explicitMode).trim().toLowerCase()) {
      return { ...normalized, source: 'cli', file };
    }
  }
  if (file && fs.existsSync(file)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      const normalized = normalizeNetworkProxyConfig(parsed);
      return { ...normalized, source: 'file', file };
    } catch {
      return { ...DEFAULT_NETWORK_PROXY, source: 'default', file };
    }
  }
  return { ...DEFAULT_NETWORK_PROXY, source: 'default', file };
}

export function saveNetworkProxy(dataDir, raw) {
  const cfg = normalizeNetworkProxyConfig(raw);
  const file = networkProxyPath(dataDir);
  fs.mkdirSync(dataDir, { recursive: true });
  const temp = path.join(dataDir, 'network-proxy.' + randomUUID() + '.tmp');
  const payload = { ...cfg, updated_at: new Date().toISOString() };
  fs.writeFileSync(temp, JSON.stringify(payload, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(temp, file);
  return { ...cfg, source: 'file', file };
}

export async function applyNetworkProxy(sessions, raw) {
  const cfg = normalizeNetworkProxyConfig(raw);
  const electronCfg = toElectronProxyConfig(cfg);
  const seen = new Set();
  for (const s of sessions || []) {
    if (!s || seen.has(s) || typeof s.setProxy !== 'function') continue;
    seen.add(s);
    await s.setProxy(electronCfg);
    if (typeof s.closeAllConnections === 'function') {
      await s.closeAllConnections().catch(() => {});
    }
  }
  return { applied: seen.size, config: cfg, electron_config: electronCfg };
}

export function describeNetworkProxy(resolved) {
  const cfg = normalizeNetworkProxyConfig(resolved);
  return {
    mode: cfg.mode,
    proxy_rules: cfg.proxy_rules,
    bypass_rules: cfg.bypass_rules,
    source: resolved?.source || 'default',
  };
}

const normalizeProbe = data => ({
  ...data, country: data.country_code || data.country, timezone: data.timezone?.id || data.timezone,
  latitude: data.latitude ?? data.lat ?? (typeof data.loc === 'string' && data.loc.split(',')[0]?.trim() ? Number(data.loc.split(',')[0]) : null),
  longitude: data.longitude ?? data.lon ?? (typeof data.loc === 'string' && data.loc.split(',')[1]?.trim() ? Number(data.loc.split(',')[1]) : null),
  asn: data.asn || data.connection?.asn || /^AS(\d+)/.exec(data.org || '')?.[0], org: data.org || data.connection?.org,
});
export const DEFAULT_EGRESS_PROBES = Object.freeze([
  { id: 'ipapi', url: 'https://ipapi.co/json/', parse: normalizeProbe },
  { id: 'ipwho', url: 'https://ipwho.is/', parse: normalizeProbe },
  { id: 'ipinfo', url: 'https://ipinfo.io/json', parse: normalizeProbe },
].map(Object.freeze));
const coordinate = (value, limit) => Number.isFinite(value) && Math.abs(value) <= limit ? value : null;
async function readProbeJson(response) {
  if (Number(response.headers?.get?.('content-length')) > 65536) throw Error();
  if (response.body?.getReader) {
    const reader = response.body.getReader(), chunks = []; let size = 0;
    try { for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength;
      if (size > 65536) throw Error(); chunks.push(Buffer.from(value)); }
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } finally { await reader.cancel().catch(() => {}); }
  }
  const body = response.text ? await response.text() : JSON.stringify(await response.json());
  if (Buffer.byteLength(body) > 65536) throw Error(); return JSON.parse(body);
}
export async function checkSessionEgress(targetSession, { probeUrl, probeUrls, timeoutMs = 6000, fetchImpl, expectedCountry } = {}) {
  const started = Date.now();
  const result = { checked_at: new Date().toISOString(), ok: false, ip: null, country: null,
    timezone: null, asn: null, latency_ms: 0, error: null, drifted: false };
  const probes = probeUrl !== undefined ? [probeUrl] : (probeUrls || DEFAULT_EGRESS_PROBES);
  if (!Array.isArray(probes) || !probes.length || probes.length > 10 || probes.some(p => !isValidSafeHttpUrl(typeof p === 'string' ? p : p?.url)))
    return { ...result, error: 'EGRESS_PROBE_URL_INVALID' };
  for (const probe of probes) {
    const url = typeof probe === 'string' ? probe : probe.url;
    const controller = new AbortController(); let timer;
    try {
      const fetcher = fetchImpl || targetSession.fetch.bind(targetSession);
      const timeout = new Promise((_, reject) => { timer = setTimeout(() => {
        controller.abort(); reject(Object.assign(new Error(), { code: 'EGRESS_TIMEOUT' }));
      }, Math.max(50, Math.min(30000, Number(timeoutMs) || 6000))); });
      const data = await Promise.race([(async () => {
        const response = await fetcher(url, { signal: controller.signal, redirect: 'error', credentials: 'omit', cache: 'no-store' });
        if (!response.ok || response.redirected) throw Error();
        const body = await readProbeJson(response);
        return typeof probe.parse === 'function' ? probe.parse(body) : normalizeProbe(body);
      })(), timeout]);
      if (!isIP(data?.ip) || data.success === false || data.error) throw Error();
      result.ok = true; result.error = null; result.ip = data.ip;
      result.country = typeof data.country === 'string' && /^[A-Z]{2}$/.test(data.country) ? data.country : null;
      if (typeof data.timezone === 'string') { try { new Intl.DateTimeFormat('en', { timeZone: data.timezone }); result.timezone = data.timezone; } catch {} }
      result.asn = /^(?:AS)?\d{1,12}$/.test(String(data.asn || '')) ? String(data.asn) : null;
      for (const key of ['region','city','org']) result[key] = cleanString(data[key], 200) || null;
      result.latitude = coordinate(data.latitude, 90); result.longitude = coordinate(data.longitude, 180);
      result.probe_source = typeof probe === 'string' ? url : probe.id || url;
      if (expectedCountry) result.country_mismatch = Boolean(result.country && result.country !== expectedCountry);
      return { ...result, latency_ms: Date.now() - started };
    } catch (error) { result.error = error.code === 'EGRESS_TIMEOUT' ? 'EGRESS_TIMEOUT' : 'EGRESS_PROBE_FAILED'; }
    finally { clearTimeout(timer); }
  }
  return { ...result, latency_ms: Date.now() - started };
}
