import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { parseModuleManifest, parsePackManifest } from './module-schema.js';

const fault = code => Object.assign(new Error(code), { code });
const clone = v => JSON.parse(JSON.stringify(v));
const safeName = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
const safeConnectionCodes = new Set(['MODULE_TIMEOUT', 'MODULE_CHANGED', 'MODULE_PERMISSION_DENIED', 'MODULE_TOOLS_INVALID', 'MODULE_TOKEN_REQUIRED', 'MODULE_TRANSPORT_UNSUPPORTED', 'MODULE_SECRET_REFLECTION']);
const profilePattern = /^[a-z][a-z0-9_-]{1,39}$/;
const jsonArgs = z.record(z.string(), z.unknown()).refine(v => {
  try { const s = JSON.stringify(v); return s.length <= 262144 && !/"(?:__proto__|constructor|prototype)"\s*:/.test(s); } catch { return false; }
});
const timeout = async (operation, milliseconds, cancel) => {
  let timer;
  try { return await Promise.race([operation, new Promise((_, reject) => { timer = setTimeout(() => { cancel?.(); reject(fault('MODULE_TIMEOUT')); }, milliseconds); })]); }
  finally { clearTimeout(timer); }
};

export class ModuleHost {
  constructor(dataDir, { secretVault = null, getProfile = null, contextBus = null, onChange = null } = {}) {
    this.file = path.join(dataDir, 'modules.json'); this.secretVault = secretVault;
    this.getProfile = getProfile; this.onChange = onChange; this.rows = new Map(); this.packs = new Map(); this.profileModules = new Map(); this.savedStates = {};
    this.contextBus = contextBus;
    if (fs.existsSync(this.file)) {
      try {
        const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (saved.version !== 1 || !Array.isArray(saved.external) || saved.external.length > 100) throw Error();
        this.savedStates = saved.states || {};
        for (const [id, ids] of Object.entries(saved.profiles || {})) {
          if (!profilePattern.test(id) || !Array.isArray(ids) || ids.some(v => typeof v !== 'string')) throw Error();
          this.profileModules.set(id, new Set(ids));
        }
        for (const manifest of saved.external) this.registerManifest(manifest, { source: 'external', uiDocuments: saved.ui_documents?.[manifest.id] || {} });
      } catch { throw fault('MODULE_STORE_INVALID'); }
    }
  }
  changed(reason) { this.onChange?.(reason); }
  save() {
    const states = Object.fromEntries([...this.rows].map(([id, row]) => [id, { enabled: row.enabled, exposure: row.exposure, promoted: row.promoted }]));
    const saved = { version: 1, external: [...this.rows.values()].filter(r => r.source === 'external').map(r => r.manifest), states,
      ui_documents: Object.fromEntries([...this.rows].filter(([, r]) => r.source === 'external' && Object.keys(r.uiDocuments).length).map(([id, r]) => [id, r.uiDocuments])),
      profiles: Object.fromEntries([...this.profileModules].map(([id, ids]) => [id, [...ids]])) };
    fs.mkdirSync(path.dirname(this.file), { recursive: true }); const temporary = this.file + '.' + randomUUID() + '.tmp';
    try {
      const fd = fs.openSync(temporary, 'wx', 0o600);
      try { fs.writeFileSync(fd, JSON.stringify(saved, null, 2)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(temporary, this.file);
    } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
    this.savedStates = states;
  }
  registerManifest(raw, { source = 'builtin', baseDir = null, runtime = null, uiDocuments = {} } = {}) {
    const manifest = parseModuleManifest(raw);
    if (this.rows.has(manifest.id)) throw fault('MODULE_ALREADY_REGISTERED');
    if (this.rows.size >= 150) throw fault('MODULE_LIMIT');
    if (source === 'external' && [...this.rows.values()].filter(r => r.source === 'external').length >= 100) throw fault('MODULE_LIMIT');
    if (source === 'external' && (manifest.trust_tier !== 'external_mcp' || manifest.permissions.node_host ||
        !manifest.mcp_service || manifest.mcp_service.transport !== 'streamable_http' || manifest.kinds.some(k => !['mcp_service', 'ui_slot'].includes(k)))) throw fault('MODULE_PERMISSION_DENIED');
    if (manifest.mcp_service?.url && (new URL(manifest.mcp_service.url).search || new URL(manifest.mcp_service.url).hash)) throw fault('MODULE_ENDPOINT_INVALID');
    const entries = new Set((manifest.ui_slots || []).map(s => s.entry));
    if (!uiDocuments || Array.isArray(uiDocuments) || typeof uiDocuments !== 'object' || Object.keys(uiDocuments).length > 16 ||
        JSON.stringify(uiDocuments).length > 524288 || Object.entries(uiDocuments).some(([entry, html]) => !entries.has(entry) || typeof html !== 'string' || html.length > 262144)) throw fault('MODULE_UI_INVALID');
    const saved = Object.hasOwn(this.savedStates, manifest.id) ? this.savedStates[manifest.id] : {};
    const row = { manifest, source, baseDir, runtime, uiDocuments: clone(uiDocuments), enabled: saved.enabled !== false, exposure: saved.exposure === 'promoted' ? 'promoted' : manifest.permissions.external_tool_exposure,
      promoted: Array.isArray(saved.promoted) ? saved.promoted.filter(v => safeName.test(v)) : null, health: 'untested', latency_ms: null, tools: [], generation: 0, hasToken: false };
    this.rows.set(manifest.id, row); this.changed('registered'); return this.getModule(manifest.id);
  }
  registerPack(raw, { source = 'builtin', baseDir = null } = {}) {
    const manifest = parsePackManifest(raw);
    if (this.packs.has(manifest.id)) throw fault('MODULE_ALREADY_REGISTERED');
    for (const item of manifest.modules) if (!this.rows.has(typeof item === 'string' ? item : item.id)) throw fault('MODULE_NOT_FOUND');
    this.packs.set(manifest.id, { ...manifest, source, baseDir }); this.changed('pack_registered'); return this.listPacks().find(p => p.id === manifest.id);
  }
  installExternalManifest(raw, { uiDocuments = {} } = {}) {
    const result = this.registerManifest(raw, { source: 'external', uiDocuments });
    try { this.save(); } catch (e) { this.rows.delete(result.id); this.changed('rollback'); throw e; }
    return result;
  }
  require(id) { const row = this.rows.get(id); if (!row) throw fault('MODULE_NOT_FOUND'); return row; }
  async removeExternalModule(id) {
    const row = this.require(id); if (row.source !== 'external') throw fault('MODULE_BUILTIN_PROTECTED');
    if (this.secretVault) await this.secretVault.delete(this.tokenKey(row));
    this.rows.delete(id); for (const ids of this.profileModules.values()) ids.delete(id);
    this.save(); this.changed('removed'); return { removed: true };
  }
  unregister(id) { return this.removeExternalModule(id); }
  enable(id) { const row = this.require(id); row.enabled = true; row.generation++; this.save(); this.changed('enabled'); return this.getModule(id); }
  disable(id) { const row = this.require(id); row.enabled = false; row.generation++; this.save(); this.changed('disabled'); return this.getModule(id); }
  setToolExposure(id, mode, promotedTools = null) {
    if (!['gateway', 'promoted'].includes(mode) || (promotedTools !== null && (!Array.isArray(promotedTools) || promotedTools.some(v => !safeName.test(v))))) throw fault('MODULE_EXPOSURE_INVALID');
    const row = this.require(id); row.exposure = mode; row.promoted = promotedTools ? [...new Set(promotedTools)] : null;
    row.generation++; this.save(); this.changed('exposure'); return this.getModule(id);
  }
  setProfileModules(profileId, ids) {
    if (!profilePattern.test(profileId) || !Array.isArray(ids)) throw fault('MODULE_PERMISSION_DENIED');
    this.getProfile?.(profileId); for (const id of ids) this.require(id);
    this.profileModules.set(profileId, new Set(ids)); this.save(); this.changed('profile_modules'); return { profile_id: profileId, enabled_modules: [...new Set(ids)] };
  }
  clearProfile(profileId) { this.profileModules.delete(profileId); this.save(); this.changed('profile_removed'); }
  allowed(row, profileId) {
    if (!profileId || !profilePattern.test(profileId)) return false;
    const profile = this.getProfile?.(profileId);
    const policyIds = profile?.policy?.enabled_modules;
    return row.enabled && (!Array.isArray(policyIds) || policyIds.includes(row.manifest.id)) &&
      (!this.profileModules.has(profileId) || this.profileModules.get(profileId).has(row.manifest.id));
  }
  getModule(id) {
    const r = this.require(id);
    return { ...clone(r.manifest), source: r.source, enabled: r.enabled, external_tool_exposure: r.exposure, promoted_tools: r.promoted ? [...r.promoted] : null,
      health: r.health, latency_ms: r.latency_ms, has_token: r.hasToken,
      tools: r.tools.map(t => ({ name: t.name, description: t.description, inputSchema: clone(t.inputSchema) })) };
  }
  listModules({ profileId, kind, includeDisabled = false } = {}) {
    if (profileId) this.getProfile?.(profileId);
    return [...this.rows.values()].filter(r => (includeDisabled || (profileId ? this.allowed(r, profileId) : r.enabled)) && (!kind || r.manifest.kinds.includes(kind)))
      .map(r => ({ ...this.getModule(r.manifest.id), ...(profileId ? { profile_enabled: this.allowed(r, profileId) } : {}) }));
  }
  listPacks() { return [...this.packs.values()].map(({ baseDir, ...p }) => clone(p)); }
  tokenKey(row) { return `module/${row.manifest.id}/${row.manifest.mcp_service?.auth?.secret_key || 'token'}`; }
  async setToken(id, token) {
    const row = this.require(id);
    if (!this.secretVault || !row.manifest.mcp_service || row.manifest.mcp_service.auth?.type === 'none' || typeof token !== 'string' || !token.trim() || token.length > 8192 || /[\r\n\x00]/.test(token)) throw fault('MODULE_TOKEN_INVALID');
    await this.secretVault.set(this.tokenKey(row), token); row.hasToken = true; row.generation++; row.tools = []; row.health = 'untested'; this.changed('token'); return { has_token: true };
  }
  async clearToken(id) { const row = this.require(id); if (!this.secretVault) throw fault('SECURE_STORAGE_UNAVAILABLE'); await this.secretVault.delete(this.tokenKey(row)); row.hasToken = false; row.generation++; row.tools = []; row.health = 'untested'; this.changed('token'); return { has_token: false }; }
  async refreshTokenPresence() {
    if (!this.secretVault) return;
    for (const row of this.rows.values()) if (row.manifest.mcp_service) {
      try { row.hasToken = await this.secretVault.has(this.tokenKey(row)); } catch { row.hasToken = false; }
    }
    this.changed('token_presence');
  }
  async withClient(row, clientFactory, timeoutMs, operation) {
    const config = row.manifest.mcp_service;
    if (!config || config.transport !== 'streamable_http') throw fault('MODULE_TRANSPORT_UNSUPPORTED');
    const token = this.secretVault && config.auth?.type !== 'none' ? await this.secretVault.get(this.tokenKey(row)) : null;
    row.hasToken = Boolean(token);
    if (config.auth?.type === 'bearer' && !token) throw fault('MODULE_TOKEN_REQUIRED');
    const headers = token ? { Authorization: 'Bearer ' + token } : {};
    let connection, expired = false;
    try {
      return await timeout((async () => {
        if (clientFactory) connection = await clientFactory({ moduleId: row.manifest.id, url: config.url, headers, timeoutMs });
        else {
          const client = new Client({ name: 'vamoon-module-host', version: '1.0.0' });
          const transport = new StreamableHTTPClientTransport(new URL(config.url), { requestInit: { headers, redirect: 'error' } });
          connection = client; await client.connect(transport);
        }
        if (expired) { await connection?.close?.(); throw fault('MODULE_TIMEOUT'); }
        const result = await operation(connection);
        if (token && JSON.stringify(result)?.includes(JSON.stringify(token).slice(1, -1))) throw fault('MODULE_SECRET_REFLECTION');
        return result;
      })(), timeoutMs, () => { expired = true; try { Promise.resolve(connection?.close?.()).catch(() => {}); } catch {} });
    } catch (error) { throw fault(safeConnectionCodes.has(error.code) ? error.code : 'MODULE_CONNECTION_FAILED'); }
    finally { try { await connection?.close?.(); } catch {} }
  }
  cacheTools(row, tools) {
    if (!Array.isArray(tools) || tools.length > 100) throw fault('MODULE_TOOLS_INVALID');
    const names = new Set();
    row.tools = tools.map(t => {
      if (!safeName.test(t.name) || names.has(t.name)) throw fault('MODULE_TOOLS_INVALID'); names.add(t.name);
      if (typeof t.description !== 'undefined' && typeof t.description !== 'string') throw fault('MODULE_TOOLS_INVALID');
      const schema = t.inputSchema || { type: 'object' };
      if (JSON.stringify(schema).length > 32768 || schema.type !== 'object') throw fault('MODULE_TOOLS_INVALID');
      let validator;
      try { validator = z.fromJSONSchema(schema); validator.parse; } catch { throw fault('MODULE_TOOLS_INVALID'); }
      return { name: t.name, description: (t.description || '').slice(0, 1000), inputSchema: clone(schema), validator };
    });
  }
  async probeModule(id, { clientFactory, timeoutMs = 5000 } = {}) {
    const row = this.require(id), generation = row.generation, start = Date.now();
    try {
      const result = row.runtime?.listTools ? await timeout(Promise.resolve(row.runtime.listTools()), timeoutMs) :
        await this.withClient(row, clientFactory, Math.max(1, Math.min(30000, timeoutMs)), c => c.listTools());
      if (this.rows.get(id) !== row || row.generation !== generation) throw fault('MODULE_CHANGED');
      this.cacheTools(row, result.tools || result); row.health = 'healthy'; row.latency_ms = Date.now() - start;
    } catch (error) {
      if (this.rows.get(id) === row && row.generation === generation) { row.tools = []; row.health = 'unhealthy'; row.latency_ms = Date.now() - start; }
      this.changed('probe'); return { ...this.getModule(id), error: safeConnectionCodes.has(error.code) ? error.code : 'MODULE_PROBE_FAILED' };
    }
    this.changed('probe'); return this.getModule(id);
  }
  async callModuleTool({ moduleId, toolName, args = {}, profileId, client, remote, clientFactory, expectedRow }) {
    const row = this.require(moduleId);
    if (expectedRow && expectedRow !== row) throw fault('MODULE_CHANGED');
    if (!this.allowed(row, profileId)) throw fault('MODULE_PERMISSION_DENIED');
    if (!safeName.test(toolName)) throw fault('MODULE_TOOL_INVALID');
    const tool = row.tools.find(t => t.name === toolName); if (!tool) throw fault('MODULE_TOOL_NOT_FOUND');
    let input; try { input = tool.validator.parse(jsonArgs.parse(args)); } catch { throw fault('MODULE_ARGUMENTS_INVALID'); }
    const records = this.contextBus ? {
      query: options => this.contextBus.query({ ...options, profileId, callerPermissions: row.manifest.permissions }),
      publish: envelope => {
        if (envelope?.profile_id !== profileId) throw fault('MODULE_PERMISSION_DENIED');
        return this.contextBus.publish(envelope, { callerModuleId: moduleId, callerPermissions: row.manifest.permissions });
      },
    } : null;
    if (row.runtime?.callTool) return row.runtime.callTool({ name: toolName, arguments: input, profileId, client, remote, records });
    const generation = row.generation;
    let dispatched = false, completed = false;
    try {
      const result = await this.withClient(row, clientFactory, 30000, c => {
        if (this.rows.get(moduleId) !== row || row.generation !== generation || !this.allowed(row, profileId)) throw fault('MODULE_PERMISSION_DENIED');
        dispatched = true; return c.callTool({ name: toolName, arguments: input });
      });
      completed = true;
      if (result?.isError) throw fault('MODULE_TOOL_FAILED');
      if (records && Array.isArray(result?.structuredContent?.records)) {
        for (const envelope of result.structuredContent.records.slice(0, 50)) records.publish(envelope);
      }
      return result;
    } catch (error) {
      if (dispatched && !completed) throw Object.assign(new Error('Module result is uncertain; inspect the receipt before retrying.'), { code: 'MODULE_OUTCOME_UNCERTAIN', outcomeUncertain: true });
      throw error;
    }
  }
  promotedEntries() {
    const result = new Map();
    for (const row of this.rows.values()) if (row.enabled && row.exposure === 'promoted') for (const tool of row.tools) {
      if (row.promoted && !row.promoted.includes(tool.name)) continue;
      const identity = row.manifest.id + '/' + tool.name;
      const stem = `mod_${row.manifest.id.replace(/-/g, '_')}_${tool.name.replace(/-/g, '_')}`;
      const name = stem.slice(0, 53) + '_' + createHash('sha256').update(identity).digest('hex').slice(0, 10);
      if (result.has(name)) throw fault('MODULE_TOOL_COLLISION');
      result.set(name, { moduleId: row.manifest.id, toolName: tool.name, riskTier: row.manifest.permissions.max_risk_tier, tool });
    }
    return result;
  }
  resolveTool(name) { return this.promotedEntries().get(name) || null; }
  promotedToolDefinitions() {
    return [...this.promotedEntries()].map(([name, row]) => [name, row.tool.description || row.toolName,
      { request_id: z.string().min(8).max(160), profile_id: z.string().regex(profilePattern).optional(), args: row.tool.validator.optional() }, true]);
  }
  async importLegacySlots(configs) {
    for (const item of Object.values(configs || {})) if (item?.custom === true && !this.rows.has(item.id)) {
      const manifest = { schema_version: 'vamoon.module.v1', id: item.id, name: item.name || item.id, version: '1.0.0', trust_tier: 'external_mcp', kinds: ['mcp_service'],
        permissions: { max_risk_tier: 'commit' }, mcp_service: { transport: 'streamable_http', url: item.url, auth: { type: 'bearer_optional' } } };
      try { this.installExternalManifest(manifest); if (item.token) await this.setToken(item.id, item.token); if (!item.enabled) this.disable(item.id); }
      catch { /* Legacy source remains intact and available through its original API. */ }
    }
  }
}
