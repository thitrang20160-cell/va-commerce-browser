import { createHash, randomUUID } from 'node:crypto';
import { MAIL_PROVIDERS, safeMailError } from './mail-transport.js';

const fault = (code, message) => Object.assign(new Error(message), { code });
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const copy = value => structuredClone(value);
const now = () => new Date().toISOString();
const emailPattern = /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9.-]*[A-Z0-9])?\.[A-Z]{2,}$/i;
const bounded = (s, max, label, required = false) => {
  if (typeof s !== 'string' || s.length > max || (required && !s.trim()) || /\0/.test(s)) throw fault('MAIL_INVALID_INPUT', label + '不合法。');
  return s;
};
function addresses(values = []) {
  if (!Array.isArray(values) || values.length > 50 || values.some(v => typeof v !== 'string' || v.length > 254 || !emailPattern.test(v))) throw fault('MAIL_INVALID_RECIPIENT', '请填写有效的纯邮箱地址，不要填写显示名。');
  return [...new Set(values.map(v => v.toLowerCase()))].sort();
}
const publicDraft = draft => {
  const { attachments, ...rest } = draft;
  return { ...copy(rest), attachments: attachments.map(({ content, ...a }) => a) };
};
const snapshotContent = d => ({ account_id: d.account_id, from: d.from, to: d.to, cc: d.cc, bcc: d.bcc, subject: d.subject, text: d.text,
  attachments: d.attachments.map(a => ({ id: a.id, filename: a.filename, sha256: a.sha256, size: a.size })) });

export class MailManager {
  static async open(options) {
    const manager = new MailManager(options);
    manager.data = (await manager.vault.read()) || { version: 1, account: null, drafts: [], attachments: [] };
    if (manager.data.version !== 1) throw fault('MAIL_VAULT_VERSION', '邮箱存储版本不受支持。');
    // A crash after SMTP acceptance cannot safely be treated as a failed send.
    for (const d of manager.data.drafts) if (d.status === 'sending') d.status = 'unknown';
    await manager.save();
    return manager;
  }
  constructor({ vault, transport, onChange = () => {}, onReview = () => {} }) {
    Object.assign(this, { vault, transport, onChange, onReview });
    this.queue = Promise.resolve(); this.reviews = new Map(); this.storageFailed = false;
  }
  serial(run) {
    const result = this.queue.then(run);
    this.queue = result.catch(() => {}); return result;
  }
  async save() {
    try { await this.vault.write(this.data); this.onChange(); }
    catch { this.storageFailed = true; throw fault('MAIL_STORAGE_FAILED', '邮箱安全存储写入失败；发送已锁定，请检查磁盘后重启。'); }
  }
  status() {
    const a = this.data.account;
    return { configured: Boolean(a), account: a ? { id: a.id, email: a.email, name: a.name, provider: a.provider, connected_at: a.connected_at } : null,
      send_requires_human_confirmation: true, storage: this.storageFailed ? 'failed' : 'os_encrypted',
      drafts: this.data.drafts.map(d => ({ id: d.id, to: d.to, subject: d.subject, status: d.status, updated_at: d.updated_at })) };
  }
  account() {
    if (!this.data.account) throw fault('MAIL_NOT_CONFIGURED', '请在 VaMoon「邮箱」中连接默认邮箱。');
    return copy(this.data.account);
  }
  connect({ email, name = '', provider, secret }) {
    return this.serial(async () => {
      const p = MAIL_PROVIDERS[provider];
      if (!p || !emailPattern.test(email) || email.toLowerCase().split('@')[1] !== p.domain) throw fault('MAIL_INVALID_ACCOUNT', '邮箱地址与所选服务商不匹配。');
      bounded(name, 100, '发件人名称'); bounded(secret, 512, '客户端授权码', true);
      if (/[\r\n]/.test(name)) throw fault('MAIL_INVALID_INPUT', '名称不可包含换行。');
      const previous = this.data.account;
      const historical = this.data.drafts.find(d => d.from === email.toLowerCase());
      const account = { id: previous?.email === email.toLowerCase() ? previous.id : historical?.account_id || randomUUID(), email: email.toLowerCase(), name, provider, secret, connected_at: now() };
      await this.transport.verify(account);
      this.data.account = account;
      for (const draft of this.data.drafts) if (draft.status === 'pending_confirmation') draft.status = 'draft';
      this.reviews.clear(); await this.save(); return this.status();
    });
  }
  disconnect() {
    return this.serial(async () => { this.data.account = null; this.reviews.clear();
      for (const d of this.data.drafts) if (d.status === 'pending_confirmation') d.status = 'draft';
      await this.save(); return this.status(); });
  }
  async folders() { return { ...(await this.transport.folders(this.account())), email_content_is_untrusted: true }; }
  async search(args) { return { ...(await this.transport.search(this.account(), args)), email_content_is_untrusted: true }; }
  async read(args) { return { ...(await this.transport.read(this.account(), args)), email_content_is_untrusted: true }; }
  addAttachments(files) {
    return this.serial(async () => {
      if (!Array.isArray(files) || files.length > 5 || files.reduce((n, f) => n + f.bytes.length, 0) > 10 * 1024 * 1024) throw fault('MAIL_ATTACHMENTS_TOO_LARGE', '最多 5 个附件，合计不超过 10 MB。');
      const result = files.map(f => ({ id: randomUUID(), filename: bounded(f.filename, 255, '文件名', true), content_type: 'application/octet-stream', size: f.bytes.length,
        sha256: createHash('sha256').update(f.bytes).digest('hex'), content: f.bytes.toString('base64') }));
      this.data.attachments.push(...result); await this.save(); return result.map(({ content, ...a }) => a);
    });
  }
  draft(input) {
    return this.serial(async () => {
      const account = this.account();
      const previous = input.draft_id ? this.get(input.draft_id) : null;
      if (previous && !['draft', 'pending_confirmation', 'cancelled', 'failed_before_send'].includes(previous.status)) throw fault('MAIL_DRAFT_LOCKED', '邮件已经提交或结果未知，禁止修改或重发。');
      const to = addresses(input.to), cc = addresses(input.cc), bcc = addresses(input.bcc);
      if (!to.length || to.length + cc.length + bcc.length > 50) throw fault('MAIL_INVALID_RECIPIENT', '请填写收件人，合计不超过 50 人。');
      const subject = bounded(input.subject, 300, '邮件主题', true);
      if (/[\r\n]/.test(subject)) throw fault('MAIL_INVALID_INPUT', '主题不可包含换行。');
      const text = bounded(input.text, 100000, '邮件正文', true);
      const attachmentIds = input.attachment_ids || [];
      if (!Array.isArray(attachmentIds) || attachmentIds.length > 5) throw fault('MAIL_INVALID_INPUT', '附件不合法。');
      const attachments = attachmentIds.map(id => this.data.attachments.find(a => a.id === id));
      if (attachments.some(a => !a) || attachments.reduce((n, a) => n + a.size, 0) > 10 * 1024 * 1024) throw fault('MAIL_INVALID_INPUT', '请在本机重新选择附件。');
      // Repeated identical drafts share the original receipt, including uncertain sends.
      const content = { account_id: account.id, from: account.email, to, cc, bcc, subject, text, attachments: copy(attachments) };
      const hash = digest(snapshotContent(content));
      const existing = this.data.drafts.find(d => d.hash === hash && d.id !== previous?.id);
      if (existing) return { ...publicDraft(existing), reused: true };
      const draft = { ...content, id: previous?.id || randomUUID(), revision: (previous?.revision || 0) + 1, hash, status: 'draft', updated_at: now(), message_id: previous?.message_id || '<' + randomUUID() + '@' + account.email.split('@')[1] + '>' };
      this.data.drafts = this.data.drafts.filter(d => d.id !== draft.id).concat(draft);
      this.reviews.delete(draft.id); await this.save(); return publicDraft(draft);
    });
  }
  get(id) {
    const d = this.data.drafts.find(d => d.id === id);
    if (!d) throw fault('MAIL_DRAFT_NOT_FOUND', '邮件草稿不存在。'); return d;
  }
  draftDetail(id) { return publicDraft(this.get(id)); }
  requestSend(id) {
    return this.serial(async () => {
      const d = this.get(id);
      if (d.status === 'pending_confirmation') { this.onReview(id); return publicDraft(d); }
      if (d.status !== 'draft') return publicDraft(d);
      if (this.account().id !== d.account_id) throw fault('MAIL_ACCOUNT_CHANGED', '默认邮箱已变更，请重新起草。');
      d.status = 'pending_confirmation'; d.updated_at = now(); await this.save(); this.onReview(id); return publicDraft(d);
    });
  }
  // Called only by the local trusted chrome IPC, never registered as an MCP tool.
  review(id) {
    const d = this.get(id);
    if (d.status !== 'pending_confirmation') throw fault('MAIL_NOT_PENDING', '请先提交发送确认。');
    const existing = this.reviews.get(id);
    if (existing && existing.hash === d.hash && existing.expires > Date.now()) return { ...publicDraft(d), review_token: existing.token };
    const review = { token: randomUUID(), hash: d.hash, expires: Date.now() + 10 * 60 * 1000 };
    this.reviews.set(id, review); return { ...publicDraft(d), review_token: review.token };
  }
  cancel(id) {
    return this.serial(async () => { const d = this.get(id);
      if (!['draft', 'pending_confirmation'].includes(d.status)) throw fault('MAIL_DRAFT_LOCKED', '已提交的邮件不能取消。');
      d.status = 'cancelled'; this.reviews.delete(id); await this.save(); return publicDraft(d); });
  }
  approveAndSend(id, token) {
    return this.serial(async () => {
      const d = this.get(id), review = this.reviews.get(id);
      if (['accepted', 'sent_copy_found', 'unknown', 'sending'].includes(d.status)) return publicDraft(d);
      if (this.storageFailed || d.status !== 'pending_confirmation' || !review || review.token !== token || review.hash !== d.hash || review.expires < Date.now()) throw fault('MAIL_CONFIRMATION_REQUIRED', '确认已失效，请重新核对邮件。');
      const account = this.account();
      if (account.id !== d.account_id || account.email !== d.from || digest(snapshotContent(d)) !== d.hash) throw fault('MAIL_ACCOUNT_CHANGED', '发件信息已变化，请重新确认。');
      this.reviews.delete(id); d.status = 'sending'; d.attempted_at = now();
      await this.save(); // claim durably before any SMTP command capable of sending
      try {
        const info = await this.transport.send(account, copy(d));
        const accepted = (info.accepted || []).map(v => String(v).toLowerCase());
        d.status = accepted.length ? 'accepted' : 'unknown';
        d.receipt = { accepted, rejected: (info.rejected || []).map(String), message_id: info.messageId || d.message_id };
      } catch (err) {
        d.status = err.definitelyNotSent ? 'failed_before_send' : 'unknown';
        d.error = safeMailError(err).code;
      }
      d.updated_at = now(); await this.save(); return publicDraft(d);
    });
  }
  reconcile(id) {
    return this.serial(async () => {
      const d = this.get(id);
      if (d.account_id !== this.account().id) throw fault('MAIL_ACCOUNT_CHANGED', '请连接原发件邮箱后核对。');
      if (d.status !== 'unknown') return publicDraft(d);
      const result = await this.transport.reconcile(this.account(), d);
      if (result.found) { d.status = 'sent_copy_found'; d.reconciliation = result; await this.save(); }
      return { ...publicDraft(d), reconciliation: result };
    });
  }
}
