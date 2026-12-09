import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { RISK_TIERS } from './module-schema.js';
import { normalizeNetworkProxyConfig } from './network-proxy.js';

export const DEFAULT_PROFILE_ID = 'default';
export const DEFAULT_PARTITION = 'persist:internal-browser';
const fault = code => Object.assign(new Error(code), { code });
const idSchema = z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/);
const cleanText = z.string().min(1).max(120).refine(v => !/[\x00-\x1f\x7f]/.test(v));
const plain = z.custom(v => v && typeof v === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(v)))
  .pipe(z.record(z.string(), z.unknown()));
const origin = z.string().refine(v => {
  try { const u = new URL(v); return ['http:', 'https:'].includes(u.protocol) && u.origin === v && !u.username && !u.password; } catch { return false; }
});
const environment = z.object({
  webrtc_policy: z.enum(['disable_non_proxied_udp', 'default']).default('disable_non_proxied_udp'),
  timezone: z.string().max(80).refine(v => { if (v === 'auto') return true; try { new Intl.DateTimeFormat('en', { timeZone: v }); return true; } catch { return false; } }).default('auto'),
  locale: z.string().max(80).refine(v => { if (!v) return true; try { return Intl.getCanonicalLocales(v).length === 1; } catch { return false; } }).default(''),
  accept_language: z.string().max(160).regex(/^[a-zA-Z0-9,;=. -]*$/).default(''),
  viewport_preset: z.enum(['default', 'desktop', 'compact']).default('default'),
  geolocation_mode: z.enum(['off','auto','manual']).default('off'),
  latitude: z.number().min(-90).max(90).nullable().default(null), longitude: z.number().min(-180).max(180).nullable().default(null),
  color_scheme: z.enum(['inherit','light','dark']).default('inherit'), dpr: z.union([z.literal(1),z.literal(1.25),z.literal(1.5),z.literal(2)]).nullable().default(null),
  ua_mode: z.literal('sanitized_default').default('sanitized_default'),
}).strict();
const policySchema = z.object({
  default_mode: z.enum(['allow_auto', 'ask_commit', 'read_only']).default('ask_commit'),
  max_auto_tier: z.enum(RISK_TIERS).default('draft'),
  allowed_origins: z.array(origin).default([]), denied_origins: z.array(origin).default([]),
  allowed_clients: z.array(cleanText).default(['*']), allow_remote_relay: z.boolean().default(false),
  enabled_modules: z.array(z.string().regex(/^[a-z][a-z0-9_-]{1,49}$/)).nullable().default(null),
}).strict();
const networkSchema = z.object({
  mode: z.enum(['system', 'direct', 'fixed_servers']).default('system'),
  proxy_rules: z.string().max(512).default(''), bypass_rules: z.string().max(2048).default(''),
  fail_closed: z.boolean().default(false), provider_id: z.string().regex(/^[a-z][a-z0-9_-]{1,49}$/).default('byo-proxy'),
  endpoint_ref: z.string().regex(/^[a-zA-Z0-9_.:/-]{1,160}$/).refine(v => !v.includes('..')).nullable().default(null),
  pause_on_ip_drift: z.boolean().default(false), expected_country: z.string().regex(/^[A-Z]{2}$/).nullable().default(null),
  drift_paused: z.boolean().default(false), drift_reason: z.enum(['ip_changed','country_mismatch']).nullable().default(null),
  baseline_ip: z.union([z.ipv4(),z.ipv6()]).nullable().default(null),
  credential_ref: z.string().regex(/^vault:\/\/proxy\/[a-z][a-z0-9_-]{1,39}$/).nullable().default(null),
}).strict().transform(value => {
  const normalized = normalizeNetworkProxyConfig(value);
  if (normalized.mode !== value.mode) throw fault('PROFILE_INVALID_NETWORK');
  if (value.fail_closed && value.bypass_rules && value.bypass_rules !== '<local>') throw fault('PROFILE_INVALID_NETWORK');
  return { ...normalized, pause_on_ip_drift: value.pause_on_ip_drift, expected_country: value.expected_country,
    drift_paused: value.drift_paused, drift_reason: value.drift_reason, baseline_ip: value.baseline_ip };
});
const checkSchema = z.object({
  checked_at: z.iso.datetime(), ok: z.boolean(), ip: z.union([z.ipv4(), z.ipv6()]).nullable(),
  country: z.string().regex(/^[A-Z]{2}$/).nullable(), timezone: z.string().max(80).nullable(),
  asn: z.string().regex(/^(?:AS)?\d{1,12}$/).nullable(), latency_ms: z.number().nonnegative(),
  region: z.string().max(200).nullable().optional(), city: z.string().max(200).nullable().optional(), org: z.string().max(200).nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(), longitude: z.number().min(-180).max(180).nullable().optional(),
  probe_source: z.string().max(2048).nullable().optional(), country_mismatch: z.boolean().optional(),
  error: z.enum(['EGRESS_PROBE_FAILED', 'EGRESS_TIMEOUT', 'EGRESS_PROBE_URL_INVALID']).nullable(), drifted: z.boolean(),
}).strict();
const fields = {
  name: cleanText, kind: z.string().regex(/^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)*$/).max(100).default('general'),
  tags: z.array(cleanText).max(30).default([]), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#4f8ef7'),
  runtime_id: z.literal('local-electron').default('local-electron'), network: networkSchema,
  env: environment, policy: policySchema, meta: plain.default({}),
};
const fullSchema = z.object({ id: idSchema, ...fields, partition: z.string(),
  egress_last_check: checkSchema.nullable().default(null), created_at: z.iso.datetime(), updated_at: z.iso.datetime() }).strict()
  .refine(value => !value.network.credential_ref || value.network.credential_ref === 'vault://proxy/' + value.id,
    { path: ['network', 'credential_ref'], message: 'Credential reference must belong to this profile' });
const inputSchema = z.object({ ...fields, network: networkSchema.optional(), env: environment.optional(),
  policy: policySchema.optional(), name: cleanText.optional(), id: idSchema.optional() }).strict();

export class ProfileStore {
  constructor(dataDir, { legacyProxyConfig } = {}) {
    this.file = path.join(dataDir, 'profiles.json');
    this.rows = new Map();
    if (fs.existsSync(this.file)) {
      try {
        const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (saved.version !== 1 || !Array.isArray(saved.profiles)) throw Error();
        for (const raw of saved.profiles) {
          const value = fullSchema.parse(raw);
          if (this.rows.has(value.id) || value.partition !== this.partition(value.id)) throw Error();
          this.rows.set(value.id, value);
        }
        if (!this.rows.has(DEFAULT_PROFILE_ID)) throw Error();
      } catch { throw fault('PROFILE_STORE_INVALID'); }
    } else {
      let legacy = legacyProxyConfig;
      const legacyFile = path.join(dataDir, 'network-proxy.json');
      if (!legacy && fs.existsSync(legacyFile)) {
        try { legacy = JSON.parse(fs.readFileSync(legacyFile, 'utf8')); } catch { throw fault('PROFILE_LEGACY_NETWORK_INVALID'); }
      }
      const network = normalizeNetworkProxyConfig(legacy || {});
      if (legacy?.mode === 'fixed_servers' && network.mode !== 'fixed_servers') throw fault('PROFILE_INVALID_NETWORK');
      this.rows.set(DEFAULT_PROFILE_ID, this.build({ id: DEFAULT_PROFILE_ID, name: 'Default', network,
        policy: { default_mode: 'allow_auto', max_auto_tier: 'commit', allow_remote_relay: true } }));
      this.save();
    }
  }
  partition(id) { return id === DEFAULT_PROFILE_ID ? DEFAULT_PARTITION : 'persist:profile_' + id; }
  build(input) {
    const parsed = inputSchema.parse(input);
    const id = parsed.id || 'profile-' + randomUUID().slice(0, 8);
    const now = new Date().toISOString();
    return fullSchema.parse({ ...parsed, id, name: parsed.name || id, partition: this.partition(id),
      network: networkSchema.parse(parsed.network || {}), env: environment.parse(parsed.env || {}),
      policy: policySchema.parse(parsed.policy || {}), created_at: now, updated_at: now });
  }
  save(rows = this.rows) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temporary = this.file + '.' + randomUUID() + '.tmp';
    try {
      const fd = fs.openSync(temporary, 'wx', 0o600);
      try { fs.writeFileSync(fd, JSON.stringify({ version: 1, profiles: [...rows.values()] }, null, 2)); fs.fsyncSync(fd); }
      finally { fs.closeSync(fd); }
      fs.renameSync(temporary, this.file);
    } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
    this.rows = rows;
  }
  list() { return [...this.rows.values()].map(row => structuredClone(row)); }
  get(id) { return this.rows.has(id) ? structuredClone(this.rows.get(id)) : null; }
  require(id) { const value = this.get(id); if (!value) throw fault('PROFILE_NOT_FOUND'); return value; }
  create(input) {
    const value = this.build(input);
    if (this.rows.has(value.id)) throw fault('PROFILE_ALREADY_EXISTS');
    const rows = new Map(this.rows); rows.set(value.id, value); this.save(rows); return this.get(value.id);
  }
  update(id, patch) {
    const current = this.require(id);
    const parsed = inputSchema.partial().parse(patch);
    if (parsed.id && parsed.id !== id) throw fault('PROFILE_ID_IMMUTABLE');
    const value = fullSchema.parse({ ...current, ...parsed, id, partition: this.partition(id),
      network: networkSchema.parse({ ...current.network, ...patch.network }),
      env: environment.parse({ ...current.env, ...patch.env }), policy: policySchema.parse({ ...current.policy, ...patch.policy }),
      updated_at: new Date().toISOString() });
    const rows = new Map(this.rows); rows.set(id, value); this.save(rows); return this.get(id);
  }
  remove(id) {
    if (id === DEFAULT_PROFILE_ID) throw fault('PROFILE_DEFAULT_PROTECTED');
    this.require(id); const rows = new Map(this.rows); rows.delete(id); this.save(rows); return true;
  }
  recordEgress(id, result) {
    const current = this.require(id);
    const baseline = current.network.baseline_ip || (result.ok ? result.ip : null);
    const value = checkSchema.parse({ ...result, drifted: Boolean(result.ok && baseline && result.ip && result.ip !== baseline),
      country_mismatch: Boolean(result.ok && current.network.expected_country && result.country && result.country !== current.network.expected_country) });
    const network = { ...current.network, baseline_ip: baseline };
    if (network.pause_on_ip_drift && (value.drifted || value.country_mismatch)) {
      network.drift_paused = true; network.drift_reason = value.country_mismatch ? 'country_mismatch' : 'ip_changed';
    }
    const rows = new Map(this.rows); rows.set(id, { ...current, network, egress_last_check: value }); this.save(rows); return value;
  }
  acknowledgeDrift(id) {
    const current = this.require(id);
    const value = { ...current, network: { ...current.network, drift_paused: false, drift_reason: null,
      baseline_ip: current.egress_last_check?.ip || current.network.baseline_ip },
      egress_last_check: current.egress_last_check ? { ...current.egress_last_check, drifted: false } : null };
    const rows = new Map(this.rows); rows.set(id, value); this.save(rows); return this.describe(id);
  }
  describe(id) {
    const { meta, ...summary } = this.require(id);
    return summary;
  }
}
