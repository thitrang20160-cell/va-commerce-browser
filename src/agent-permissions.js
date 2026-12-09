import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

function siteOrigin(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) return url.origin;
  } catch {}
  return null;
}

export const AGENT_SECRET_MODES = Object.freeze(['ask', 'allow_trusted', 'deny']);
export const AGENT_SECRET_SCOPES = Object.freeze(['clipboard_read', 'protected_field_read']);
export const LOCAL_CLIPBOARD_ORIGIN = 'clipboard://local';
export const DEFAULT_TEMP_GRANT_MS = 10 * 60 * 1000;
export const MAX_AUDIT_ENTRIES = 50;

function fault(code, message, details) {
  const err = new Error(message);
  err.code = code;
  if (details !== undefined) err.details = details;
  return err;
}

export function normalizeSecretOrigin(raw) {
  if (raw === LOCAL_CLIPBOARD_ORIGIN) return LOCAL_CLIPBOARD_ORIGIN;
  return siteOrigin(raw);
}

export function maskSecret(raw) {
  const clean = String(raw ?? '').replace(/[\r\n\t\x00-\x1f\x7f]/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= 6) return '*'.repeat(clean.length);
  if (clean.length <= 12) return `${clean.slice(0, 2)}****${clean.slice(-2)}`;
  return `${clean.slice(0, 4)}****${clean.slice(-4)}`;
}

function sanitizeText(raw, max = 160) {
  return String(raw ?? '')
    .replace(/[\r\n\t\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

const profileScope = (profileId, origin) => {
  if (!/^[a-z][a-z0-9_-]{1,39}$/.test(profileId)) throw fault('PROFILE_NOT_FOUND', 'Invalid profile scope.');
  return profileId + '::' + origin;
};

function atomicWriteJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

export class AgentSecretPermissions {
  constructor(directory, { clock = () => Date.now(), tempGrantMs = DEFAULT_TEMP_GRANT_MS } = {}) {
    this.file = path.join(directory, 'agent-permissions.json');
    this.auditFile = path.join(directory, 'agent-secret-audit.json');
    this.clock = clock;
    this.tempGrantMs = tempGrantMs;
    this.mode = 'ask';
    this.blockRemote = true;
    this.sites = new Map(); // origin -> Set<scope>
    this.tempGrants = new Map(); // `${origin}::${scope}` -> { origin, scope, expiresAt }
    this.audit = [];
    this.promptOpen = false;
    this._load();
  }

  _load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (AGENT_SECRET_MODES.includes(raw?.mode)) this.mode = raw.mode;
      if (typeof raw?.blockRemote === 'boolean') this.blockRemote = raw.blockRemote;
      if (raw?.sites && typeof raw.sites === 'object' && !Array.isArray(raw.sites)) {
        for (const [origin, scopes] of Object.entries(raw.sites)) {
          const separator = raw.version === 2 ? origin.indexOf('::') : -1;
          const profileId = separator >= 0 ? origin.slice(0, separator) : 'default';
          const sourceOrigin = separator >= 0 ? origin.slice(separator + 2) : origin;
          const normalized = siteOrigin(sourceOrigin);
          if (!/^[a-z][a-z0-9_-]{1,39}$/.test(profileId) || !normalized || normalized !== sourceOrigin || !Array.isArray(scopes)) continue;
          const valid = scopes.filter(s => AGENT_SECRET_SCOPES.includes(s));
          if (valid.length) this.sites.set(profileScope(profileId, normalized), new Set(valid));
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('Could not load agent secret permissions.');
    }
    try {
      const rawAudit = JSON.parse(fs.readFileSync(this.auditFile, 'utf8'));
      if (Array.isArray(rawAudit)) {
        this.audit = rawAudit
          .filter(row => row && typeof row === 'object' && typeof row.at === 'string')
          .slice(-MAX_AUDIT_ENTRIES)
          .map(row => ({
            id: sanitizeText(row.id || '', 64),
            at: sanitizeText(row.at, 40),
            client: sanitizeText(row.client, 60),
            profile_id: /^[a-z][a-z0-9_-]{1,39}$/.test(row.profile_id || '') ? row.profile_id : 'default',
            remote: Boolean(row.remote),
            origin: sanitizeText(row.origin, 160),
            scope: AGENT_SECRET_SCOPES.includes(row.scope) ? row.scope : 'clipboard_read',
            action: sanitizeText(row.action, 48),
            decision: sanitizeText(row.decision, 32),
            reason: sanitizeText(row.reason || '', 120),
            length: Number.isInteger(row.length) && row.length >= 0 ? row.length : null,
            // Never allow long strings into preview even if file was edited manually.
            preview: sanitizeText(row.preview || '', 16),
          }));
      }
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('Could not load agent secret audit log.');
    }
  }

  _save() {
    const payload = {
      version: 2,
      mode: this.mode,
      blockRemote: this.blockRemote,
      sites: Object.fromEntries(
        [...this.sites.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([origin, scopes]) => [origin, [...scopes].sort()])
      ),
    };
    atomicWriteJson(this.file, payload);
  }

  _saveAudit() {
    try {
      atomicWriteJson(this.auditFile, this.audit.slice(-MAX_AUDIT_ENTRIES));
    } catch (error) {
      console.warn('Could not persist agent secret audit log.');
    }
  }

  pruneExpired() {
    const now = this.clock();
    let changed = false;
    for (const [key, entry] of this.tempGrants.entries()) {
      if (entry.expiresAt <= now) {
        this.tempGrants.delete(key);
        changed = true;
      }
    }
    return changed;
  }

  setMode(mode) {
    if (!AGENT_SECRET_MODES.includes(mode)) {
      throw fault('INVALID_SECRET_POLICY', 'Invalid secret permission mode.');
    }
    this.mode = mode;
    this._save();
  }

  setBlockRemote(blocked) {
    if (typeof blocked !== 'boolean') {
      throw fault('INVALID_SECRET_POLICY', 'blockRemote must be a boolean.');
    }
    this.blockRemote = blocked;
    this._save();
  }

  setSiteScope(origin, scope, allowed, profileId = 'default') {
    const normalized = siteOrigin(origin);
    if (!normalized) throw fault('INVALID_ORIGIN', 'Secret site permissions require HTTPS or loopback HTTP origin.');
    if (!AGENT_SECRET_SCOPES.includes(scope) || typeof allowed !== 'boolean') {
      throw fault('INVALID_SECRET_POLICY', 'Invalid secret permission scope.');
    }
    const siteKey = profileScope(profileId, normalized);
    const grants = new Set(this.sites.get(siteKey));
    if (allowed) grants.add(scope);
    else {
      grants.delete(scope);
      this.tempGrants.delete(`${siteKey}::${scope}`);
    }
    if (grants.size) this.sites.set(siteKey, grants);
    else this.sites.delete(siteKey);
    this._save();
  }

  grantTemporary(origin, scopes = AGENT_SECRET_SCOPES, durationMs = this.tempGrantMs, profileId = 'default') {
    const normalized = normalizeSecretOrigin(origin);
    if (!normalized) throw fault('INVALID_ORIGIN', 'Invalid origin for temporary grant.');
    const list = (Array.isArray(scopes) ? scopes : [scopes]).filter(s => AGENT_SECRET_SCOPES.includes(s));
    if (!list.length) throw fault('INVALID_SECRET_POLICY', 'No valid scopes supplied.');
    const ms = Math.max(30_000, Math.min(60 * 60 * 1000, Number(durationMs) || this.tempGrantMs));
    const expiresAt = this.clock() + ms;
    for (const scope of list) {
      this.tempGrants.set(`${profileScope(profileId, normalized)}::${scope}`, { profile_id: profileId, origin: normalized, scope, expiresAt });
    }
    return { origin: normalized, scopes: list, expires_at: new Date(expiresAt).toISOString(), expiresAt };
  }

  revokeOrigin(origin, profileId = 'default') {
    const normalized = normalizeSecretOrigin(origin);
    if (!normalized) return false;
    let changed = this.sites.delete(profileScope(profileId, normalized));
    for (const [key, entry] of this.tempGrants.entries()) {
      if (entry.origin === normalized && entry.profile_id === profileId) {
        this.tempGrants.delete(key);
        changed = true;
      }
    }
    if (changed) this._save();
    return changed;
  }

  revokeProfile(profileId) {
    const prefix = profileScope(profileId, '');
    for (const key of this.sites.keys()) if (key.startsWith(prefix)) this.sites.delete(key);
    for (const key of this.tempGrants.keys()) if (key.startsWith(prefix)) this.tempGrants.delete(key);
    this._save();
  }

  revokeAll() {
    this.sites.clear();
    this.tempGrants.clear();
    this._save();
  }

  clearAudit() {
    this.audit = [];
    this._saveAudit();
  }

  hasSiteGrant(origin, scope, profileId = 'default') {
    const normalized = siteOrigin(origin);
    return Boolean(normalized && this.sites.get(profileScope(profileId, normalized))?.has(scope));
  }

  getTempGrant(origin, scope, profileId = 'default') {
    this.pruneExpired();
    const normalized = normalizeSecretOrigin(origin);
    if (!normalized) return null;
    return this.tempGrants.get(`${profileScope(profileId, normalized)}::${scope}`) || null;
  }

  describeOrigin(rawUrlOrOrigin, profileId = 'default') {
    this.pruneExpired();
    const normalized = siteOrigin(rawUrlOrOrigin);
    if (!normalized) return null;
    const persistent = Object.fromEntries(AGENT_SECRET_SCOPES.map(scope => [scope, this.hasSiteGrant(normalized, scope, profileId)]));
    const temp = {};
    let maxTempExpiry = null;
    for (const scope of AGENT_SECRET_SCOPES) {
      const entry = this.getTempGrant(normalized, scope, profileId);
      temp[scope] = entry ? new Date(entry.expiresAt).toISOString() : null;
      if (entry && (!maxTempExpiry || entry.expiresAt > maxTempExpiry)) maxTempExpiry = entry.expiresAt;
    }
    return {
      origin: normalized,
      clipboard_read: persistent.clipboard_read,
      protected_field_read: persistent.protected_field_read,
      effective_clipboard_read: this.mode !== 'deny' && (persistent.clipboard_read || Boolean(temp.clipboard_read)),
      effective_protected_field_read: this.mode !== 'deny' && (persistent.protected_field_read || Boolean(temp.protected_field_read)),
      temp_expires_at: maxTempExpiry ? new Date(maxTempExpiry).toISOString() : null,
      temp,
    };
  }

  describe(profileId = null) {
    this.pruneExpired();
    const siteList = [...this.sites.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, scopes]) => ({ profile_id: key.slice(0, key.indexOf('::')), origin: key.slice(key.indexOf('::') + 2), scopes: [...scopes].sort(), permanent: true }));
    const tempByOrigin = new Map();
    for (const entry of this.tempGrants.values()) {
      const key = profileScope(entry.profile_id, entry.origin);
      const prev = tempByOrigin.get(key) || { profile_id: entry.profile_id, origin: entry.origin, scopes: [], expiresAt: 0 };
      prev.scopes.push(entry.scope);
      if (entry.expiresAt > prev.expiresAt) prev.expiresAt = entry.expiresAt;
      tempByOrigin.set(key, prev);
    }
    const tempList = [...tempByOrigin.values()]
      .sort((a, b) => a.origin.localeCompare(b.origin))
      .map(item => ({
        profile_id: item.profile_id, origin: item.origin,
        scopes: [...new Set(item.scopes)].sort(),
        expires_at: new Date(item.expiresAt).toISOString(),
        remaining_seconds: Math.max(0, Math.ceil((item.expiresAt - this.clock()) / 1000)),
      }));
    return {
      mode: this.mode,
      block_remote: this.blockRemote,
      sites: siteList.filter(row => !profileId || row.profile_id === profileId),
      temp_grants: tempList.filter(row => !profileId || row.profile_id === profileId),
      prompt_open: this.promptOpen,
      audit: this.audit.filter(row => !profileId || (row.profile_id || 'default') === profileId).slice(-20).reverse(),
    };
  }

  recordAudit({ client, remote = false, profileId = 'default', origin, scope, action, decision, reason = '', secretValue = null }) {
    const hasSecret = typeof secretValue === 'string' && secretValue.length > 0;
    const entry = {
      id: randomUUID().slice(0, 12),
      at: new Date(this.clock()).toISOString(),
      client: sanitizeText(client || 'unknown', 60),
      remote: Boolean(remote),
      profile_id: profileId,
      origin: sanitizeText(origin || LOCAL_CLIPBOARD_ORIGIN, 160),
      scope: AGENT_SECRET_SCOPES.includes(scope) ? scope : 'clipboard_read',
      action: sanitizeText(action || 'read', 48),
      decision: sanitizeText(decision || 'unknown', 32),
      reason: sanitizeText(reason || '', 120),
      length: hasSecret ? secretValue.length : null,
      preview: hasSecret ? maskSecret(secretValue) : '',
    };
    this.audit.push(entry);
    if (this.audit.length > MAX_AUDIT_ENTRIES) {
      this.audit = this.audit.slice(-MAX_AUDIT_ENTRIES);
    }
    this._saveAudit();
    return entry;
  }

  async authorize({
    client = 'unknown',
    profileId = 'default',
    remote = false,
    origin,
    scope,
    action,
    reason = '',
    promptFn = null,
    verifyStillValid = () => true,
  }) {
    if (!AGENT_SECRET_SCOPES.includes(scope)) {
      throw fault('INVALID_SECRET_POLICY', 'Invalid secret permission scope.');
    }
    const normalized = normalizeSecretOrigin(origin);
    if (!normalized) {
      throw fault('INVALID_ORIGIN', 'Secret access is restricted to HTTPS or loopback HTTP pages (or explicit local clipboard).');
    }
    profileScope(profileId, normalized);
    const cleanClient = sanitizeText(client, 60) || 'unknown';
    const cleanReason = sanitizeText(reason, 120);

    if (remote && this.blockRemote) {
      this.recordAudit({ profileId, client: cleanClient, remote: true, origin: normalized, scope, action, decision: 'denied_remote', reason: cleanReason });
      throw fault(
        'REMOTE_SECRET_BLOCKED',
        '远程云中继读取密钥已被默认安全策略阻止。如需开启，请在 VaMoon 浏览器「设置 → AI 密钥权限管理」中取消勾选“禁止远程云中继读取密钥”。'
      );
    }

    if (this.mode === 'deny') {
      this.recordAudit({ profileId, client: cleanClient, remote, origin: normalized, scope, action, decision: 'denied_policy', reason: cleanReason });
      throw fault(
        'SECRET_PERMISSION_DENIED',
        'AI 密钥与剪贴板读取已在「设置 → AI 密钥权限管理」中被全局禁止。'
      );
    }

    const temp = this.getTempGrant(normalized, scope, profileId);
    if (temp) {
      return {
        allowed: true,
        grant: 'temp',
        origin: normalized,
        expires_at: new Date(temp.expiresAt).toISOString(),
      };
    }

    if (this.hasSiteGrant(normalized, scope, profileId)) {
      return {
        allowed: true,
        grant: 'site',
        origin: normalized,
      };
    }

    if (this.mode === 'allow_trusted') {
      this.recordAudit({ profileId, client: cleanClient, remote, origin: normalized, scope, action, decision: 'denied_untrusted', reason: cleanReason });
      throw fault(
        'SECRET_PERMISSION_DENIED',
        `网站 ${normalized} 尚未授权 AI 读取密钥（${scope}）。请在 VaMoon 浏览器「设置 → AI 密钥权限管理」中为该网站开启授权，或将策略切换为「每次弹窗确认」。`
      );
    }

    if (typeof promptFn !== 'function') {
      this.recordAudit({ profileId, client: cleanClient, remote, origin: normalized, scope, action, decision: 'denied_no_ui', reason: cleanReason });
      throw fault('SECRET_PERMISSION_DENIED', 'No interactive approval UI is available to approve key access.');
    }

    if (this.promptOpen) {
      throw fault('PERMISSION_PROMPT_BUSY', '正在等待用户确认另一条密钥授权请求，请稍后重试。');
    }

    const precheck = verifyStillValid();
    if (precheck !== true) {
      throw typeof precheck === 'string'
        ? fault(precheck, 'Page or browser state changed before authorization.')
        : precheck;
    }

    const canPersist = normalized !== LOCAL_CLIPBOARD_ORIGIN;
    this.promptOpen = true;
    let choice = 'deny';
    try {
      choice = await promptFn({
        client: cleanClient,
        remote: Boolean(remote),
        origin: normalized,
        scope,
        action,
        reason: cleanReason,
        canPersist,
      });
    } finally {
      this.promptOpen = false;
    }

    const postcheck = verifyStillValid();
    if (postcheck !== true) {
      this.recordAudit({ profileId, client: cleanClient, remote, origin: normalized, scope, action, decision: 'denied_changed', reason: cleanReason });
      throw typeof postcheck === 'string'
        ? fault(postcheck, 'Page navigated or browser paused during authorization. Request canceled for safety.')
        : postcheck;
    }

    if (choice === 'once') {
      return { allowed: true, grant: 'once', origin: normalized };
    }
    if (choice === 'temp') {
      const granted = this.grantTemporary(normalized, [scope], this.tempGrantMs, profileId);
      return { allowed: true, grant: 'temp', origin: normalized, expires_at: granted.expires_at };
    }
    if (choice === 'site' && canPersist) {
      this.setSiteScope(normalized, scope, true, profileId);
      return { allowed: true, grant: 'site', origin: normalized };
    }

    this.recordAudit({ profileId, client: cleanClient, remote, origin: normalized, scope, action, decision: 'denied_user', reason: cleanReason });
    throw fault('SECRET_PERMISSION_DENIED', '用户拒绝了此次 AI 密钥 / 剪贴板读取请求。');
  }
}
