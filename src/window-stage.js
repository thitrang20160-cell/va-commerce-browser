import * as electron from 'electron';
import { pathToFileURL } from 'node:url';
import { STAGE_MODES } from './chrome-layout.js';

const fault = code => Object.assign(new Error(code), { code });
// Native bitmap buffers use BGRA byte order. No renderer drawing or dependencies.
export function createProfileBadgeIcon(colorHex, size = 32, images = electron.nativeImage) {
  if (!images?.createFromBuffer) return undefined;
  const hex = /^#[a-f0-9]{6}$/i.test(colorHex) ? colorHex.slice(1) : '4f8ef7';
  const n = Math.round(Math.max(16, Math.min(Number.isFinite(size) ? size : 32, 128)));
  const rgb = [0, 2, 4].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
  const buf = Buffer.alloc(n * n * 4), radius = n * .23;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = Math.max(radius - x - .5, x + .5 - (n - radius), 0);
    const dy = Math.max(radius - y - .5, y + .5 - (n - radius), 0);
    if (dx * dx + dy * dy > radius * radius) continue;
    const inset = n * .25, edge = n * .09;
    const white = x >= inset && x < n - inset && y >= inset && y < n - inset &&
      (x < inset + edge || x >= n - inset - edge || y < inset + edge || y >= n - inset - edge);
    const [r, g, b] = white ? [255, 255, 255] : rgb, offset = (y * n + x) * 4;
    buf[offset] = b; buf[offset + 1] = g; buf[offset + 2] = r; buf[offset + 3] = 255;
  }
  try { const image = images.createFromBuffer(buf, { width: n, height: n }); return image.isEmpty?.() ? undefined : image; }
  catch { return undefined; }
}
export class WindowStage {
  constructor({ mainWindow, availableIds = () => [], getView = () => null, windowFactory = options => new electron.BrowserWindow(options), onChange = () => {}, onReclaim = () => {}, headerFile, preloadFile, getHeaderState = () => null } = {}) {
    this.mainWindow = mainWindow; this.availableIds = availableIds; this.getView = getView; this.windowFactory = windowFactory;
    this.onChange = onChange; this.onReclaim = onReclaim; this.mode = 'single'; this.splitRatio = 0.5;
    this.slotIds = []; this.detachedWindows = new Map(); this.closed = false;
    this.headerFile = headerFile; this.preloadFile = preloadFile; this.getHeaderState = getHeaderState;
  }
  setLayout({ mode = this.mode, slotIds = this.slotIds, splitRatio = this.splitRatio } = {}) {
    if (!STAGE_MODES.includes(mode) || !Array.isArray(slotIds) || slotIds.length > 4 || !Number.isFinite(splitRatio)) throw fault('STAGE_LAYOUT_INVALID');
    const available = this.availableIds();
    if (slotIds.some(id => typeof id !== 'string' || !available.includes(id))) throw fault('SURFACE_NOT_FOUND');
    this.mode = mode; this.splitRatio = Math.max(0.25, Math.min(0.75, splitRatio));
    const count = mode === 'grid' ? 4 : mode.startsWith('split-') ? 2 : 1;
    this.slotIds = [...new Set([...slotIds, ...available])].filter(id => !this.detachedWindows.has(id)).slice(0, count);
    this.onChange(); return this.describe();
  }
  place(id, placement = 'tab') {
    if (!this.availableIds().includes(id)) throw fault('SURFACE_NOT_FOUND');
    if (placement === 'detached') return this.detach(id, this.getView(id));
    if (!['tab', 'split_right', 'split_bottom'].includes(placement)) throw fault('STAGE_PLACEMENT_INVALID');
    if (this.detachedWindows.has(id)) this.reclaim(id);
    const split = placement !== 'tab';
    const previous = this.slotIds.find(value => value !== id) || this.availableIds().find(value => value !== id && !this.detachedWindows.has(value));
    return this.setLayout({ mode: split ? (placement === 'split_right' ? 'split-h' : 'split-v') : 'single', slotIds: split ? [previous, id].filter(Boolean) : [id] });
  }
  detach(id, view = this.getView(id), { title = 'Surface', theme = 'dark', windowIcon } = {}) {
    if (this.detachedWindows.has(id)) { this.detachedWindows.get(id).window.focus?.(); return this.describe(); }
    if (!view || !this.availableIds().includes(id)) throw fault('SURFACE_NOT_FOUND');
    this.mainWindow?.contentView.removeChildView(view);
    const data = this.getHeaderState(id), badgeIcon = createProfileBadgeIcon(data?.profile?.color);
    const window = this.windowFactory({ title, width: 1080, height: 740, frame: false, resizable: true, autoHideMenuBar: true, icon: badgeIcon || windowIcon,
      backgroundColor: theme === 'light' ? '#f3f4f7' : '#0c0d11', webPreferences: { preload: this.preloadFile, sandbox: true, nodeIntegration: false, contextIsolation: true } });
    const row = { id, window, view, headerHeight: this.headerFile ? 36 : 0, badgeIcon }; this.detachedWindows.set(id, row);
    if (process.platform === 'win32' && data?.profile) {
      const safeId = String(data.profile.id).replace(/[^a-z0-9_-]/g, '_');
      try { window.setAppDetails?.({ appId: 'com.vamoon.profile.' + safeId, relaunchDisplayName: 'VaMoon · ' + data.profile.name }); } catch {}
      try { const overlay = createProfileBadgeIcon(data.profile.color, 16); if (overlay) window.setOverlayIcon?.(overlay, data.profile.name); } catch {}
    }
    window.contentView.addChildView(view); view.setVisible(true);
    const resize = () => { if (!window.isDestroyed()) { const [width, height] = window.getContentSize(); row.view.setBounds({ x: 0, y: row.headerHeight, width: Math.max(1, width), height: Math.max(1, height - row.headerHeight) }); } };
    row.resize = resize;
    resize(); window.on('resize', resize);
    window.on('close', event => { if (!this.closed && this.detachedWindows.has(row.id)) { event.preventDefault(); this.reclaim(row.id); } });
    if (this.headerFile && window.webContents) {
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      window.webContents.on('will-navigate', event => event.preventDefault());
      row.ready = window.loadFile(this.headerFile).then(() => { row.loaded = true; this.syncHeaders(); }).catch(() => { this.reclaim(row.id); });
    }
    this.syncHeaders();
    this.slotIds = this.slotIds.filter(value => value !== id); this.onChange(); return this.describe();
  }
  detachedSender(event) {
    return [...this.detachedWindows.values()].find(row => this.headerFile && !row.window.isDestroyed() && row.window.webContents.getURL() === pathToFileURL(this.headerFile).href &&
      event.sender === row.window.webContents && event.senderFrame === row.window.webContents.mainFrame) || null;
  }
  switchDetached(id, nextId) {
    const row = this.detachedWindows.get(id), nextView = this.getView(nextId);
    if (!row || !nextView || !this.availableIds().includes(nextId)) throw fault('SURFACE_NOT_FOUND');
    if (id === nextId) return this.describe();
    if (this.getHeaderState(id)?.profile?.id !== this.getHeaderState(nextId)?.profile?.id) throw fault('Invalid UI sender');
    if (this.detachedWindows.has(nextId)) this.reclaim(nextId);
    row.window.contentView.removeChildView(row.view); row.view.setVisible(false);
    this.mainWindow.contentView.addChildView(row.view); this.onReclaim(id);
    this.mainWindow.contentView.removeChildView(nextView);
    this.detachedWindows.delete(id); row.id = nextId; row.view = nextView; this.detachedWindows.set(nextId, row);
    row.window.contentView.addChildView(nextView); nextView.setVisible(true); row.resize();
    this.slotIds = this.slotIds.filter(value => value !== nextId); this.onChange(); return this.describe();
  }
  syncHeaders() {
    for (const row of this.detachedWindows.values()) {
      if (row.window.isDestroyed()) continue;
      const data = this.getHeaderState(row.id); if (!data) continue;
      const p = data.profile, mode = data.locale === 'en' ? { system: 'System', direct: 'Direct', fixed_servers: 'Fixed proxy' } : { system: '系统', direct: '直连', fixed_servers: '固定代理' };
      row.window.setTitle?.('[' + p.name + ' · ' + (p.country || mode[p.mode] || '') + '] ' + (data.tabs.find(t => t.id === row.id)?.title || data.title || '') + ' — VaMoon');
      if (row.loaded) row.window.webContents.send('detached-state', { ...data, tab_id: row.id });
    }
  }
  reclaim(id) {
    const row = this.detachedWindows.get(id); if (!row) return this.describe();
    this.detachedWindows.delete(id);
    if (!row.window.isDestroyed()) row.window.contentView.removeChildView(row.view);
    if (!this.mainWindow?.isDestroyed()) this.mainWindow.contentView.addChildView(row.view);
    if (!row.window.isDestroyed()) row.window.destroy();
    this.slotIds = [id, ...this.slotIds.filter(value => value !== id)].slice(0, 4);
    if (!this.closed) { this.onReclaim(id); this.onChange(); } return this.describe();
  }
  remove(id) { if (this.detachedWindows.has(id)) this.reclaim(id); this.slotIds = this.slotIds.filter(value => value !== id); }
  applyMainLayout(mainWindow, bounds, allViews, renderingIds = new Set(), eligibleIds = null) {
    const available = this.availableIds().filter(id => allViews.has(id) && !this.detachedWindows.has(id) && (!eligibleIds || eligibleIds.has(id)));
    this.slotIds = [...new Set([...this.slotIds.filter(id => available.includes(id)), ...available])].slice(0, Math.max(1, bounds.slots.length));
    for (const [id, view] of allViews) {
      if (this.detachedWindows.has(id)) continue;
      const index = this.slotIds.indexOf(id), slot = bounds.slots[index];
      const visible = this.mode !== 'overview' && (Boolean(slot) || renderingIds.has(id));
      view.setBounds(slot || bounds.page); view.setVisible(visible);
      if (visible && !slot) mainWindow.contentView.addChildView(view);
    }
    // Background capture views stay behind the visible tile that covers them.
    if (this.mode !== 'overview') for (const id of this.slotIds.slice(0, bounds.slots.length)) {
      const view = allViews.get(id); if (view && !this.detachedWindows.has(id)) mainWindow.contentView.addChildView(view);
    }
  }
  describe() { return { mode: this.mode, split_ratio: this.splitRatio, slot_ids: [...this.slotIds], detached_ids: [...this.detachedWindows.keys()] }; }
  close() { this.closed = true; for (const id of [...this.detachedWindows.keys()]) this.reclaim(id); }
}
