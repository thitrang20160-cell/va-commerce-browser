import * as electron from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

export class OverlayHost {
  constructor({ window, viewFactory = options => new electron.WebContentsView(options), onChange = () => {}, onTakeOver = () => {}, getBounds } = {}) {
    this.window = window; this.viewFactory = viewFactory; this.onChange = onChange; this.onTakeOver = onTakeOver;
    this.view = null; this.pending = []; this.current = null; this.ready = null;
    this.getBounds = getBounds;
  }
  available() { return Boolean(this.window?.contentView && !this.window.isDestroyed?.() && electron.WebContentsView); }
  async ensureView() {
    if (this.ready) return this.ready;
    const here = path.dirname(fileURLToPath(import.meta.url));
    this.view = this.viewFactory({ webPreferences: { partition: 'temp:approval_' + randomUUID(),
      preload: path.join(here, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } });
    this.view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    this.view.webContents.on('will-navigate', event => event.preventDefault());
    this.view.setVisible(false);
    this.window.contentView.addChildView(this.view);
    this.ready = this.view.webContents.loadFile(path.join(here, 'ui', 'approval-overlay.html'));
    await this.ready; return this.view;
  }
  async request(details, fallback) {
    if (!this.available()) return typeof fallback === 'function' ? fallback(details) : 'deny';
    try { await this.ensureView(); } catch { this.close(); return typeof fallback === 'function' ? fallback(details) : 'deny'; }
    return new Promise(resolve => {
      const row = { ...details, request_id: randomUUID(), resolve, timer: null };
      row.timer = setTimeout(() => this.finish(row.request_id, 'deny'), 120000);
      this.pending.push(row); this.showNext();
    });
  }
  showNext() {
    if (this.current || !this.pending.length) return;
    this.current = this.pending.shift(); this.raise();
    this.view.webContents.focus();
    this.view.webContents.send('browser-state', this.describe()); this.onChange();
  }
  describe() {
    if (!this.current) return null;
    const { request_id, profile, client, tool, risk_tier, origin, tab_id, locale, theme } = this.current;
    return { request_id, profile: { id: profile.id, name: profile.name, color: profile.color }, client, tool, risk_tier,
      origin, tab_id, locale, theme, waiting_count: this.pending.length };
  }
  owns(event) { return Boolean(this.view && event.sender === this.view.webContents && event.senderFrame === this.view.webContents.mainFrame); }
  command(event, command, payload = {}) {
    if (!this.owns(event)) throw Object.assign(new Error('OVERLAY_SENDER_DENIED'), { code: 'OVERLAY_SENDER_DENIED' });
    if (command === 'overlay-data') return this.describe();
    if (command !== 'overlay-decide' || !this.current || payload.request_id !== this.current.request_id || !['deny','once','temp','takeover'].includes(payload.choice)) {
      throw Object.assign(new Error('OVERLAY_REQUEST_DENIED'), { code: 'OVERLAY_REQUEST_DENIED' });
    }
    this.finish(payload.request_id, payload.choice); return { accepted: true };
  }
  finish(id, choice) {
    if (this.current?.request_id !== id) {
      const index = this.pending.findIndex(row => row.request_id === id);
      if (index >= 0) { const [row] = this.pending.splice(index, 1); clearTimeout(row.timer); row.resolve('deny'); }
      return;
    }
    const row = this.current; this.current = null; clearTimeout(row.timer);
    if (choice === 'takeover' && row.tab_id) this.onTakeOver(row.tab_id);
    this.view?.setVisible(false); row.resolve(choice === 'takeover' ? 'deny' : choice);
    this.onChange(); this.showNext();
  }
  raise() {
    if (!this.current || !this.view || this.window.isDestroyed()) return;
    const [width, height] = this.window.getContentSize();
    const area = this.getBounds?.() || { x: 0, y: 0, width, height };
    const w = Math.max(1, Math.min(590, area.width - 20)), h = Math.max(1, Math.min(370, area.height - 20));
    this.view.setBounds({ x: area.x + Math.max(0, Math.round((area.width - w)/2)), y: area.y + Math.max(0, Math.round((area.height - h)/2)), width: w, height: h });
    this.window.contentView.addChildView(this.view); this.view.setVisible(true);
  }
  close() {
    for (const row of [this.current, ...this.pending].filter(Boolean)) { clearTimeout(row.timer); row.resolve('deny'); }
    this.current = null; this.pending = [];
    if (this.view) { try { this.window.contentView.removeChildView(this.view); this.view.webContents.close(); } catch {} }
    this.view = null; this.ready = null;
  }
}
