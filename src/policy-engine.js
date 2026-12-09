import { RISK_TIERS, ERROR_CODES } from './module-schema.js';

export const DEFAULT_TOOL_RISK_TIERS = Object.freeze(Object.fromEntries([
  ['browser_module_list', 'read'], ['browser_module_call', 'commit'],
  ...['browser_status', 'browser_tabs', 'browser_receipt', 'browser_wait', 'browser_snapshot', 'browser_collect',
    'browser_collect_batch', 'browser_screenshot', 'browser_video_list', 'browser_video_read', 'browser_downloads',
    'browser_watch_read', 'browser_mail_accounts', 'browser_mail_list', 'browser_mail_read', 'browser_mail_search',
    'browser_mail_status', 'browser_mail_folders', 'browser_mail_draft_read', 'browser_mail_send_status', 'browser_mail_reconcile', 'browser_watch_poll', 'browser_watch_list', 'browser_profiles', 'browser_profile_check', 'surface_wait_input'].map(name => [name, 'read']),
  ...['browser_fill', 'browser_select', 'browser_press_key', 'browser_scroll', 'browser_upload', 'browser_new_tab',
    'browser_navigate', 'browser_claim', 'browser_release', 'browser_watch_start', 'browser_watch_stop',
    'browser_video_seek_frames', 'browser_mail_draft', 'browser_profile_switch', 'browser_pause', 'surface_open', 'surface_update', 'surface_layout'].map(name => [name, 'draft']),
  ...['browser_click', 'browser_close_tab', 'browser_mail_request_send'].map(name => [name, 'commit']),
  ...['browser_secret_copy', 'browser_secret_read'].map(name => [name, 'irreversible']),
]));

const rank = tier => RISK_TIERS.indexOf(tier);
function normalizeOrigin(raw) {
  if (!raw || raw === 'about:blank' || raw === 'clipboard://local') return raw || 'about:blank';
  try { return new URL(raw).origin; } catch { return null; }
}
const key = (profileId, client, tool, origin, moduleId = null) => JSON.stringify([profileId, client, tool, normalizeOrigin(origin), moduleId]);
const denied = reason => ({ decision: 'deny', code: ERROR_CODES.POLICY_DENIED, reason });

export class PolicyEngine {
  constructor({ clock = () => Date.now(), promptFn = null } = {}) {
    this.clock = clock; this.promptFn = promptFn; this.grants = new Map(); this.promptOpen = false; this.promptProfiles = new Set();
  }
  evaluate({ profile, tool, riskTier = DEFAULT_TOOL_RISK_TIERS[tool] || 'commit', client, remote = false, origin, moduleId, moduleRiskTier }) {
    if (moduleId && (tool === 'browser_module_call' || tool.startsWith('mod_')) && RISK_TIERS.includes(moduleRiskTier)) riskTier = moduleRiskTier;
    const policy = profile?.policy;
    if (!policy || rank(riskTier) < 0 || rank(policy.max_auto_tier) < 0) return denied('invalid_policy');
    if (remote && !policy.allow_remote_relay) return denied('remote_relay_disabled');
    if (!policy.allowed_clients?.some(value => value === '*' || value === client)) return denied('client_denied');
    const normalized = normalizeOrigin(origin);
    if (normalized === null) return denied('origin_invalid');
    if (policy.denied_origins?.includes(normalized)) return denied('origin_denied');
    let local = normalized === 'about:blank';
    try { const url = new URL(origin); local ||= ['http:', 'https:'].includes(url.protocol) &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && url.pathname === '/demo'; } catch {}
    if (policy.allowed_origins?.length && !local && !policy.allowed_origins.includes(normalized)) return denied('origin_not_allowed');
    if (moduleId && Array.isArray(policy.enabled_modules) && !policy.enabled_modules.includes(moduleId)) {
      return { decision: 'deny', code: ERROR_CODES.MODULE_PERMISSION_DENIED, reason: 'module_disabled' };
    }
    let maximum = policy.max_auto_tier;
    if (policy.default_mode === 'read_only') maximum = 'read';
    if (policy.default_mode === 'ask_commit' && rank(maximum) > rank('draft')) maximum = 'draft';
    if (rank(riskTier) > rank(maximum)) {
      if (policy.default_mode === 'read_only') return denied('read_only');
      const grant = this.grants.get(key(profile.id, client, tool, origin, moduleId));
      if (grant && grant.expiresAt > this.clock() && (!grant.policy || grant.policy === JSON.stringify(policy))) return { decision: 'allow', risk_tier: riskTier, grant: 'temporary' };
      this.grants.delete(key(profile.id, client, tool, origin, moduleId));
      return { decision: 'ask', code: ERROR_CODES.POLICY_APPROVAL_REQUIRED, risk_tier: riskTier, max_auto_tier: maximum };
    }
    return { decision: 'allow', risk_tier: riskTier };
  }
  grantTemporary(profileId, client, tool, origin, ttlMs = 600000, moduleId = null) {
    if (!/^[a-z][a-z0-9_-]{1,39}$/.test(profileId) || typeof client !== 'string' || !client ||
        typeof tool !== 'string' || !tool || normalizeOrigin(origin) === null) throw Object.assign(new Error('Invalid approval scope'), { code: 'POLICY_DENIED' });
    const expiresAt = this.clock() + Math.max(1, Math.min(600000, Number(ttlMs) || 600000));
    this.grants.set(key(profileId, client, tool, origin, moduleId), { expiresAt }); return { expires_at: new Date(expiresAt).toISOString() };
  }
  revokeProfile(profileId) { for (const [scope] of this.grants) if (JSON.parse(scope)[0] === profileId) this.grants.delete(scope); }
  async authorize(request, { promptFn = this.promptFn, verifyStillValid = () => true } = {}) {
    const result = this.evaluate(request);
    if (result.decision === 'allow') return result;
    const fail = value => { throw Object.assign(new Error(value.reason || value.code), value); };
    if (result.decision === 'deny' || typeof promptFn !== 'function' || this.promptProfiles.has(request.profile.id)) return fail(result);
    if (verifyStillValid() !== true) return fail(denied('state_changed'));
    this.promptProfiles.add(request.profile.id); this.promptOpen = true;
    let choice;
    try { choice = await promptFn({ ...request, ...result }); } finally { this.promptProfiles.delete(request.profile.id); this.promptOpen = this.promptProfiles.size > 0; }
    if (verifyStillValid() !== true) return fail(denied('state_changed'));
    if (!['once', 'temp'].includes(choice)) return fail(denied('approval_declined'));
    if (choice === 'temp') {
      this.grantTemporary(request.profile.id, request.client, request.tool, request.origin, 600000, request.moduleId);
      this.grants.get(key(request.profile.id, request.client, request.tool, request.origin, request.moduleId)).policy = JSON.stringify(request.profile.policy);
    }
    return { decision: 'allow', risk_tier: result.risk_tier, grant: choice };
  }
}
