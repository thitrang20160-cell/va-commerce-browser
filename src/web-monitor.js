import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isValidSafeHttpUrl } from './module-schema.js';

const fault = code => Object.assign(new Error(code), { code });
const clone = value => JSON.parse(JSON.stringify(value));
const text = (value, max) => String(value ?? '').replace(/<[^>]*>/g, '').replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').slice(0, max);
const finite = n => typeof n === 'number' && Number.isFinite(n);
const profileValid = id => typeof id === 'string' && /^[a-z][a-z0-9_-]{1,39}$/.test(id);
function targetInput(input) {
  if (!profileValid(input?.profile_id) || !isValidSafeHttpUrl(input.url) || new URL(input.url).hash ||
      [...new URL(input.url).searchParams.keys()].some(k => /token|password|secret|api.?key|authorization/i.test(k)) ||
      !['text', 'number', 'hash'].includes(input.type) || typeof input.selector !== 'string' || !input.selector.trim() || input.selector.length > 300 || /[\x00-\x1f\x7f]/.test(input.selector)) throw fault('WEB_MONITOR_TARGET_INVALID');
  const interval = input.interval_minutes ?? 1440;
  if (!finite(interval) || interval < 60 || interval > 525600) throw fault('WEB_MONITOR_INTERVAL_INVALID');
  for (const value of [input.abs_delta, input.pct_delta]) if (value !== undefined && (!finite(value) || value < 0)) throw fault('WEB_MONITOR_THRESHOLD_INVALID');
  return { profile_id: input.profile_id, url: input.url, label: text(input.label || input.url, 160), type: input.type, selector: input.selector,
    interval_minutes: interval, abs_delta: input.abs_delta ?? null, pct_delta: input.pct_delta ?? null };
}

// Read text nodes only; never inspect input values, HTML or media pixels.
export function extractWebMonitorDocument(selector) {
  const body = (document.body?.innerText || '').slice(0, 6000);
  if (document.querySelector('[data-verification-required],iframe[src*="captcha"],input[name*="captcha"]') || /verify (?:you are|that you are) human|complete the security check|请完成人机验证/i.test(body)) return { status: 'verification_required' };
  if (document.querySelector('input[type=password]')) return { status: 'sign_in_required' };
  const element = document.querySelector(selector);
  const value = (element?.textContent || '').trim();
  return element && value.length <= 20000 ? { status: 'ok', value } : { status: 'unavailable' };
}

export class WebMonitor {
  constructor({ dataDir, read = null, now = Date.now, contextBus = null, moduleId = 'mod-web-monitor', permissions = null, emit = () => {}, busy = () => false, readTimeoutMs = 30000, timers = { setTimeout, clearTimeout } }) {
    this.file = path.join(dataDir, 'web-monitor.json'); Object.assign(this, { read, now, contextBus, moduleId, permissions, emit, busy, timers });
    this.state = { version: 1, targets: [], alerts: [] }; this.running = new Set(); this.closed = false; this.enabled = false;
    this.readTimeoutMs = Math.max(5, Math.min(30000, Number(readTimeoutMs) || 30000)); this.controllers = new Set();
    if (contextBus && !permissions?.records_write?.some(t => t === '*' || t === 'core.monitor_event.v1')) throw fault('MODULE_PERMISSION_DENIED');
    if (fs.existsSync(this.file)) {
      try {
        if (fs.statSync(this.file).size > 48 * 1024 ** 2) throw Error();
        const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (raw.version !== 1 || !Array.isArray(raw.targets) || raw.targets.length > 30 || !Array.isArray(raw.alerts) || raw.alerts.length > 200) throw Error();
        const ids = new Set();
        this.state.targets = raw.targets.map(t => {
          if (!/^[a-zA-Z0-9-]{1,80}$/.test(t.id) || ids.has(t.id) || !Array.isArray(t.snapshots) || t.snapshots.length > 180) throw Error(); ids.add(t.id);
          return { ...targetInput({ ...t, abs_delta: t.abs_delta ?? undefined, pct_delta: t.pct_delta ?? undefined }), id: t.id,
            snapshots: t.snapshots.map(s => ({ at: s.at, value: this.value(t.type, s.value, true) })), last_attempt: finite(t.last_attempt) ? t.last_attempt : null,
            next_at: finite(t.next_at) ? t.next_at : this.now() + 3600000, status: ['ready', 'ok', 'needs_attention', 'unavailable'].includes(t.status) ? t.status : 'ready' };
        });
        this.state.alerts = raw.alerts.map(a => ({ id: a.id, target_id: a.target_id, profile_id: a.profile_id, at: a.at, type: a.type,
          before: finite(a.before) ? a.before : text(a.before, 2000), after: finite(a.after) ? a.after : text(a.after, 2000), page_content_is_untrusted: true }));
      } catch { throw fault('WEB_MONITOR_STORE_INVALID'); }
    }
  }
  value(type, raw, stored = false) {
    if (typeof raw === 'string' && raw.length > (type === 'text' ? 2000 : 20000)) throw fault('WEB_MONITOR_VALUE_INVALID');
    if (type === 'number') {
      const value = finite(raw) ? raw : typeof raw === 'string' && raw.trim() ? Number(raw.replace(/,/g, '')) : NaN;
      if (!finite(value)) throw fault('WEB_MONITOR_VALUE_INVALID'); return value;
    }
    if (typeof raw !== 'string') throw fault('WEB_MONITOR_VALUE_INVALID');
    if (type === 'hash') {
      if (stored) { if (!/^[a-f0-9]{64}$/.test(raw)) throw fault('WEB_MONITOR_VALUE_INVALID'); return raw; }
      return createHash('sha256').update(raw.slice(0, 20000)).digest('hex');
    }
    return text(raw, 2000);
  }
  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true }); const temporary = this.file + '.' + randomUUID() + '.tmp';
    try { const fd = fs.openSync(temporary, 'wx', 0o600); try { fs.writeFileSync(fd, JSON.stringify(this.state)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } fs.renameSync(temporary, this.file); }
    finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
    try { this.emit(); } catch {}
  }
  listTargets({ profileId } = {}) { if (!profileValid(profileId)) throw fault('MODULE_PERMISSION_DENIED'); return clone(this.state.targets.filter(t => t.profile_id === profileId)); }
  listAlerts({ profileId, limit = 50 } = {}) { if (!profileValid(profileId)) throw fault('MODULE_PERMISSION_DENIED'); const count = Math.max(0, Math.min(200, Number(limit) || 0)); return count ? clone(this.state.alerts.filter(a => a.profile_id === profileId).slice(-count)) : []; }
  addTarget(input) {
    if (this.state.targets.length >= 30) throw fault('WEB_MONITOR_LIMIT'); const value = targetInput(input);
    if (this.state.targets.some(t => t.profile_id === value.profile_id && t.url === value.url && t.selector === value.selector && t.type === value.type)) throw fault('WEB_MONITOR_DUPLICATE');
    const target = { id: randomUUID(), ...value, snapshots: [], last_attempt: null, next_at: this.now() + value.interval_minutes * 60000, status: 'ready' };
    this.state.targets.push(target); this.save(); this.schedule(); return clone(target);
  }
  removeTarget(id, { profileId } = {}) {
    const target = this.state.targets.find(t => t.id === id && t.profile_id === profileId); if (!target) throw fault('WEB_MONITOR_NOT_FOUND');
    this.state.targets = this.state.targets.filter(t => t !== target); this.state.alerts = this.state.alerts.filter(a => a.target_id !== id); this.save(); this.schedule(); return { removed: true };
  }
  changed(t, before, after) {
    if (before === undefined || before === after) return false;
    if (t.type !== 'number') return true;
    const delta = Math.abs(after - before), pct = before === 0 ? after === 0 ? 0 : Infinity : delta / Math.abs(before) * 100;
    return (t.abs_delta === null || delta >= t.abs_delta) && (t.pct_delta === null || pct >= t.pct_delta);
  }
  async run({ profileId, targetId, automatic = false } = {}) {
    if (!profileValid(profileId)) throw fault('MODULE_PERMISSION_DENIED');
    if (this.closed) throw fault('WEB_MONITOR_CLOSED'); if (this.running.has(profileId)) throw fault('WEB_MONITOR_BUSY');
    if (this.busy()) return { status: 'busy', checked: 0 };
    const targets = this.state.targets.filter(t => t.profile_id === profileId && (!targetId || t.id === targetId));
    if (targetId && !targets.length) throw fault('WEB_MONITOR_NOT_FOUND');
    this.running.add(profileId); let status = 'ok', checked = 0;
    try {
      for (const t of targets) {
        if (this.closed || this.busy()) break;
        if ((t.last_attempt !== null && this.now() - t.last_attempt < 3600000) || (automatic && (t.next_at > this.now() || t.status === 'needs_attention'))) { status = 'rate_limited'; continue; }
        t.last_attempt = this.now(); t.next_at = this.now() + t.interval_minutes * 60000; this.save();
        try {
          const controller = new AbortController(); this.controllers.add(controller); let timer, result;
          try {
            result = await Promise.race([this.read ? this.read(clone(t), { signal: controller.signal }) : { status: 'unavailable' },
              new Promise((_, reject) => {
                const cancel = () => reject(fault('WEB_MONITOR_READ_ABORTED')); controller.signal.addEventListener('abort', cancel, { once: true });
                timer = this.timers.setTimeout(() => controller.abort(), this.readTimeoutMs);
              })]);
          } finally { this.timers.clearTimeout(timer); this.controllers.delete(controller); }
          if (this.closed || !this.state.targets.includes(t)) continue;
          if (['verification_required', 'sign_in_required'].includes(result?.status)) { t.status = 'needs_attention'; status = result.status; this.save(); break; }
          if (result?.status !== 'ok') throw fault('WEB_MONITOR_READ_UNAVAILABLE');
          const value = this.value(t.type, result.value), previous = t.snapshots.at(-1)?.value;
          if (this.changed(t, previous, value)) {
            const alert = { id: randomUUID(), target_id: t.id, profile_id: t.profile_id, type: t.type, before: previous, after: value, at: this.now(), page_content_is_untrusted: true };
            this.state.alerts = [...this.state.alerts, alert].slice(-200);
            if (this.contextBus) {
              const at = new Date(this.now()).toISOString();
              this.contextBus.publish({ envelope: 'va.record.v1', id: alert.id, type: 'core.monitor_event.v1', profile_id: t.profile_id,
                source_module: this.moduleId, created_at: at, updated_at: at, data: alert }, { callerModuleId: this.moduleId, callerPermissions: this.permissions });
            }
          }
          t.snapshots = [...t.snapshots, { at: this.now(), value }].slice(-180); t.status = 'ok'; checked++;
        } catch { if (!this.closed && this.state.targets.includes(t)) { t.status = 'unavailable'; status = 'unavailable'; } }
        if (!this.closed) this.save();
      }
    } finally { this.running.delete(profileId); this.schedule(); }
    return { status, checked };
  }
  start() { if (this.closed) return; this.enabled = true; this.schedule(); }
  schedule() {
    if (this.timer) this.timers.clearTimeout(this.timer); this.timer = null;
    if (!this.enabled || this.closed) return;
    const due = this.state.targets.filter(t => t.status !== 'needs_attention'); if (!due.length) return;
    this.timer = this.timers.setTimeout(async () => {
      this.timer = null;
      for (const id of new Set(due.map(t => t.profile_id))) { try { await this.run({ profileId: id, automatic: true }); } catch {} }
      this.schedule();
    }, Math.max(60000, Math.min(...due.map(t => t.next_at)) - this.now())); this.timer?.unref?.();
  }
  close() { this.closed = true; this.enabled = false; if (this.timer) this.timers.clearTimeout(this.timer); this.timer = null; for (const controller of this.controllers) controller.abort(); }
}
