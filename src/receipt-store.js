import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_MAX_HOT_RECEIPTS = 500;
const UNCERTAIN_STATUSES = new Set(['claimed', 'unknown']);

export function shouldSkipThumbnail({ tool = '', url = '', targetMeta, verificationState, enabled = true } = {}) {
  if (enabled === false) return 'disabled';
  if (['browser_secret_copy', 'browser_secret_read'].includes(tool)) return 'secret_tool';
  if (targetMeta?.isPassword || targetMeta?.isSensitiveInput) return 'sensitive_input';
  try { const parsed = new URL(url); if (/login|signin|sign-in|oauth|authorize|auth|password|2fa|otp|checkout|payment|billing|wallet|bank/i.test(parsed.hostname + parsed.pathname)) return 'sensitive_url'; }
  catch { if (url && url !== 'about:blank') return 'unreadable_page'; }
  const state = verificationState?.kind || verificationState?.state;
  if (verificationState?.requires_human || ['login_required', 'device_code', 'oauth_device_code', 'oauth_consent', 'human_verification_required'].includes(state)) return 'verification_page';
  return null;
}

export class ReceiptStore {
  constructor(dataDir, { maxHotReceipts = DEFAULT_MAX_HOT_RECEIPTS, maxHotThumbnails = 50 } = {}) {
    this.dataDir = dataDir;
    this.maxHotReceipts = Math.max(10, Number(maxHotReceipts) || DEFAULT_MAX_HOT_RECEIPTS);
    this.journalPath = path.join(dataDir, 'receipts.json');
    this.records = fs.existsSync(this.journalPath)
      ? JSON.parse(fs.readFileSync(this.journalPath, 'utf8'))
      : {};
    this.archivedCount = 0;
    this.timeline = [];
    this.timelineVersion = 0;
    this.maxHotThumbnails = Math.max(1, Math.min(50, Number(maxHotThumbnails) || 50));

    let dirty = this.reconcileLegacyPreflight();
    if (this.compactIfNeeded()) dirty = true;
    if (dirty) this.save();
  }

  attachVisualEvidence(requestKey, evidence) {
    const receipt = this.get(requestKey);
    const safeImage = value => typeof value === 'string' && value.length <= 14000 && /^data:image\/jpeg;base64,[a-zA-Z0-9+/=]+$/.test(value) ? value : null;
    const skipped = evidence.skipped_reason || null;
    const rect = evidence.target_rect;
    const row = { request_key: requestKey, tool: receipt?.tool || evidence.tool, profile_id: receipt?.profile_id || evidence.profile_id || 'default',
      risk_tier: receipt?.risk_tier || evidence.risk_tier || 'read', module_id: receipt?.module_id || evidence.module_id || null, at: receipt?.at || new Date().toISOString(),
      duration_ms: Math.max(0, Number(evidence.duration_ms) || 0), skipped_reason: skipped,
      target_rect: rect && ['x','y','width','height'].every(key => Number.isFinite(rect[key])) ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null,
      before_thumb: skipped ? null : safeImage(evidence.before_thumb), after_thumb: skipped ? null : safeImage(evidence.after_thumb) };
    this.timelineVersion++;
    this.timeline = [...this.timeline.filter(value => value.request_key !== requestKey), row].slice(-this.maxHotThumbnails);
    return row;
  }
  listTimeline({ profileId, limit = 50 } = {}) {
    return this.timeline.filter(row => !profileId || row.profile_id === profileId).slice(-Math.max(1, Math.min(50, Number(limit) || 50))).map(row => structuredClone(row));
  }
  clearTimeline() { this.timeline = []; this.timelineVersion++; }

  reconcileLegacyPreflight() {
    let reconciled = false;
    for (const receipt of Object.values(this.records)) {
      // Older versions mislabeled these two pre-dispatch click checks as
      // uncertain. Retain their original error as evidence, without replaying.
      const match = receipt.tool === 'browser_click' && receipt.status === 'unknown' &&
        /^(?:Uncaught \(in promise\) )?Error: (Element is disabled or hidden|Element is covered)$/.exec(receipt.error?.message || '');
      const detachedMatch = !match && receipt.status === 'unknown' &&
        ['browser_click', 'browser_fill', 'browser_select', 'browser_press_key', 'browser_upload', 'browser_secret_copy'].includes(receipt.tool) &&
        /No node with given id found|Could not find node with given id|Node is detached from document/i.test(receipt.error?.message || '');
      if (!match && !detachedMatch) continue;
      receipt.preflight_reconciliation = {
        previous_status: receipt.status,
        previous_error: { ...receipt.error },
        reason: detachedMatch ? 'node_detached_before_dispatch' : 'click_not_dispatched',
        at: new Date().toISOString(),
      };
      receipt.status = 'failed';
      receipt.error = {
        ...receipt.error,
        code: detachedMatch ? 'STALE_SNAPSHOT' : (match[1] === 'Element is covered' ? 'ELEMENT_COVERED' : 'ELEMENT_NOT_INTERACTABLE'),
      };
      reconciled = true;
    }
    return reconciled;
  }

  hasUncertain() {
    return Object.values(this.records).some(r => UNCERTAIN_STATUSES.has(r.status));
  }

  archivePathFor(isoDate) {
    const ym = /^\d{4}-\d{2}/.test(String(isoDate || ''))
      ? String(isoDate).slice(0, 7).replace('-', '')
      : new Date().toISOString().slice(0, 7).replace('-', '');
    return path.join(this.dataDir, `receipts-archive-${ym}.jsonl`);
  }

  compactIfNeeded() {
    const entries = Object.entries(this.records);
    const settled = entries.filter(([, entry]) => !UNCERTAIN_STATUSES.has(entry.status));
    if (settled.length <= this.maxHotReceipts) return false;
    settled.sort((a, b) => String(a[1].at || '').localeCompare(String(b[1].at || '')));
    const overflow = settled.length - this.maxHotReceipts;
    const toArchive = settled.slice(0, overflow);
    const grouped = new Map();
    for (const [key, entry] of toArchive) {
      const target = this.archivePathFor(entry.at);
      if (!grouped.has(target)) grouped.set(target, []);
      grouped.get(target).push(JSON.stringify({ key, ...entry }));
    }
    for (const [file, lines] of grouped) {
      fs.appendFileSync(file, lines.join('\n') + '\n', { mode: 0o600 });
    }
    for (const [key] of toArchive) {
      delete this.records[key];
      this.archivedCount++;
    }
    return true;
  }

  save() {
    this.compactIfNeeded();
    const temporary = this.journalPath + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(this.records), { mode: 0o600 });
    fs.renameSync(temporary, this.journalPath);
  }

  get(key) {
    if (Object.hasOwn(this.records, key)) return this.records[key];
    return this.findArchived(key);
  }

  set(key, entry) {
    this.records[key] = entry;
  }

  values() {
    return Object.values(this.records);
  }

  recent(limit = 30) {
    return Object.values(this.records).slice(-limit).map(({ request_id, tool, status, at, client, tab_id, error, profile_id, risk_tier, module_id }) => ({
      request_id, tool, status, at, client, tab_id, error, profile_id, risk_tier, module_id,
    }));
  }

  findArchived(key) {
    let files;
    try {
      files = fs.readdirSync(this.dataDir)
        .filter(name => /^receipts-archive-\d{6}\.jsonl$/.test(name))
        .sort()
        .reverse();
    } catch {
      return null;
    }
    for (const name of files) {
      let content;
      try { content = fs.readFileSync(path.join(this.dataDir, name), 'utf8'); } catch { continue; }
      const lines = content.split('\n');
      for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i].trim();
        if (!line || !line.includes(key)) continue;
        try {
          const parsed = JSON.parse(line);
          if (parsed.key === key) {
            const { key: _ignored, ...entry } = parsed;
            return entry;
          }
        } catch {}
      }
    }
    return null;
  }
}
