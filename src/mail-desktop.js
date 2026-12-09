import fs from 'node:fs';
import path from 'node:path';
import { BrowserWindow, dialog, safeStorage } from 'electron';
import { MailVault } from './mail-vault.js';
import { MailTransport, MAIL_PROVIDERS } from './mail-transport.js';
import { MailManager } from './mail-manager.js';

export const MAIL_UI_COMMANDS = new Set(['mail-data', 'mail-connect', 'mail-disconnect', 'mail-web', 'mail-folders', 'mail-search', 'mail-read', 'mail-draft', 'mail-draft-read', 'mail-request-send', 'mail-review', 'mail-send-reviewed', 'mail-cancel', 'mail-reconcile', 'mail-attach', 'mail-close']);
export async function createMailDesktop({ parent, here, dataDir, engine, windowIcon }) {
  let mailWindow = null, selectedDraft = null, manager = null, startupError = null;
  let defaultEmail = '';
  try { defaultEmail = JSON.parse(fs.readFileSync(path.join(dataDir, 'mailbox-default.json'), 'utf8')).email || ''; } catch {}
  function publish() {
    if (mailWindow && !mailWindow.isDestroyed()) mailWindow.webContents.send('mail-state', { changed: true });
  }
  function open(draftId) {
    if (draftId) selectedDraft = draftId;
    if (mailWindow && !mailWindow.isDestroyed()) { mailWindow.show(); mailWindow.focus(); publish(); return { open: true }; }
    mailWindow = new BrowserWindow({ parent, title: 'VaMoon · 邮箱', width: 1260, height: 860, minWidth: 780, minHeight: 600,
      show: false, frame: false, icon: windowIcon, resizable: true, autoHideMenuBar: true, backgroundColor: engine.theme === 'light' ? '#f3f4f7' : '#0c0d11',
      webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
    mailWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    mailWindow.webContents.on('will-navigate', event => event.preventDefault());
    mailWindow.once('ready-to-show', () => mailWindow?.show());
    mailWindow.on('closed', () => { mailWindow = null; });
    void mailWindow.loadFile(path.join(here, 'ui', 'mailbox.html'));
    return { open: true };
  }
  try {
    manager = await MailManager.open({ vault: new MailVault(dataDir, safeStorage), transport: new MailTransport(), onChange: publish, onReview: open });
  } catch (err) { startupError = err.code || 'MAIL_SECURE_STORAGE_UNAVAILABLE'; }
  async function command(name, payload) {
    if (name === 'mail-open') return open();
    if (name === 'mail-data') {
      const pending = selectedDraft; selectedDraft = null;
      return { ...(manager?.status() || {}), default_email: defaultEmail, selected_draft: pending, error: startupError,
        providers: Object.entries(MAIL_PROVIDERS).map(([id, p]) => ({ id, label: p.label })) };
    }
    if (name === 'mail-close') { mailWindow?.close(); return { closed: true }; }
    if (!manager) throw new Error('安全存储未就绪，邮箱未连接。请检查系统密钥存储。');
    if (name === 'mail-connect') return manager.connect(payload);
    if (name === 'mail-disconnect') return manager.disconnect();
    if (name === 'mail-folders') return manager.folders();
    if (name === 'mail-search') return manager.search(payload);
    if (name === 'mail-read') return manager.read(payload);
    if (name === 'mail-draft') return manager.draft(payload);
    if (name === 'mail-draft-read') return manager.draftDetail(payload.draft_id);
    if (name === 'mail-request-send') return manager.requestSend(payload.draft_id);
    if (name === 'mail-review') return manager.review(payload.draft_id);
    if (name === 'mail-send-reviewed') return manager.approveAndSend(payload.draft_id, payload.review_token);
    if (name === 'mail-cancel') return manager.cancel(payload.draft_id);
    if (name === 'mail-reconcile') return manager.reconcile(payload.draft_id);
    if (name === 'mail-web') {
      const provider = manager.status().account?.provider || payload.provider || '163';
      const web = MAIL_PROVIDERS[provider]?.web;
      if (!web) throw new Error('不支持的邮箱服务商。');
      const existing = [...engine.tabs.values()].find(t => t.view.webContents.getURL().startsWith(web));
      if (existing) engine.activate(existing.id); else await engine.newTab(web, { activate: true });
      parent.show(); parent.focus(); return { open: true };
    }
    if (name === 'mail-attach') {
      const result = await dialog.showOpenDialog(mailWindow, { title: '选择邮件附件', properties: ['openFile', 'multiSelections'] });
      if (result.canceled) return { attachments: [] };
      if (result.filePaths.length > 5 || result.filePaths.reduce((n, file) => n + fs.statSync(file).size, 0) > 10 * 1024 * 1024) throw new Error('最多 5 个附件，合计不超过 10 MB。');
      return { attachments: await manager.addAttachments(result.filePaths.map(file => ({ filename: path.basename(file), bytes: fs.readFileSync(file) }))) };
    }
    throw new Error('未知邮箱操作。');
  }
  return { manager, open, command,
    isSender: event => Boolean(mailWindow && !mailWindow.isDestroyed() && event.sender === mailWindow.webContents && event.senderFrame === mailWindow.webContents.mainFrame),
    close: () => { if (mailWindow && !mailWindow.isDestroyed()) mailWindow.destroy(); },
  };
}
