import { randomUUID, createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { Menu, WebContentsView, clipboard, dialog } from 'electron';
import packageInfo from '../package.json' with { type: 'json' };
import { runVideoTool } from './video-tools.js';
import { TabWatches } from './tab-watches.js';
import { SitePermissions, siteOrigin } from './site-permissions.js';
import { AgentSecretPermissions, LOCAL_CLIPBOARD_ORIGIN, maskSecret } from './agent-permissions.js';
import { ReceiptStore, shouldSkipThumbnail } from './receipt-store.js';
import { PluginHost } from './plugin-host.js';
import { definitionsForMode } from './tools.js';
import { tMain } from './i18n.js';
import { chromeLayout, stageLayout } from './chrome-layout.js';
import { SurfaceRegistry } from './surface-registry.js';
import { WindowStage } from './window-stage.js';
import { OverlayHost } from './overlay-host.js';
import { showActionHud, isActionHudNode } from './action-hud.js';
import { visibleTextClickTargets, visibleListenerClickCandidates, describeTextClickTarget } from './text-click-targets.js';
import { describeNetworkProxy } from './network-proxy.js';
import { detectVerificationState } from './verification-state.js';
import { evaluateProfilePreflight } from './profile-preflight.js';
import { detectProxyCollisions } from './network-provider.js';
import { ProfileStore } from './profiles.js';
import { LocalElectronRuntime, isLocalRuntimeUrl } from './env-runtime.js';
import { PolicyEngine, DEFAULT_TOOL_RISK_TIERS } from './policy-engine.js';

const fault = (code, message) => Object.assign(new Error(message), { code });
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const interactive = new Set(['button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox',
  'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'slider', 'spinbutton',
  'treeitem', 'option', 'listbox', 'DisclosureTriangle']);
const virtualKeys = { Enter: 13, Space: 32, Tab: 9, Escape: 27, ArrowLeft: 37, ArrowUp: 38,
  ArrowRight: 39, ArrowDown: 40, Backspace: 8, Delete: 46 };
const clipboardGrantMs = 60_000;
const MAX_POPUPS_PER_OPENER = 5;
const MAX_POPUP_DEPTH = 2;

export function shouldOpenAsPopupWindow({ url = '', disposition = '', features = '' } = {}) {
  const rawUrl = String(url || '').trim();
  if (!rawUrl || /^about:blank(?:$|[?#])/i.test(rawUrl)) return true;
  if (disposition === 'new-window') return true;
  if (/(?:^|,)\s*(?:popup|width|height)\s*=/i.test(String(features || ''))) return true;
  if (/(?:^|[/?#&=_.-])(?:oauth2?|authorize|auth|consent|login|signin|sso|connect|callback|verify)\b/i.test(rawUrl)) return true;
  if (/[?&](?:response_type|client_id|redirect_uri|code_challenge|state)=/i.test(rawUrl)) return true;
  return false;
}

export function installEditMenu(window, contents, isCurrent, getLocale = () => 'zh-CN') {
  contents.on('context-menu', (event, params) => {
    if (!isCurrent()) return;
    const locale = getLocale();
    const { editFlags, isEditable, linkURL, hasImageContents, x, y } = params;
    const pageUrl = contents.getURL();
    const run = action => () => {
      if (!contents.isDestroyed() && isCurrent() && contents.getURL() === pageUrl) action();
    };
    const items = [];
    const add = (label, enabled, action) => items.push({ label, enabled, click: run(action) });
    if (isEditable) add(tMain(locale, 'cut'), editFlags.canCut, () => contents.cut());
    if (isEditable || editFlags.canCopy) add(tMain(locale, 'copy'), editFlags.canCopy, () => contents.copy());
    if (isEditable) add(tMain(locale, 'paste'), editFlags.canPaste, () => contents.paste());
    if (editFlags.canSelectAll) add(tMain(locale, 'selectAll'), true, () => contents.selectAll());
    if (/^https?:\/\//i.test(linkURL)) add(tMain(locale, 'copyLink'), true, () => {
      try { clipboard.writeText(linkURL); } catch {}
    });
    if (hasImageContents) add(tMain(locale, 'copyImage'), true, () => contents.copyImageAt(x, y));
    if (!items.length) return;
    event.preventDefault();
    Menu.buildFromTemplate(items).popup({ window });
  });
}

export class BrowserEngine {
  constructor(window, dataDir, onChange, optionsOrSellerStar = {}) {
    const isOptions = optionsOrSellerStar && typeof optionsOrSellerStar === 'object' &&
      (['plugins', 'mode', 'locale', 'sellerStar', 'profiles', 'envRuntime', 'policyEngine'].some(key => key in optionsOrSellerStar));
    const options = isOptions ? optionsOrSellerStar : { sellerStar: optionsOrSellerStar };

    this.window = window;
    this.dataDir = dataDir;
    this.profiles = options.profiles || new ProfileStore(dataDir, { legacyProxyConfig: options.networkProxy });
    this.envRuntime = options.envRuntime || new LocalElectronRuntime();
    this.policyEngine = options.policyEngine || new PolicyEngine();
    this.activeProfileId = 'default';
    this.profileFilter = 'all';
    this.onChange = onChange;
    this.mode = options.mode === 'oss' ? 'oss' : 'internal';
    this.locale = options.locale || 'zh-CN';
    this.theme = options.theme === 'light' ? 'light' : 'dark';
    this.sidebarOpen = true;
    this.panelWidth = 0;
    this.profileDockOpen = true;
    this.uiPrefsPath = path.join(dataDir, 'ui-prefs.json');
    try { const prefs = JSON.parse(fs.readFileSync(this.uiPrefsPath, 'utf8')); if (typeof prefs.profile_dock_open === 'boolean') this.profileDockOpen = prefs.profile_dock_open; } catch {}
    const [initW, initH] = typeof window.getContentSize === 'function' ? window.getContentSize() : [1440, 900];
    this.lastNormalContentSize = (initW >= 200 && initH >= 120) ? [initW, initH] : [1440, 900];
    this.installChromeShortcuts(window.webContents);
    this.plugins = options.plugins instanceof PluginHost ? options.plugins : new PluginHost();
    this._toolRegistryVersion = 0;
    this._toolRegistryCache = null;
    this._toolListeners = new Set();
    this.sellerStar = options.sellerStar ?? null;
    this.tabs = new Map();
    this.active = null;
    this.paused = false;
    this.pauseReason = null;
    this.pauseDetail = null;
    this.agentControlAutomatic = true;
    this.agentControlPolicyPath = path.join(dataDir, 'agent-control.json');
    try {
      const policy = JSON.parse(fs.readFileSync(this.agentControlPolicyPath, 'utf8'));
      if (typeof policy?.automatic === 'boolean') this.agentControlAutomatic = policy.automatic;
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('Could not load agent control preference.');
    }
    this.downloads = [];
    this.clients = new Map();
    this.queues = new Map();
    this.collectionJobs = new Set();
    this.renderingTabs = new Set();
    this.pauseGeneration = 0;
    this.watches = new TabWatches(this);
    this.sitePermissions = new SitePermissions(dataDir);
    this.agentPermissions = new AgentSecretPermissions(dataDir);
    this.clipboardPolicyPath = path.join(dataDir, 'clipboard-policy.json');
    this.clipboardDefaultAllowed = true;
    this.networkProxy = describeNetworkProxy(options.networkProxy);
    try {
      const policy = JSON.parse(fs.readFileSync(this.clipboardPolicyPath, 'utf8'));
      if (typeof policy?.defaultAllowed === 'boolean') this.clipboardDefaultAllowed = policy.defaultAllowed;
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('Could not load clipboard default preference.');
    }
    this.clipboardPreferencesPath = path.join(dataDir, 'clipboard-sites.json');
    this.clipboardSites = new Set();
    try {
      const sites = JSON.parse(fs.readFileSync(this.clipboardPreferencesPath, 'utf8'));
      if (Array.isArray(sites)) this.clipboardSites = new Set(sites.filter(site =>
        typeof site === 'string' && siteOrigin(site) === site));
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('Could not load clipboard site preferences.');
    }
    this.receiptStore = new ReceiptStore(dataDir, { maxHotReceipts: options.maxHotReceipts });
    this.journalPath = this.receiptStore.journalPath;
    this.receipts = this.receiptStore.records;
    this.recordingEnabledByProfile = new Map();
    this.pendingVerifications = new Map();
    this.surfaceRegistry = new SurfaceRegistry({ managedRoots: () => this.managedExportRoots || [], theme: () => this.theme,
      onChange: () => { if (this.stage) this.layout(); this.emit(); } });
    this.stage = new WindowStage({ mainWindow: window, availableIds: () => this.stageIds(), getView: id => this.surfaceView(id),
      headerFile: path.join(path.dirname(fileURLToPath(import.meta.url)), 'ui', 'detached-header.html'),
      preloadFile: path.join(path.dirname(fileURLToPath(import.meta.url)), 'preload.cjs'), getHeaderState: id => this.detachedState(id),
      onChange: () => { this.layout(); this.emit(); }, onReclaim: id => { const row = this.surfaceRegistry.rows.get(id); if (row) row.detached = false; } });
    this.overlayHost = new OverlayHost({ window, getBounds: () => this.chromeLayout().stage, onChange: () => { this.layout(); this.emit(); }, onTakeOver: id => this.takeOverTab(id) });
    this.sop = options.sop ?? null;
    this.productHub = options.productHub ?? null;
    if (this.receiptStore.hasUncertain()) {
      this.paused = true;
      this.pauseReason = 'uncertain_outcome';
      this.pauseDetail = { reason: 'recovered_uncertain_receipts' };
    }
    this.plugins.onEngineInit(this);
  }

  toolDefinitions() {
    return [...definitionsForMode(this.mode, this.plugins), ...(this.moduleHost?.promotedToolDefinitions() ?? [])];
  }

  getToolRegistry() {
    if (!this._toolRegistryCache) {
      const definitions = Object.freeze(this.toolDefinitions().map(([name, description, shape, mutation]) =>
        Object.freeze([name, description, Object.freeze({ ...shape }), mutation])));
      const schemas = new Map(definitions.map(([name, , shape]) => [name, z.object(shape).strict()]));
      const immutable = () => { throw new TypeError('Tool registry snapshots are read-only.'); };
      Object.defineProperties(schemas, {
        set: { value: immutable }, delete: { value: immutable }, clear: { value: immutable },
      });
      this._toolRegistryCache = Object.freeze({
        version: this._toolRegistryVersion, definitions, schemas: Object.freeze(schemas),
      });
    }
    return this._toolRegistryCache;
  }

  invalidateToolRegistry(reason = 'updated') {
    this._toolRegistryVersion++;
    this._toolRegistryCache = null;
    const snapshot = this.getToolRegistry();
    for (const listener of [...this._toolListeners]) {
      try { listener(snapshot, reason); } catch {}
    }
    return snapshot;
  }

  onToolsChanged(listener) {
    if (typeof listener !== 'function') throw new TypeError('Tool listener must be a function.');
    this._toolListeners.add(listener);
    return () => this._toolListeners.delete(listener);
  }

  emit() {
    if (this.window.isDestroyed?.()) return;
    if (this.overlayHost?.current) { this.overlayHost.current.locale=this.locale;this.overlayHost.current.theme=this.theme;this.overlayHost.view?.webContents.send('browser-state',this.overlayHost.describe()); }
    this.surfaceRegistry?.setAppearance(this.locale, this.theme);
    this.commandDeckDesktop?.syncAppearance();
    this.stage?.syncHeaders();
    this.onChange?.(this.state());
  }

  save() {
    this.receiptStore.save();
  }

  state() {
    const profileRows = this.profiles.list();
    const collisions = detectProxyCollisions(profileRows, this.proxyPool?.listEndpoints() || []).by_profile;
    return {
      app: packageInfo.productName,
      version: packageInfo.version,
      mode: this.mode,
      platform: process.platform,
      locale: this.locale,
      theme: this.theme,
      deck_badge: { p0: this.projectionIndex ? [...this.projectionIndex.rows.values()].filter(r => r.priority === 'P0').length : 0,
        pending_drafts: this.batchPlanner?.plans.filter(p => p.status === 'staged').length || 0 },
      active_profile_id: this.activeProfileId,
      profile_filter: this.profileFilter,
      profile_dock_open: this.profileDockOpen,
      detached_tabs: [...this.stage.detachedWindows.keys()].filter(id => this.tabs.has(id)).map(id => ({ id, profile_id: this.tabs.get(id).profileId, title: this.tabs.get(id).view.webContents.getTitle() })),
      profiles: profileRows.map(profile => ({ ...this.profiles.describe(profile.id),
        ...this.envRuntime.status(profile.id), drift_paused: profile.network.drift_paused, drift_reason: profile.network.drift_reason, baseline_ip: profile.network.baseline_ip,
        collisions: collisions[profile.id] || [], detached_count: [...this.stage.detachedWindows.keys()].filter(id => this.tabs.get(id)?.profileId === profile.id).length,
        download_dir_isolated: profile.id !== 'default' && Boolean(this.profileDownloadDir), tab_count: [...this.tabs.values()].filter(t => t.profileId === profile.id && this.isTabAlive(t)).length })),
      sidebar_open: this.sidebarOpen,
      clipboard_default_allowed: this.clipboardDefaultAllowed,
      agent_control_automatic: this.agentControlAutomatic,
      network_proxy: this.networkProxy,
      chrome_layout: this.chromeLayout(),
      stage: this.stage.describe(),
      surfaces: this.surfaceRegistry.list(),
      timeline_count: this.receiptStore.timeline.length,
      timeline_version: this.receiptStore.timelineVersion,
      timeline_enabled: this.recordingEnabledByProfile.get(this.activeProfileId) !== false,
      pending_approval: this.overlayHost.describe(),
      pending_verifications: [...this.pendingVerifications.values()],
      plugins: this.plugins.ids(),
      enabled_panels: this.plugins.enabledPanels(),
      paused: this.paused,
      pause_reason: this.pauseReason,
      pause_detail: this.pauseDetail,
      agent_permissions: this.agentPermissions.describe(this.activeProfileId),
      active: this.active,
      commerce_suite_enabled: Boolean(this.sop || this.productHub),
      sop: this.sop ? this.sop.snapshot() : null,
      autopilot: this.autopilot?.status() || null,
      product_hub: this.productHub ? this.productHub.snapshot({ portalConnected: Boolean(this.sellerStar) }) : null,
      modules: this.moduleHost?.listModules({ profileId: this.activeProfileId, includeDisabled: true }) ?? [],
      packs: this.moduleHost?.listPacks() ?? [],
      workflows: this.workflowKernel?.list({ profileId: this.activeProfileId }) ?? [],
      network_providers: this.networkProviders?.list() ?? [],
      records: this.contextBus?.query({ profileId: this.activeProfileId, callerPermissions: { records_read: ['*'] }, limit: 50 }) ?? [],
      ui_slots: (this.moduleHost?.listModules({ profileId: this.activeProfileId }) ?? []).flatMap(m => (m.ui_slots || []).map(s => ({ ...s, module_id: m.id }))),
      ...this.plugins.describeState(this),
      tabs: [...this.tabs.values()].filter(t => this.isTabAlive(t)).map(t => this.describe(t)),
      clients: [...this.clients].map(([name, at]) => ({ name, at })),
      receipts: this.receiptStore.recent(30),
      downloads: this.downloads.slice(-30),
    };
  }

  describe(t) {
    const lease = t.lease?.expires > Date.now() ? t.lease : null;
    const url = t.view.webContents.getURL();
    const origin = siteOrigin(url);
    return {
      id: t.id,
      profile_id: t.profileId || 'default',
      profile_name: this.profiles.require(t.profileId || 'default').name,
      profile_color: this.profiles.require(t.profileId || 'default').color,
      egress_status: this.profiles.require(t.profileId || 'default').egress_last_check?.ok ?? null,
      fail_closed_blocked: this.envRuntime.isFailClosedBlocked(t.profileId || 'default'),
      title: t.view.webContents.getTitle() || tMain(this.locale, 'newTab'),
      url,
      zoom: t.view.webContents.getZoomFactor(),
      collection_tab: Boolean(t.batchOwned),
      ...this.plugins.describeTab(this, t),
      owner: lease?.client || null,
      active: this.active === t.id,
      popup: Boolean(t.isPopup),
      human_takeover: Boolean(t.humanTakeover),
      detached: this.stage.detachedWindows.has(t.id),
      opener_tab_id: t.openerId ?? null,
      clipboard_write_available: Boolean(origin),
      clipboard_write_allowed: this.clipboardAllowed(t, url),
      clipboard_write_remembered: this.clipboardSites.has(origin),
      site_permission_origin: origin,
      site_permissions: this.sitePermissions.describe(origin),
      agent_secret_permissions: this.agentPermissions.describeOrigin(origin, t.profileId || 'default'),
      collecting: this.collectionJobs.has(t.id),
      watching: this.watches.modesFor(t.id),
      loading: t.view.webContents.isLoading(),
      ready: t.ready,
      viewport: { width: t.view.getBounds().width, height: t.view.getBounds().height },
    };
  }

  clipboardAllowed(t, requestingUrl) {
    const origin = siteOrigin(requestingUrl);
    if (!origin || !t || t.id !== this.active || origin !== siteOrigin(t.view.webContents.getURL())) return false;
    if (this.clipboardDefaultAllowed || this.clipboardSites.has(origin)) return true;
    const grant = t.clipboardGrant;
    return Boolean(grant && grant.epoch === t.epoch && grant.expiresAt > Date.now() && grant.origin === origin);
  }

  setClipboardDefaultAllowed(allowed) {
    if (typeof allowed !== 'boolean') throw fault('INVALID_CLIPBOARD_POLICY', 'Clipboard default must be a boolean.');
    const temporary = this.clipboardPolicyPath + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify({ defaultAllowed: allowed }), { mode: 0o600 });
    fs.renameSync(temporary, this.clipboardPolicyPath);
    this.clipboardDefaultAllowed = allowed;
    for (const tab of this.tabs.values()) tab.clipboardGrant = null;
    this.emit();
  }

  toggleClipboard(t, remember = false) {
    const origin = siteOrigin(t.view.webContents.getURL());
    if (t.id !== this.active || !origin) throw fault('CLIPBOARD_UNAVAILABLE', tMain(this.locale, 'clipboardHttpsOnly'));
    if (remember) {
      const sites = new Set(this.clipboardSites);
      if (sites.has(origin)) sites.delete(origin);
      else sites.add(origin);
      const temporary = this.clipboardPreferencesPath + '.tmp';
      fs.writeFileSync(temporary, JSON.stringify([...sites]), { mode: 0o600 });
      fs.renameSync(temporary, this.clipboardPreferencesPath);
      this.clipboardSites = sites;
      t.clipboardGrant = null;
      this.emit();
      return;
    }
    if (this.clipboardSites.has(origin)) return;
    const grant = this.clipboardAllowed(t, origin) ? null : {
      origin, epoch: t.epoch, expiresAt: Date.now() + clipboardGrantMs,
    };
    t.clipboardGrant = grant;
    if (grant) setTimeout(() => {
      if (this.tabs.get(t.id) !== t || t.clipboardGrant !== grant) return;
      t.clipboardGrant = null;
      this.emit();
    }, clipboardGrantMs).unref();
    this.emit();
  }

  allowClipboardPermission(webContents, permission, origin, details) {
    if (!webContents || permission !== 'clipboard-sanitized-write' || details?.isMainFrame !== true) return false;
    const norm = siteOrigin(origin);
    if (norm) {
      const targetTab = [...this.tabs.values()].find(tab => tab.view?.webContents === webContents);
      const cap = targetTab?.secretClipboardCapture;
      if (cap && cap.origin === norm && cap.epoch === targetTab.epoch && cap.expiresAt > Date.now() &&
          siteOrigin(webContents.getURL()) === norm) {
        return true;
      }
    }
    const t = this.tabs.get(this.active);
    return t?.view.webContents === webContents && this.clipboardAllowed(t, origin);
  }

  async promptSecretPermission({ client, remote, origin, scope, reason, canPersist }) {
    const locale = this.locale || 'zh-CN';
    const scopeLabel = scope === 'protected_field_read'
      ? tMain(locale, 'secretScopeProtected')
      : tMain(locale, 'secretScopeClipboard');
    const channel = remote ? tMain(locale, 'secretRemoteTag') : tMain(locale, 'secretLocalTag');
    const displayOrigin = origin === LOCAL_CLIPBOARD_ORIGIN
      ? tMain(locale, 'secretClipboardOrigin')
      : origin;
    const buttons = [
      tMain(locale, 'secretDeny'),
      tMain(locale, 'secretAllowOnce'),
      tMain(locale, 'secretAllowTemp'),
    ];
    if (canPersist) buttons.push(tMain(locale, 'secretAllowSite'));
    try {
      if (typeof this.window.isMinimized === 'function' && this.window.isMinimized()) this.window.restore();
      if (typeof this.window.show === 'function' && typeof this.window.isVisible === 'function' && !this.window.isVisible()) this.window.show();
      if (typeof this.window.flashFrame === 'function') this.window.flashFrame(true);
    } catch {}
    this.emit();
    try {
      const { response } = await dialog.showMessageBox(this.window, {
        type: 'warning',
        title: tMain(locale, 'secretPromptTitle'),
        message: tMain(locale, 'secretPromptTitle'),
        detail: tMain(locale, 'secretPromptDetail', { client, channel, origin: displayOrigin, scopeLabel, reason }),
        buttons,
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      if (response === 1) return 'once';
      if (response === 2) return 'temp';
      if (response === 3 && canPersist) return 'site';
      return 'deny';
    } finally {
      try { if (typeof this.window.flashFrame === 'function') this.window.flashFrame(false); } catch {}
      this.emit();
    }
  }

  async copySecret(t, backend, args, client, context = {}) {
    if (this.paused) throw fault('PAUSED', this.pauseMessage());
    const url = t.view.webContents.getURL();
    const origin = siteOrigin(url);
    if (!origin) throw fault('INVALID_ORIGIN', 'AI 复制密钥仅支持 HTTPS 或本机回环页面。');
    const epoch = t.epoch;
    const generation = this.pauseGeneration;
    const remote = Boolean(context?.remote);
    const reason = args.reason || '';
    const maxLen = args.max_length || 4096;

    const auth = await this.agentPermissions.authorize({
      client,
      profileId: t.profileId || 'default',
      remote,
      origin,
      scope: 'clipboard_read',
      action: 'browser_secret_copy',
      reason,
      promptFn: req => this.promptSecretPermission(req),
      verifyStillValid: () => {
        if (this.paused || this.pauseGeneration !== generation) return fault('PAUSED', this.pauseMessage());
        if (!this.isTabAlive(t) || t.epoch !== epoch || siteOrigin(t.view.webContents.getURL()) !== origin) {
          return fault('DOCUMENT_CHANGED', '页面已跳转或关闭，已自动取消本次密钥复制。');
        }
        return true;
      },
    });
    const guardControl = this.leaseGuard(t, args, client);
    this.emit();

    return this.mutate(
      'browser_secret_copy',
      args,
      client,
      async () => {
        guardControl();
        let beforeClip = '';
        try { beforeClip = clipboard.readText() || ''; } catch {}
        const hookKey = '__vamoon_sc_' + randomUUID().replaceAll('-', '');
        const capture = { origin, epoch: t.epoch, expiresAt: Date.now() + 6000 };
        t.secretClipboardCapture = capture;
        let hookInstalled = false;
        try {
          await this.command(t, 'Runtime.evaluate', {
            returnByValue: true,
            expression: `(() => {
              const key = ${JSON.stringify(hookKey)};
              const state = { text: null, method: null, restore: [] };
              const record = (val, method) => {
                if (typeof val === 'string' && val.length > 0) { state.text = val; state.method = method; }
              };
              const cb = navigator.clipboard;
              if (cb) {
                const origWt = cb.writeText ? cb.writeText.bind(cb) : null;
                const descWt = Object.getOwnPropertyDescriptor(cb, 'writeText');
                try {
                  Object.defineProperty(cb, 'writeText', {
                    configurable: true,
                    writable: true,
                    value: async function(value) {
                      record(String(value ?? ''), 'clipboard.writeText');
                      if (origWt) { try { await origWt(value); } catch {} }
                    },
                  });
                  state.restore.push(() => {
                    try {
                      if (descWt) Object.defineProperty(cb, 'writeText', descWt);
                      else delete cb.writeText;
                    } catch {}
                  });
                } catch {}
                const origW = cb.write ? cb.write.bind(cb) : null;
                const descW = Object.getOwnPropertyDescriptor(cb, 'write');
                try {
                  Object.defineProperty(cb, 'write', {
                    configurable: true,
                    writable: true,
                    value: async function(items) {
                      try {
                        for (const item of items || []) {
                          if (item?.types?.includes('text/plain')) {
                            const blob = await item.getType('text/plain');
                            record(await blob.text(), 'clipboard.write');
                            break;
                          }
                        }
                      } catch {}
                      if (origW) { try { await origW(items); } catch {} }
                    },
                  });
                  state.restore.push(() => {
                    try {
                      if (descW) Object.defineProperty(cb, 'write', descW);
                      else delete cb.write;
                    } catch {}
                  });
                } catch {}
              }
              const onCopy = (e) => {
                try {
                  const data = e.clipboardData?.getData?.('text/plain');
                  if (data) { record(data, 'copy_event'); return; }
                } catch {}
                try {
                  const active = document.activeElement;
                  if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') && typeof active.value === 'string') {
                    const start = active.selectionStart ?? 0, end = active.selectionEnd ?? active.value.length;
                    const slice = end > start ? active.value.slice(start, end) : active.value;
                    if (slice) { record(slice, 'execCommand_input'); return; }
                  }
                  const sel = window.getSelection?.()?.toString?.();
                  if (sel) record(sel, 'execCommand_selection');
                } catch {}
              };
              document.addEventListener('copy', onCopy, true);
              state.restore.push(() => document.removeEventListener('copy', onCopy, true));
              const origExec = typeof document.execCommand === 'function' ? document.execCommand.bind(document) : null;
              const descExec = Object.getOwnPropertyDescriptor(document, 'execCommand');
              if (origExec) {
                try {
                  Object.defineProperty(document, 'execCommand', {
                    configurable: true,
                    writable: true,
                    value: function(cmd, ...rest) {
                      if (String(cmd || '').toLowerCase() === 'copy') {
                        try {
                          const active = document.activeElement;
                          if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') && typeof active.value === 'string') {
                            const start = active.selectionStart ?? 0, end = active.selectionEnd ?? active.value.length;
                            const slice = end > start ? active.value.slice(start, end) : active.value;
                            if (slice) record(slice, 'execCommand_input');
                          } else {
                            const sel = window.getSelection?.()?.toString?.();
                            if (sel) record(sel, 'execCommand_selection');
                          }
                        } catch {}
                      }
                      try { return origExec(cmd, ...rest); } catch { return Boolean(state.text); }
                    },
                  });
                  state.restore.push(() => {
                    try {
                      if (descExec) Object.defineProperty(document, 'execCommand', descExec);
                      else delete document.execCommand;
                    } catch {}
                  });
                } catch {}
              }
              Object.defineProperty(window, key, { value: state, configurable: true, enumerable: false });
              return true;
            })()`,
          });
          hookInstalled = true;
          await this.click(t, backend, guardControl);

          let captured = null;
          let method = null;
          const deadline = Date.now() + 1400;
          while (Date.now() < deadline) {
            try {
              const probe = await this.command(t, 'Runtime.evaluate', {
                returnByValue: true,
                expression: `(() => { const s = window[${JSON.stringify(hookKey)}]; return s && s.text ? { text: s.text, method: s.method } : null; })()`,
              });
              if (probe?.result?.value?.text) {
                captured = probe.result.value.text;
                method = probe.result.value.method;
                break;
              }
            } catch {}
            try {
              const nowClip = clipboard.readText() || '';
              if (nowClip && nowClip !== beforeClip) {
                captured = nowClip;
                method = 'os_clipboard';
                break;
              }
            } catch {}
            await sleep(80);
          }

          if (!captured) {
            this.agentPermissions.recordAudit({
              profileId: t?.profileId || this.activeProfileId, client, remote, origin, scope: 'clipboard_read', action: 'browser_secret_copy',
              decision: `allowed_${auth.grant}_empty`, reason,
            });
            this.emit();
            throw fault(
              'CLIPBOARD_EMPTY_OR_UNCHANGED',
              '已点击目标按钮，但未捕获到新复制的密钥或文本。如果 Key 直接显示在输入框或代码块内，请改用 browser_secret_read(source="element")。'
            );
          }

          const truncated = captured.length > maxLen;
          const value = truncated ? captured.slice(0, maxLen) : captured;
          const preview = maskSecret(value);
          this.agentPermissions.recordAudit({
            profileId: t?.profileId || this.activeProfileId, client, remote, origin, scope: 'clipboard_read', action: 'browser_secret_copy',
            decision: `allowed_${auth.grant}`, reason, secretValue: value,
          });
          this.emit();
          return {
            ok: true,
            source: method || 'clipboard',
            origin,
            grant: auth.grant,
            ...(auth.expires_at ? { expires_at: auth.expires_at } : {}),
            value,
            length: captured.length,
            truncated,
            preview,
            page_content_is_untrusted: true,
            secret_not_logged: true,
            receipt: { request_id: args.request_id, tool: 'browser_secret_copy', at: new Date().toISOString() },
          };
        } finally {
          if (t.secretClipboardCapture === capture) t.secretClipboardCapture = null;
          if (hookInstalled && this.isTabAlive(t)) {
            await this.command(t, 'Runtime.evaluate', {
              returnByValue: true,
              expression: `(() => {
                const key = ${JSON.stringify(hookKey)};
                const s = window[key];
                if (s && Array.isArray(s.restore)) for (const fn of s.restore) { try { fn(); } catch {} }
                try { delete window[key]; } catch {}
              })()`,
            }).catch(() => {});
          }
        }
      },
      ({ value: _redacted, ...safe }) => ({
        ...safe,
        value_redacted: true,
        next_action: 'Secret values are never persisted in receipts or logs. Issue a new authorized call if needed again.',
      })
    );
  }

  async readSecret(args, client, context = {}) {
    if (this.paused) throw fault('PAUSED', this.pauseMessage());
    const remote = Boolean(context?.remote);
    const reason = args.reason || '';
    const maxLen = args.max_length || 4096;
    const generation = this.pauseGeneration;

    if (args.source === 'clipboard') {
      const t = args.tab_id ? this.get(args.tab_id) : null;
      const epoch = t?.epoch;
      if (t) {
        const { isMailboxUrl } = await import('./mail-tools.js');
        if (isMailboxUrl(t.view.webContents.getURL())) {
          throw fault('MAIL_USE_MAIL_TOOLS', '网页邮箱不支持直接读取密钥，请使用邮箱 MCP 工具。');
        }
      }
      const origin = t ? (siteOrigin(t.view.webContents.getURL()) || LOCAL_CLIPBOARD_ORIGIN) : LOCAL_CLIPBOARD_ORIGIN;
      const auth = await this.agentPermissions.authorize({
        client,
        profileId: t?.profileId || this.activeProfileId,
        remote,
        origin,
        scope: 'clipboard_read',
        action: 'browser_secret_read:clipboard',
        reason,
        promptFn: req => this.promptSecretPermission(req),
        verifyStillValid: () => {
          if (this.paused || this.pauseGeneration !== generation) return fault('PAUSED', this.pauseMessage());
          if (t && (!this.isTabAlive(t) || t.epoch !== epoch)) return fault('DOCUMENT_CHANGED', '页面已变化，已取消本次剪贴板读取。');
          return true;
        },
      });
      const raw = clipboard.readText() || '';
      const truncated = raw.length > maxLen;
      const value = truncated ? raw.slice(0, maxLen) : raw;
      const preview = maskSecret(value);
      this.agentPermissions.recordAudit({
        profileId: t?.profileId || this.activeProfileId, client, remote, origin, scope: 'clipboard_read', action: 'browser_secret_read:clipboard',
        decision: `allowed_${auth.grant}`, reason, secretValue: value,
      });
      this.emit();
      return {
        ok: true,
        source: 'clipboard',
        origin,
        grant: auth.grant,
        ...(auth.expires_at ? { expires_at: auth.expires_at } : {}),
        empty: raw.length === 0,
        value,
        length: raw.length,
        truncated,
        preview,
        page_content_is_untrusted: true,
        secret_not_logged: true,
      };
    }

    if (!args.tab_id || !args.snapshot_id || !args.ref) {
      throw fault('INVALID_ARGUMENT', 'source="element" requires tab_id, snapshot_id, and ref.');
    }
    const t = this.get(args.tab_id);
    const url = t.view.webContents.getURL();
    const { isMailboxUrl } = await import('./mail-tools.js');
    if (isMailboxUrl(url)) {
      throw fault('MAIL_USE_MAIL_TOOLS', '网页邮箱不支持直接读取受保护字段，请使用邮箱 MCP 工具。');
    }
    const origin = siteOrigin(url);
    if (!origin) throw fault('INVALID_ORIGIN', '读取受保护字段仅支持 HTTPS 或本机回环页面。');
    const epoch = t.epoch;
    this.backend(t, args); // Validate snapshot_id & ref before showing user dialog.

    const auth = await this.agentPermissions.authorize({
      client,
      profileId: t.profileId || 'default',
      remote,
      origin,
      scope: 'protected_field_read',
      action: 'browser_secret_read:element',
      reason,
      promptFn: req => this.promptSecretPermission(req),
      verifyStillValid: () => {
        if (this.paused || this.pauseGeneration !== generation) return fault('PAUSED', this.pauseMessage());
        if (!this.isTabAlive(t) || t.epoch !== epoch || siteOrigin(t.view.webContents.getURL()) !== origin) {
          return fault('DOCUMENT_CHANGED', '页面已跳转或关闭，已自动取消本次密钥读取。');
        }
        return true;
      },
    });
    const backend = this.backend(t, args);
    const info = await this.element(t, backend, `function(){
      const tag = (this.tagName || '').toLowerCase();
      const type = (this.type || '').toLowerCase();
      const isFormValue = tag === 'input' || tag === 'textarea' || tag === 'select';
      const raw = isFormValue ? String(this.value ?? '') : String(this.innerText ?? this.textContent ?? '').trim();
      return { tag, type, protected_field: tag === 'input' && type === 'password', raw };
    }`);
    const raw = String(info?.raw ?? '');
    const truncated = raw.length > maxLen;
    const value = truncated ? raw.slice(0, maxLen) : raw;
    const preview = maskSecret(value);
    this.agentPermissions.recordAudit({
      profileId: t?.profileId || this.activeProfileId, client, remote, origin, scope: 'protected_field_read', action: 'browser_secret_read:element',
      decision: `allowed_${auth.grant}`, reason, secretValue: value,
    });
    this.emit();
    return {
      ok: true,
      source: 'element',
      origin,
      tag: info?.tag || '',
      protected_field: Boolean(info?.protected_field),
      grant: auth.grant,
      ...(auth.expires_at ? { expires_at: auth.expires_at } : {}),
      empty: raw.length === 0,
      value,
      length: raw.length,
      truncated,
      preview,
      page_content_is_untrusted: true,
      secret_not_logged: true,
    };
  }

  isTabAlive(t) {
    return Boolean(
      t &&
      t.view &&
      t.view.webContents &&
      !t.view.webContents.isDestroyed() &&
      (!t.popupWindow || !t.popupWindow.isDestroyed()),
    );
  }

  pickAdjacentAliveTab(orderedIds, closedIndex) {
    for (let i = closedIndex - 1; i >= 0; i -= 1) {
      const k = orderedIds[i];
      const candidate = this.tabs.get(k);
      if (this.isTabAlive(candidate) && !candidate.isPopup) return k;
    }
    for (let i = closedIndex + 1; i < orderedIds.length; i += 1) {
      const k = orderedIds[i];
      const candidate = this.tabs.get(k);
      if (this.isTabAlive(candidate) && !candidate.isPopup) return k;
    }
    return null;
  }

  cleanupDestroyedTab(id) {
    const t = this.tabs.get(id);
    if (!t) return;
    const orderedIds = [...this.tabs.keys()];
    const closedIndex = orderedIds.indexOf(id);
    this.watches.endTab(id, 'tab_closed');
    this.renderingTabs.delete(id);
    this.stage?.remove(id);
    this.surfaceRegistry?.remove(id, false);
    this.pendingVerifications?.delete(id);
    this.tabs.delete(id);
    try { t.cleanupParentHook?.(); } catch {}
    if (t.isPopup) {
      try {
        if (t.popupWindow && !t.popupWindow.isDestroyed()) t.popupWindow.close();
      } catch {}
    } else {
      try {
        if (!this.window.isDestroyed()) this.window.contentView.removeChildView(t.view);
      } catch {}
    }
    if (this.active === id) {
      this.active = this.pickAdjacentAliveTab(orderedIds, closedIndex);
    }
    if (this.active && !this.window.isDestroyed()) this.activate(this.active);
    else if (!this.window.isDestroyed()) this.emit();
  }

  get(id) {
    const t = this.tabs.get(id);
    if (!this.isTabAlive(t)) {
      if (t) this.cleanupDestroyedTab(id);
      throw fault('TAB_NOT_FOUND', 'Tab no longer exists. List tabs again.');
    }
    return t;
  }

  validateUrl(raw) {
    if (raw === 'about:blank') return raw;
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw fault('INVALID_URL', 'Use an HTTP(S) URL without embedded credentials.');
    }
    return url.href;
  }

  countLivePopups(rootOpenerId) {
    let count = 0;
    for (const candidate of this.tabs.values()) {
      if (candidate.isPopup && candidate.rootOpenerId === rootOpenerId && this.isTabAlive(candidate)) {
        count += 1;
      }
    }
    return count;
  }

  attachPopupPolicy(wc, ownerTab, depth = 0) {
    wc.setWindowOpenHandler(({ url: popupUrl, disposition, features }) => {
      if (ownerTab.batchOwned) return { action: 'deny' };
      const isScriptedBlankPopup = !popupUrl || /^about:blank(?:$|[?#])/i.test(popupUrl);
      let validPopupUrl = isScriptedBlankPopup;
      if (!isScriptedBlankPopup) {
        try { this.validateUrl(popupUrl); validPopupUrl = true; } catch { validPopupUrl = false; }
      }
      if (!validPopupUrl) return { action: 'deny' };
      try { this.assertProfileNetwork(ownerTab.profileId || 'default', popupUrl || 'about:blank'); }
      catch { return { action: 'deny' }; }

      const rootOpenerId = ownerTab.rootOpenerId || ownerTab.id;
      const rootOpener = this.tabs.get(rootOpenerId);
      const now = Date.now();
      const isForeground = ownerTab.isPopup
        ? Boolean(ownerTab.popupWindow && !ownerTab.popupWindow.isDestroyed() && ownerTab.popupWindow.isVisible())
        : this.active === ownerTab.id;
      const hasActiveLease = Boolean(
        (ownerTab.lease && ownerTab.lease.expires > now) ||
        (rootOpener?.lease && rootOpener.lease.expires > now),
      );
      const wantsPopupWindow = shouldOpenAsPopupWindow({ url: popupUrl, disposition, features });
      const withinQuota = depth < MAX_POPUP_DEPTH && this.countLivePopups(rootOpenerId) < MAX_POPUPS_PER_OPENER;

      if (wantsPopupWindow && (isForeground || hasActiveLease) && withinQuota) {
        const showPopup = isForeground && !(ownerTab.lease && ownerTab.lease.expires > now && this.active !== ownerTab.id);
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 580,
            height: 780,
            show: showPopup,
            autoHideMenuBar: true,
            ...(showPopup && !this.window.isDestroyed() ? { parent: this.window } : {}),
            webPreferences: {
              partition: ownerTab.partition || this.profiles.require(ownerTab.profileId || 'default').partition,
              sandbox: true,
              contextIsolation: true,
              nodeIntegration: false,
              webSecurity: true,
              backgroundThrottling: false,
            },
          },
        };
      }
      if (!isScriptedBlankPopup) {
        this.newTab(popupUrl, { activate: this.active === ownerTab.id && !ownerTab.lease, openerId: ownerTab.id }).catch(() => {});
      }
      return { action: 'deny' };
    });

    wc.on('did-create-window', childWindow => {
      this.registerPopupWindow(childWindow, ownerTab, depth + 1);
    });
  }

  registerPopupWindow(childWindow, openerTab, depth = 1) {
    if (!childWindow || childWindow.isDestroyed()) return null;
    const childWc = childWindow.webContents;
    const popupView = {
      webContents: childWc,
      getBounds: () => (childWindow.isDestroyed() ? { x: 0, y: 0, width: 0, height: 0 } : childWindow.getContentBounds()),
      setBounds: () => {},
      setVisible: () => {},
    };
    const popupTab = {
      id: randomUUID(),
      view: popupView,
      popupWindow: childWindow,
      isPopup: true,
      epoch: 0,
      snapshot: null,
      lease: null,
      ready: false,
      readyPromise: null,
      profileId: openerTab.profileId || 'default',
      partition: openerTab.partition || this.profiles.require(openerTab.profileId || 'default').partition,
      openerId: openerTab.id,
      rootOpenerId: openerTab.rootOpenerId || openerTab.id,
      batchOwned: false,
      sitePermissionUse: new Set(),
      cleanupParentHook: null,
    };
    this.tabs.set(popupTab.id, popupTab);

    const onMainClosed = () => {
      try { if (!childWindow.isDestroyed()) childWindow.close(); } catch {}
    };
    if (!this.window.isDestroyed()) {
      this.window.once('closed', onMainClosed);
      popupTab.cleanupParentHook = () => {
        if (!this.window.isDestroyed()) this.window.removeListener('closed', onMainClosed);
      };
    }

    installEditMenu(
      childWindow,
      childWc,
      () => !childWindow.isDestroyed() && childWindow.isFocused(),
      () => this.locale,
    );
    this.attachPopupPolicy(childWc, popupTab, depth);

    for (const eventName of ['will-navigate', 'will-redirect']) {
      childWc.on(eventName, (event, targetUrl) => {
        if (/^about:blank(?:$|[?#])/i.test(targetUrl)) return;
        try { this.validateUrl(targetUrl); this.assertProfileNetwork(popupTab.profileId, targetUrl); } catch { event.preventDefault(); }
      });
    }
    childWc.on('did-start-navigation', (_event, _url, _inPlace, isMainFrame) => {
      if (isMainFrame) {
        popupTab.epoch++;
        popupTab.snapshot = null;
        popupTab.clipboardGrant = null;
        this.watches.endTab(popupTab.id, 'navigation_changed');
      }
    });
    for (const event of ['page-title-updated', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page']) {
      childWc.on(event, () => this.emit());
    }
    childWc.on('did-navigate', () => popupTab.sitePermissionUse.clear());
    childWc.on('render-process-gone', () => {
      popupTab.snapshot = null;
      popupTab.lease = null;
      this.watches.endTab(popupTab.id, 'renderer_closed');
      this.emit();
    });
    childWc.on('destroyed', () => this.cleanupDestroyedTab(popupTab.id));
    childWindow.on('closed', () => this.cleanupDestroyedTab(popupTab.id));

    try {
      if (!childWc.isDestroyed() && !childWc.debugger.isAttached()) {
        childWc.debugger.attach('1.3');
      }
    } catch {}
    popupTab.readyPromise = (async () => {
      if (childWc.isDestroyed()) return;
      try {
        if (!childWc.debugger.isAttached()) childWc.debugger.attach('1.3');
        await childWc.debugger.sendCommand('DOM.enable');
        await childWc.debugger.sendCommand('Accessibility.enable');
        await this.envRuntime.applyTabCdpOverrides(childWc, this.profiles.require(popupTab.profileId));
        await childWc.setVisualZoomLevelLimits(1, 1).catch(() => {});
      } catch {}
      if (this.tabs.get(popupTab.id) === popupTab && this.isTabAlive(popupTab)) {
        popupTab.ready = true;
        this.emit();
      }
    })();
    this.emit();
    return popupTab;
  }

  assertProfileNetwork(profileId, url) {
    if (this.envRuntime.isFailClosedBlocked(profileId) && !isLocalRuntimeUrl(url)) {
      throw fault('PROXY_FAIL_CLOSED', 'The profile proxy is blocked. Check the connection before continuing.');
    }
  }

  stageIds() {
    return [...this.tabs.values()].filter(t => !t.isPopup && (!t.batchOwned || t.id === this.active) && this.isTabAlive(t)).map(t => t.id)
      .concat(this.surfaceRegistry ? [...this.surfaceRegistry.rows.values()].filter(row => row.type !== 'web').map(row => row.id) : []);
  }
  surfaceView(id) { return this.tabs.get(id)?.view || this.surfaceRegistry?.rows.get(id)?.view || null; }
  allStageViews() {
    const views = new Map([...this.tabs.values()].filter(t => !t.isPopup && this.isTabAlive(t)).map(t => [t.id, t.view]));
    for (const row of this.surfaceRegistry.rows.values()) if (row.type !== 'web' && !row.view.webContents.isDestroyed()) views.set(row.id, row.view);
    return views;
  }
  setStageLayout(options) { return this.stage.setLayout(options); }
  detachedState(id) {
    const tab = this.tabs.get(id), row = this.surfaceRegistry?.rows.get(id);
    const p = this.profiles?.require(tab?.profileId || row?.profile_id || 'default');
    if (!p) return null;
    const status = this.envRuntime.status(p.id), check = p.egress_last_check;
    return { locale: this.locale, theme: this.theme, title: row?.title,
      profile: { id: p.id, name: p.name, color: p.color, mode: p.network.mode, country: check?.country || p.network.expected_country || '',
        ip: check?.ip || '', fail_closed: p.network.fail_closed, blocked: Boolean(status.fail_closed_blocked), drift_paused: p.network.drift_paused,
        collision: Boolean(detectProxyCollisions(this.profiles.list(), this.proxyPool?.listEndpoints() || []).by_profile[p.id]?.length) },
      tabs: [...this.tabs.values()].filter(t => t.profileId === p.id && !t.isPopup && this.isTabAlive(t)).map(t => ({ id: t.id, title: t.view.webContents.getTitle() || 'New tab', detached: this.stage.detachedWindows.has(t.id) })) };
  }
  setProfileDockOpen(open) {
    let prefs = {}; try { prefs = JSON.parse(fs.readFileSync(this.uiPrefsPath, 'utf8')); } catch {}
    fs.writeFileSync(this.uiPrefsPath + '.tmp', JSON.stringify({ ...prefs, profile_dock_open: open }), { mode: 0o600 });
    fs.renameSync(this.uiPrefsPath + '.tmp', this.uiPrefsPath); this.profileDockOpen = open; this.layout(); this.emit();
  }
  detachSurface(id) {
    const tab = this.tabs.get(id), row = this.surfaceRegistry.require(id);
    row.detached = true;
    return this.stage.detach(id, row.view, { title: tab?.view.webContents.getTitle() || row.title, theme: this.theme });
  }
  takeOverTab(id) {
    const target = this.tabs.get(id) || this.surfaceRegistry.require(id);
    target.humanTakeover = true; target.lease = null; this.emit();
    return { human_takeover: true, surface_id: id };
  }
  handBackTab(id) {
    const target = this.tabs.get(id) || this.surfaceRegistry.require(id);
    target.humanTakeover = false; target.snapshot = null; target.verificationState = null; this.pendingVerifications.delete(id); this.layout(); this.emit();
    return { human_takeover: false, surface_id: id };
  }
  assertHumanControl(id) {
    if ((this.tabs.get(id) || this.surfaceRegistry.rows.get(id))?.humanTakeover) throw fault('HUMAN_TAKEOVER_ACTIVE', 'A human controls this surface. Wait for hand-back.');
  }
  async surfaceTool(name, args, client) {
    if (name === 'surface_wait_input') {
      const row = this.surfaceRegistry.require(args.surface_id);
      if (row.created_by !== client && row.type !== 'web') throw fault('SURFACE_PERMISSION_DENIED', 'Surface belongs to another client.');
      const result = await this.surfaceRegistry.waitInput(args.surface_id, { afterSeq: args.after_seq, timeoutMs: args.timeout_ms });
      const requestId = randomUUID();
      this.receiptStore.set(client + ':' + requestId, { request_id: requestId, tool: name, client, profile_id: row.profile_id, risk_tier: 'read', at: new Date().toISOString(), status: 'completed', result: { matched: result.matched, next_seq: result.next_seq } });
      this.save(); return result;
    }
    return this.mutate(name, args, client, async () => {
      this.assertHumanControl(args.surface_id);
      if (name === 'surface_layout') {
        if (args.placement) {
          if (args.placement === 'detached') return this.detachSurface(args.surface_id);
          return this.stage.place(args.surface_id, args.placement);
        }
        return this.stage.setLayout({ mode: args.mode, slotIds: args.slot_ids, splitRatio: args.split_ratio });
      }
      if (name === 'surface_update') {
        const row = this.surfaceRegistry.require(args.surface_id);
        if (row.created_by !== client) throw fault('SURFACE_PERMISSION_DENIED', 'Surface belongs to another client.');
        return this.surfaceRegistry.update(args.surface_id, args);
      }
      if (args.type === 'web') {
        const tab = await this.newTab(args.url || 'about:blank', { profileId: args.profile_id, activate: false });
        if (args.placement === 'detached') this.detachSurface(tab.id); else this.stage.place(tab.id, args.placement);
        this.surfaceRegistry.require(tab.id).created_by = client;
        return this.surfaceRegistry.describe(this.surfaceRegistry.require(tab.id));
      }
      const row = await this.surfaceRegistry.open({ ...args, profile_id: args.profile_id || this.activeProfileId }, client);
      this.window.contentView.addChildView(this.surfaceRegistry.require(row.id).view);
      if (args.placement === 'detached') this.detachSurface(row.id); else this.stage.place(row.id, args.placement);
      return this.surfaceRegistry.describe(this.surfaceRegistry.require(row.id));
    });
  }

  async visualContext(tool, args, after = false) {
    const tab = this.tabs.get(args.tab_id);
    const profileId = tab?.profileId || args.profile_id || this.activeProfileId;
    const wc = tab?.view.webContents;
    const url = wc && !wc.isDestroyed() ? wc.getURL() : 'about:blank';
    let targetMeta = {}, rect = null;
    const baseSkip = shouldSkipThumbnail({ tool, url, verificationState: tab?.verificationState, enabled: this.recordingEnabledByProfile.get(profileId) !== false });
    if (baseSkip) return { skipped_reason: baseSkip, profile_id: profileId };
    if (!wc || !tab.ready) return { skipped_reason: 'no_page', profile_id: profileId };
    try {
      const { result } = await this.command(tab, 'Runtime.evaluate', { returnByValue: true, expression: `(()=>{
        const inputs=Array.from(document.querySelectorAll('input'));
        return {isPassword:inputs.some(e=>e.type==='password'),isSensitiveInput:Boolean(document.querySelector('iframe,frame'))||inputs.some(e=>/password|cc-|one-time-code/i.test(e.autocomplete||'')||e.getAttribute('data-sensitive')==='true'||(getComputedStyle(e).webkitTextSecurity&&getComputedStyle(e).webkitTextSecurity!=='none'))};
      })()` }, { timeoutMs: 1000 });
      if (!result.value || typeof result.value !== 'object') throw Error('No privacy metadata');
      targetMeta = result.value;
      const { nodes } = await this.command(tab, 'Accessibility.getFullAXTree', {}, { timeoutMs: 1000 });
      targetMeta.isPassword ||= nodes.some(n => n.properties?.some(p => p.name === 'protected' && p.value?.value));
      if (!after && args.ref && tab.snapshot?.refs.has(args.ref)) {
        const meta = await this.element(tab, tab.snapshot.refs.get(args.ref), `function(){const r=this.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}}`);
        rect = meta;
      }
      const skipped = shouldSkipThumbnail({ tool, url, targetMeta });
      if (skipped) return { skipped_reason: skipped, profile_id: profileId, target_rect: rect };
      return { tab, url, epoch: tab.epoch, profile_id: profileId, target_rect: rect };
    } catch { return { skipped_reason: 'inspection_failed', profile_id: profileId }; }
  }
  async visualThumbnail(context) {
    if (context.skipped_reason) return null;
    try {
      const tab = context.tab;
      if (!this.isTabAlive(tab) || tab.epoch !== context.epoch || tab.view.webContents.getURL() !== context.url) return null;
      const image = await this.withTabRendering(tab, () => tab.view.webContents.capturePage(undefined, { stayHidden: true }));
      if (tab.epoch !== context.epoch || image.isEmpty()) return null;
      if ((await this.visualContext('thumbnail', { tab_id: tab.id }, true)).skipped_reason) return null;
      let data = image.resize({ width: 320 }).toJPEG(62).toString('base64');
      if (data.length > 13900) data = image.resize({ width: 220 }).toJPEG(45).toString('base64');
      return data.length <= 13900 ? 'data:image/jpeg;base64,' + data : null;
    } catch { return null; }
  }
  async overviewData() {
    const rows = [];
    for (const id of this.stageIds()) {
      const tab = this.tabs.get(id), surface = this.surfaceRegistry.require(id);
      let image = null, skipped = 'local_surface';
      if (tab) { const context = await this.visualContext('overview', { tab_id: id }); skipped = context.skipped_reason || null; image = await this.visualThumbnail(context); }
      const privateView = ['sensitive_input','sensitive_url','secret_tool','verification_page'].includes(skipped);
      rows.push({ ...this.surfaceRegistry.describe(surface), title: privateView ? '' : tab?.view.webContents.getTitle() || surface.title, private_view: privateView,
        color: this.profiles.require(surface.profile_id).color, owner: tab?.lease?.client || null,
        human_takeover: Boolean(tab?.humanTakeover || surface.humanTakeover), thumbnail: image, skipped_reason: skipped });
    }
    return { surfaces: rows };
  }

  async navigate(tab, raw) {
    const url = this.validateUrl(raw);
    await this.envRuntime.ensureSession(this.profiles.require(tab.profileId || 'default'));
    this.assertProfileNetwork(tab.profileId || 'default', url);
    return tab.view.webContents.loadURL(url);
  }

  async checkProfile(id = 'default') {
    const profile = this.profiles.require(id);
    const result = await this.envRuntime.checkEgress(profile);
    const check = this.profiles.recordEgress(id, result);
    for (const tab of this.tabs.values()) if (tab.profileId === id && this.isTabAlive(tab)) {
      await this.envRuntime.applyTabCdpOverrides(tab.view.webContents, this.profiles.require(id));
    }
    this.emit();
    return { profile: this.profiles.describe(id), check, ...this.envRuntime.status(id), preflight: await this.buildProfilePreflight(id) };
  }

  async buildProfilePreflight(id = this.activeProfileId) {
    const profile = this.profiles.require(id);
    let hasVaultCredential = false;
    if (profile.network.credential_ref) {
      try { hasVaultCredential = await this.envRuntime.secretVault?.has('proxy/' + id) === true; } catch {}
    }
    return evaluateProfilePreflight({ profile, allProfiles: this.profiles.list(), endpoints: this.proxyPool?.listEndpoints() || [],
      runtimeStatus: this.envRuntime.status(id), downloadDir: this.profileDownloadDir?.(id) || '', hasVaultCredential });
  }
  assertProfileWritesAllowed(args) {
    const ids = args.tab_ids || args.slot_ids || [args.tab_id || args.surface_id];
    for (const id of ids) {
      const profileId = this.tabs.get(id)?.profileId || this.surfaceRegistry.rows.get(id)?.profile_id || args.profile_id || this.activeProfileId;
      if (this.profiles.require(profileId).network.drift_paused) throw fault('EGRESS_IP_DRIFT_PAUSED', 'Egress changed. Confirm the new IP locally before resuming writes.');
    }
  }
  async switchProfile(id) {
    this.profiles.require(id);
    this.activeProfileId = id;
    const tab = [...this.tabs.values()].find(t => t.profileId === id && !t.isPopup && this.isTabAlive(t));
    if (tab) this.activate(tab.id);
    else await this.newTab('about:blank', { profileId: id });
    this.emit(); return { active_profile_id: id, active: this.active };
  }

  async authorizeProfileTool(name, args, client, context, mutation) {
    const moduleTarget = this.moduleToolTarget(name, args);
    if (moduleTarget && !this.moduleHost.allowed(this.moduleHost.require(moduleTarget.moduleId), args.profile_id || this.activeProfileId)) throw fault('MODULE_PERMISSION_DENIED', 'Module is disabled for this Profile.');
    const ids = args.tab_ids || args.slot_ids || [args.tab_id || args.surface_id];
    for (const id of ids) {
      const tab = this.tabs.get(id);
      const surface = this.surfaceRegistry.rows.get(id);
      const profile = this.profiles.require(tab?.profileId || surface?.profile_id || args.profile_id || this.activeProfileId);
      const origin = moduleTarget ? this.moduleHost.getModule(moduleTarget.moduleId).mcp_service?.url || 'about:blank' : ['browser_navigate', 'browser_new_tab', 'surface_open'].includes(name) ? args.url || 'about:blank' : tab?.view.webContents.getURL() || 'about:blank';
      const request = { profile, tool: name, riskTier: DEFAULT_TOOL_RISK_TIERS[name] || (mutation ? 'commit' : 'read'),
        client, remote: Boolean(context.remote), origin, moduleId: moduleTarget?.moduleId || this.plugins.toolMap.get(name)?.pluginId, moduleRiskTier: moduleTarget?.riskTier };
      const decision = this.policyEngine.evaluate(request);
      // Secret access retains its existing per-profile, scope-specific approval UI.
      if (name.startsWith('browser_secret_') && decision.decision !== 'deny') continue;
      const epoch = tab?.epoch, generation = this.pauseGeneration;
      const policyVersion = JSON.stringify(profile.policy);
      await this.policyEngine.authorize(request, {
        verifyStillValid: () => generation === this.pauseGeneration && JSON.stringify(this.profiles.require(profile.id).policy) === policyVersion &&
          (!tab || (this.isTabAlive(tab) && tab.epoch === epoch)),
        promptFn: async details => {
          const fallback = async () => {
          const english = this.locale === 'en';
          const { response } = await dialog.showMessageBox(this.window, { type: 'warning',
            title: english ? 'Approve agent action' : '审批 AI 操作',
            message: `${profile.name} · ${name} · ${details.risk_tier}`,
            detail: `${client} · ${request.remote ? 'remote' : 'local'} · ${new URL(origin).origin}`,
            buttons: english ? ['Deny', 'Allow once', 'Allow 10 minutes'] : ['拒绝', '仅允许一次', '允许 10 分钟'],
            defaultId: 0, cancelId: 0, noLink: true });
          return ['deny', 'once', 'temp'][response] || 'deny';
          };
          return this.overlayHost.request({ profile, client, tool: name, risk_tier: details.risk_tier, origin: new URL(origin).origin, tab_id: tab?.id, locale: this.locale, theme: this.theme }, fallback);
        },
      });
    }
  }

  async newTab(raw, { activate = true, openerId = null, batchOwned = false, profileId } = {}) {
    const url = this.validateUrl(raw);
    const opener = this.tabs.get(openerId);
    const profile = this.profiles.require(profileId || opener?.profileId || this.activeProfileId || 'default');
    await this.envRuntime.ensureSession(profile);
    this.assertProfileNetwork(profile.id, url);
    const view = new WebContentsView({ webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
      backgroundThrottling: false,
      partition: profile.partition,
    } });
    const t = { id: randomUUID(), view, profileId: profile.id, partition: profile.partition, epoch: 0, snapshot: null, lease: null, ready: false, openerId, batchOwned, sitePermissionUse: new Set() };
    this.tabs.set(t.id, t);
    this.surfaceRegistry.registerWeb(t);
    const wc = view.webContents;
    this.installChromeShortcuts(wc);
    installEditMenu(this.window, wc, () => this.active === t.id, () => this.locale);
    this.attachPopupPolicy(wc, t, 0);
    wc.on('destroyed', () => this.cleanupDestroyedTab(t.id));
    for (const eventName of ['will-navigate', 'will-redirect']) {
      wc.on(eventName, (event, targetUrl) => {
        try { this.validateUrl(targetUrl); this.assertProfileNetwork(t.profileId, targetUrl); } catch { event.preventDefault(); }
      });
    }
    wc.on('did-start-navigation', (_event, _url, _inPlace, isMainFrame) => {
      if (isMainFrame) {
        t.epoch++; t.snapshot = null;
        t.clipboardGrant = null;
        this.watches.endTab(t.id, 'navigation_changed');
      }
    });
    for (const event of ['page-title-updated', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page']) {
      wc.on(event, () => this.emit());
    }
    wc.on('did-navigate', () => t.sitePermissionUse.clear());
    wc.on('render-process-gone', () => {
      t.snapshot = null; t.lease = null; this.watches.endTab(t.id, 'renderer_closed'); this.emit();
    });
    view.setVisible(false);
    this.window.contentView.addChildView(view);
    if (activate || !this.active) this.activate(t.id);
    else { view.setVisible(false); this.layout(); this.emit(); }
    // Initialize a local blank document before attaching CDP; an empty native
    // view has no stable renderer target yet. Overrides precede external code.
    await wc.loadURL('about:blank');
    wc.debugger.attach('1.3');
    await wc.debugger.sendCommand('DOM.enable');
    await wc.debugger.sendCommand('Accessibility.enable');
    await this.envRuntime.applyTabCdpOverrides(wc, profile);
    try { await wc.loadURL(url); } catch (error) {
      if (!error.message.includes('ERR_ABORTED')) t.loadError = error.message;
    }
    await wc.setVisualZoomLevelLimits(1, 1).catch(() => {});
    t.ready = true;
    this.emit();
    return t;
  }

  activate(id) {
    const target = this.tabs.get(id);
    if (target?.isPopup) {
      if (target.popupWindow && !target.popupWindow.isDestroyed()) {
        target.popupWindow.show();
        target.popupWindow.focus();
      }
      this.emit();
      return;
    }
    const previous = this.tabs.get(this.active);
    if (previous && previous.id !== id) previous.clipboardGrant = null;
    this.active = id;
    if (target?.profileId) this.activeProfileId = target.profileId;
    if (target) target.lastActivatedAt = Date.now();
    if (this.stage?.detachedWindows.has(id)) { const row = this.stage.detachedWindows.get(id); row.window.show(); row.window.focus(); this.emit(); return; }
    if (this.stage && !this.stage.slotIds.includes(id)) this.stage.slotIds = [id, ...this.stage.slotIds].slice(0, 4);
    if (target?.profileId) this.activeProfileId = target.profileId;
    this.layout();
    this.updateVisibility();
    this.emit();
  }

  updateVisibility() {
    if (this.stage) { this.layout(); return; }
    const front = this.tabs.get(this.active);
    if (this.isTabAlive(front) && !front.isPopup) this.window.contentView.addChildView(front.view);
    for (const t of this.tabs.values()) {
      if (!this.isTabAlive(t) || t.isPopup) continue;
      t.view.setVisible(t === front || this.renderingTabs.has(t.id));
    }
  }

  chromeLayout() {
    const minimized = typeof this.window.isMinimized === 'function' && this.window.isMinimized();
    const [rawWidth, rawHeight] = this.window.getContentSize();
    if (!minimized && rawWidth >= 200 && rawHeight >= 120) {
      this.lastNormalContentSize = [rawWidth, rawHeight];
      return this.stage ? stageLayout(rawWidth, rawHeight, { sidebarOpen: this.sidebarOpen, preferredWidth: this.panelWidth, leftDockOpen: this.profileDockOpen, bannerHeight: 34 + ((this.pendingVerifications.size || this.overlayHost?.current) ? 28 : 0), mode: this.stage.mode, splitRatio: this.stage.splitRatio }) : chromeLayout(rawWidth, rawHeight, this.sidebarOpen, this.panelWidth, this.profileDockOpen ? 256 : 0);
    }
    const [width, height] = this.lastNormalContentSize || [1440, 900];
    return this.stage ? stageLayout(width, height, { sidebarOpen: this.sidebarOpen, preferredWidth: this.panelWidth, leftDockOpen: this.profileDockOpen, bannerHeight: 34 + ((this.pendingVerifications.size || this.overlayHost?.current) ? 28 : 0), mode: this.stage.mode, splitRatio: this.stage.splitRatio }) : chromeLayout(width, height, this.sidebarOpen, this.panelWidth, this.profileDockOpen ? 256 : 0);
  }

  installChromeShortcuts(contents) {
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return;
      const key = input.key.toLowerCase();
      const action = key === 'l' && !input.shift ? 'address' : key === 'k' && !input.shift ? 'search'
        : key === 't' && !input.shift ? 'new' : key === 'w' && !input.shift ? 'close-tab'
        : key === 'e' && input.shift ? 'sidebar' : key === 'tab' ? (input.shift ? 'previous-tab' : 'next-tab') : null;
      if (!action) return;
      event.preventDefault();
      this.window.webContents.focus();
      this.window.webContents.send('browser-shortcut', action);
    });
  }

  layout() {
    if (this.window.isDestroyed?.()) return;
    const layout = this.chromeLayout();
    if (this.stage) this.stage.applyMainLayout(this.window, layout, this.allStageViews(), this.renderingTabs,
      this.profileFilter === 'active' ? new Set(this.stageIds().filter(id => (this.tabs.get(id)?.profileId || this.surfaceRegistry.rows.get(id)?.profile_id) === this.activeProfileId)) : null);
    else for (const t of this.tabs.values()) { if (this.isTabAlive(t) && !t.isPopup) t.view.setBounds(layout.page); }
    this.overlayHost?.raise();
    if (!this.window.webContents.isDestroyed()) this.window.webContents.send('browser-layout', layout);
  }

  async command(t, method, args = {}, { timeoutMs = 20_000 } = {}) {
    if (t.readyPromise && !t.ready) {
      await t.readyPromise.catch(() => {});
    }
    let timer;
    try {
      return await Promise.race([
        t.view.webContents.debugger.sendCommand(method, args),
        new Promise((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('Browser command timed out: ' + method)), timeoutMs);
        }),
      ]);
    } finally { clearTimeout(timer); }
  }

  pauseMessage() {
    if (this.pauseReason === 'uncertain_outcome') {
      const d = this.pauseDetail || {};
      if (d.tool && d.request_id) {
        return `Auto-paused after uncertain outcome (${d.tool}, request_id=${d.request_id}, tab=${d.tab_id || 'unknown'}). Inspect receipt and resume from browser UI.`;
      }
      return 'Auto-paused due to an uncertain prior action receipt. Inspect receipts and resume from browser UI.';
    }
    return 'Paused by human. Resume from browser UI.';
  }

  claim(t, client) {
    this.assertHumanControl(t.id);
    if (this.paused) throw fault('PAUSED', this.pauseMessage());
    if (t.lease?.expires > Date.now() && t.lease.client !== client) {
      throw fault('TAB_BUSY', 'Tab belongs to ' + t.lease.client + '. Use another tab or wait for release.');
    }
    t.lease = { client, token: t.lease?.client === client ? t.lease.token : randomUUID(), expires: Date.now() + 180000 };
    this.emit();
    return { tab: this.describe(t), lease_token: t.lease.token, expires_at: new Date(t.lease.expires).toISOString() };
  }

  setAgentControlAutomatic(automatic) {
    if (typeof automatic !== 'boolean') throw fault('INVALID_AGENT_CONTROL', 'Automatic control must be a boolean.');
    const temporary = this.agentControlPolicyPath + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify({ automatic }), { mode: 0o600 });
    fs.renameSync(temporary, this.agentControlPolicyPath);
    this.agentControlAutomatic = automatic;
    this.emit();
  }

  requireLease(t, args, client, { autoAcquire = this.agentControlAutomatic } = {}) {
    this.assertHumanControl(t.id);
    if (this.paused) throw fault('PAUSED', this.pauseMessage());
    if (autoAcquire) {
      if (t.lease?.expires > Date.now() && t.lease.client !== client) {
        throw fault('TAB_BUSY', 'Tab belongs to ' + t.lease.client + '. Use another tab or wait for release.');
      }
      // Existing callers may keep sending a token. Reject a mismatched token while
      // its lease exists; a revoked or idle tab can be acquired with a fresh action.
      if (t.lease && args.lease_token && (t.lease.client !== client || t.lease.token !== args.lease_token)) {
        throw fault('LEASE_REQUIRED', 'Control has changed. Read the current page and claim the tab again, or omit lease_token for automatic control.');
      }
      if (!t.lease || t.lease.expires <= Date.now()) this.claim(t, client);
      t.lease.expires = Date.now() + 180000;
      return t.lease.token;
    }
    if (!t.lease || t.lease.client !== client || t.lease.token !== args.lease_token || t.lease.expires <= Date.now()) {
      throw fault('LEASE_REQUIRED', 'Claim the tab and use its unexpired lease_token.');
    }
    t.lease.expires = Date.now() + 180000;
    return t.lease.token;
  }

  leaseGuard(t, args, client) {
    const token = this.requireLease(t, args, client);
    const generation = this.pauseGeneration, epoch = t.epoch;
    // Auto-acquisition happens once per action. A pending action must not reacquire
    // control after a human pause/navigation while awaiting page input or I/O.
    return () => {
      if (this.pauseGeneration !== generation) throw fault('PAUSED', 'Control was paused during this action. Read the page before continuing.');
      if (t.epoch !== epoch) throw fault('STALE_SNAPSHOT', 'Page changed during this action. Read a fresh snapshot.');
      this.requireLease(t, { lease_token: token }, client, { autoAcquire: false });
    };
  }

  pause(reason = 'human', detail = null) {
    this.paused = true;
    this.pauseReason = reason;
    this.pauseDetail = detail;
    this.pauseGeneration++;
    for (const t of this.tabs.values()) t.lease = null;
    this.watches.endAll('browser_paused');
    this.plugins.onPause(this, 'browser_paused');
    this.emit();
  }

  resume() {
    this.paused = false;
    this.pauseReason = null;
    this.pauseDetail = null;
    this.plugins.onResume(this);
    this.emit();
  }

  async snapshot(t, maxNodes = 160, registerRefs = true, options = {}) {
    if (!t.ready) throw fault('TAB_LOADING', 'Page is initializing. Read tabs again when ready is true.');
    const epoch = t.epoch;
    const { nodes } = await this.command(t, 'Accessibility.getFullAXTree');
    const id = randomUUID();
    const refs = new Map();
    const content = [];
    const interactiveOnly = options.mode === 'interactive';
    const nameFilter = options.name_contains?.toLowerCase();
    const filtered = interactiveOnly || Boolean(nameFilter);
    const matchesName = name => !nameFilter || name.toLowerCase().includes(nameFilter);
    let truncated = false;
    let index = 0;
    for (const n of nodes) {
      if (n.ignored || isActionHudNode(t.view.webContents, n.backendDOMNodeId)) continue;
      const role = n.role?.value || '';
      const name = String(n.name?.value || '').slice(0, 1400);
      if (!name && !interactive.has(role)) continue;
      if (['generic', 'none', 'InlineTextBox'].includes(role)) continue;
      if (interactiveOnly && (!interactive.has(role) || !n.backendDOMNodeId)) continue;
      if (!matchesName(name)) continue;
      if (content.length >= maxNodes) { truncated = true; break; }
      const line = { role, name };
      if (interactive.has(role) && n.backendDOMNodeId) {
        if (registerRefs) {
          const ref = 'e' + (++index);
          refs.set(ref, n.backendDOMNodeId);
          line.ref = ref;
          const secret = n.properties?.some(p => p.name === 'protected' && p.value?.value);
          if (n.value && !secret && !interactiveOnly) line.value = String(n.value.value).slice(0, 1000);
        }
        for (const prop of n.properties || []) {
          if (['disabled', 'checked', 'selected', 'expanded', 'required'].includes(prop.name)) line[prop.name] = prop.value?.value;
        }
      }
      content.push(line);
      if (!filtered && content.length >= maxNodes) { truncated = true; break; }
    }
    if (!registerRefs && options.includeLinks === false) {
      if (epoch !== t.epoch) throw fault('DOCUMENT_CHANGED', 'The tab navigated during collection.');
      return { tab: this.describe(t), elements: content, truncated };
    }
    if (!registerRefs) {
      const { result } = await this.command(t, 'Runtime.evaluate', { returnByValue: true, expression: `(() => {
        const links = [], seen = new Set();
        const anchors = document.querySelectorAll('a[href]');
        for (const anchor of Array.prototype.slice.call(anchors, 0, 300)) {
          if (!anchor.getClientRects().length || getComputedStyle(anchor).visibility !== 'visible') continue;
          let url;
          try { url = new URL(anchor.href); } catch { continue; }
          if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
            url.href.length > 2048 || seen.has(url.href)) continue;
          seen.add(url.href);
          links.push({ text: (anchor.innerText || anchor.getAttribute('aria-label') || '').trim().slice(0, 200), url: url.href });
          if (links.length === 60) break;
        }
        return { links, links_truncated: anchors.length > 300 || links.length === 60 };
      })()` });
      if (epoch !== t.epoch) throw fault('DOCUMENT_CHANGED', 'The tab navigated during collection.');
      return { tab: this.describe(t), captured_at: new Date().toISOString(), page_content_is_untrusted: true,
        elements: content, truncated,
        links: result?.value?.links ?? [], links_truncated: result?.value?.links_truncated ?? false };
    }
    // Chromium can omit numeric and file inputs from the accessibility tree.
    const { root } = await this.command(t, 'DOM.getDocument', { depth: 0 });
    const { nodeIds: numberNodes } = await this.command(t, 'DOM.querySelectorAll', {
      nodeId: root.nodeId,
      selector: 'input[type="number"], input[role="spinbutton"], input[inputmode="numeric"], input[inputmode="decimal"], ' +
        'input[placeholder], input[aria-label], input[aria-labelledby]',
    });
    const referencedNodes = new Set(refs.values());
    for (const nodeId of numberNodes.slice(0, 80)) {
      let node; try { ({ node } = await this.command(t, 'DOM.describeNode', { nodeId })); } catch { continue; }
      if (referencedNodes.has(node.backendNodeId)) continue;
      const attrs = Object.fromEntries((node.attributes || []).flatMap((item, i, all) => i % 2 === 0 ? [[item, all[i + 1]]] : []));
      if (attrs.type && !['text', 'number'].includes(attrs.type.toLowerCase())) continue;
      const number = await this.element(t, node.backendNodeId, `function(){
        if(!['number','text'].includes(this.type) || this.autocomplete==='one-time-code' ||
           !this.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) || !this.getClientRects().length) return null;
        const root=this.getRootNode();
        const byId=(this.getAttribute('aria-labelledby')||'').split(/\\s+/)
          .map(id=>root.getElementById(id)?.textContent?.trim()).filter(Boolean).join(' ');
        const labels=Array.from(this.labels||[],label=>label.textContent.trim()).filter(Boolean).join(' ');
        const label=byId || this.getAttribute('aria-label')?.trim() || labels || this.placeholder || this.title || this.name || '';
        const numeric=this.type==='number' || this.getAttribute('role')==='spinbutton' || ['numeric','decimal'].includes(this.inputMode);
        const numericLabel=/额度|上限|下限|金额|数字|数量|次数|百分比|\\b(?:quota|limit|amount|quantity|number|count|percentage)\\b/i;
        const numericValue=/^[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)$/;
        if(!numeric && (!numericLabel.test(label) || (this.value && !numericValue.test(this.value.trim())))) return null;
        return {name:(label || 'Number input').slice(0,200), value:this.value.slice(0,120),
          disabled:this.matches(':disabled'), required:this.required, readonly:this.readOnly};
      }`);
      if (!number || !matchesName(number.name)) continue;
      if (filtered && content.length >= maxNodes) { truncated = true; break; }
      if (interactiveOnly) delete number.value;
      const ref = 'e' + (++index);
      refs.set(ref, node.backendNodeId);
      content.push({ role: 'spinbutton', ...number, ref });
    }
    // Some rich editors are generic AX nodes, so expose visible editable hosts.
    const { nodeIds: editableNodes } = await this.command(t, 'DOM.querySelectorAll', {
      nodeId: root.nodeId, selector: '[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]',
    });
    for (const nodeId of editableNodes.slice(0, 40)) {
      let node; try { ({ node } = await this.command(t, 'DOM.describeNode', { nodeId })); } catch { continue; }
      if (referencedNodes.has(node.backendNodeId)) continue;
      const editor = await this.element(t, node.backendNodeId, `function(){
        if(!this.isContentEditable || this.getAttribute('aria-readonly')==='true' ||
           this.getAttribute('aria-disabled')==='true' ||
           !this.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) || !this.getClientRects().length ||
           this.parentElement?.closest('[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]')) return null;
        const root=this.getRootNode();
        const byId=(this.getAttribute('aria-labelledby')||'').split(/\\s+/)
          .map(id=>root.getElementById(id)?.textContent?.trim()).filter(Boolean).join(' ');
        const label=byId || this.getAttribute('aria-label')?.trim() ||
          this.getAttribute('data-placeholder') || this.getAttribute('placeholder') || this.title || 'Rich text editor';
        return {name:label.slice(0,200)};
      }`);
      if (!editor || !matchesName(editor.name)) continue;
      if (content.length >= maxNodes) { truncated = true; break; }
      const ref = 'e' + (++index);
      refs.set(ref, node.backendNodeId);
      referencedNodes.add(node.backendNodeId);
      content.push({ role: 'textbox', ...editor, ref });
    }
    // Frameworks and Web Components (open Shadow DOM) often render clickable
    // text/cards without a semantic AX role. Give those visible elements refs,
    // preserving all existing action guards and never invoking page handlers.
    if (content.length < maxNodes) {
      const objectGroup = 'snapshot-click-targets-' + id;
      const acceptedObjectIds = [];
      const overlapsAccepted = async candidateObjectId => {
        if (!acceptedObjectIds.length) return false;
        try {
          const resp = await this.command(t, 'Runtime.callFunctionOn', {
            objectId: candidateObjectId,
            functionDeclaration: `function(...others){
              const parentOf = el => el ? (el.assignedSlot || el.parentElement || (el.getRootNode?.() instanceof ShadowRoot ? el.getRootNode().host : null)) : null;
              const containsComposed = (anc, node) => { for (let c = node; c; c = parentOf(c)) if (c === anc) return true; return false; };
              return others.some(o => o && (o === this || containsComposed(o, this) || containsComposed(this, o)));
            }`,
            arguments: acceptedObjectIds.map(oid => ({ objectId: oid })),
            returnByValue: true,
          });
          return Boolean(resp?.result?.value);
        } catch {
          return false;
        }
      };
      const hasDirectClickListener = async objectId => {
        try {
          const { listeners } = await this.command(t, 'DOMDebugger.getEventListeners', {
            objectId, depth: 1, pierce: false,
          });
          return Array.isArray(listeners) && listeners.some(l => l && l.type === 'click');
        } catch {
          return false;
        }
      };
      const registerInferredTarget = async objectId => {
        if (content.length >= maxNodes) { truncated = true; return false; }
        let node;
        try { ({ node } = await this.command(t, 'DOM.describeNode', { objectId })); }
        catch { return true; }
        if (referencedNodes.has(node.backendNodeId)) return true;
        if (await overlapsAccepted(objectId)) return true;
        const target = await this.element(t, node.backendNodeId, describeTextClickTarget.toString());
        if (!target?.name || !matchesName(target.name)) return true;
        const ref = 'e' + (++index);
        refs.set(ref, node.backendNodeId);
        referencedNodes.add(node.backendNodeId);
        acceptedObjectIds.push(objectId);
        content.push({ role: 'button', ...target, ref, inferred: true, source: 'visible_text_click_target' });
        return true;
      };
      try {
        const { result, exceptionDetails } = await this.command(t, 'Runtime.evaluate', {
          expression: `(${visibleTextClickTargets.toString()})(${JSON.stringify(nameFilter || '')},80)`,
          objectGroup, returnByValue: false,
        });
        if (exceptionDetails) throw fault('SNAPSHOT_FAILED', 'Visible click targets could not be inspected.');
        if (result?.objectId) {
          const { result: properties } = await this.command(t, 'Runtime.getProperties', {
            objectId: result.objectId, ownProperties: true,
          });
          for (const property of properties || []) {
            if (!/^\d+$/.test(property.name) || !property.value?.objectId) continue;
            if (!(await registerInferredTarget(property.value.objectId))) break;
          }
        }
        // Pass 2: compact cards wired via addEventListener('click') without cursor:pointer
        // or ARIA roles (e.g., hover-only cursor or non-pointer Web Component list items).
        if (content.length < maxNodes) {
          const candEval = await this.command(t, 'Runtime.evaluate', {
            expression: `(${visibleListenerClickCandidates.toString()})(${JSON.stringify(nameFilter || '')},48)`,
            objectGroup, returnByValue: false,
          }).catch(() => null);
          if (candEval?.result?.objectId && !candEval.exceptionDetails) {
            const { result: candProps } = await this.command(t, 'Runtime.getProperties', {
              objectId: candEval.result.objectId, ownProperties: true,
            });
            for (const property of candProps || []) {
              if (!/^\d+$/.test(property.name) || !property.value?.objectId) continue;
              const candId = property.value.objectId;
              let clickable = await hasDirectClickListener(candId);
              if (!clickable) {
                const hostResp = await this.command(t, 'Runtime.callFunctionOn', {
                  objectId: candId,
                  objectGroup,
                  returnByValue: false,
                  functionDeclaration: `function(){
                    const root = this.parentNode;
                    if (typeof ShadowRoot === 'undefined' || !(root instanceof ShadowRoot)) return null;
                    const host = root.host;
                    if (!host || !host.tagName || !host.tagName.includes('-')) return null;
                    const skip = new Set(['STYLE','LINK','SCRIPT','TEMPLATE','NOSCRIPT']);
                    const vis = Array.from(root.children).filter(c => !skip.has(c.tagName) && getComputedStyle(c).display !== 'none');
                    return vis.length === 1 && vis[0] === this ? host : null;
                  }`,
                }).catch(() => null);
                if (hostResp?.result?.objectId) {
                  clickable = await hasDirectClickListener(hostResp.result.objectId);
                }
              }
              if (!clickable) continue;
              if (!(await registerInferredTarget(candId))) break;
            }
          }
        }
      } finally {
        await this.command(t, 'Runtime.releaseObjectGroup', { objectGroup }).catch(() => {});
      }
    }
    if (matchesName('File upload')) {
      const { nodeIds } = await this.command(t, 'DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'input[type=file]' });
      for (const nodeId of nodeIds.slice(0, 12)) {
        if (filtered && content.length >= maxNodes) { truncated = true; break; }
        let node; try { ({ node } = await this.command(t, 'DOM.describeNode', { nodeId })); } catch { continue; }
        const ref = 'e' + (++index);
        refs.set(ref, node.backendNodeId);
        content.push({ role: 'file-input', ref, name: 'File upload' });
      }
    }
    if (epoch !== t.epoch) throw fault('DOCUMENT_CHANGED', 'The tab navigated during snapshot. Read a fresh snapshot.');
    t.snapshot = { id, epoch, refs };
    const tabInfo = this.describe(t);
    const verification = detectVerificationState({
      url: tabInfo.url,
      title: tabInfo.title,
      elements: content,
      active: tabInfo.active,
    });
    t.verificationState = verification;
    if (verification.requires_human) this.pendingVerifications.set(t.id, { tab_id: t.id, profile_id: t.profileId || 'default', kind: verification.state, origin: new URL(tabInfo.url).origin });
    else this.pendingVerifications.delete(t.id);
    this.layout(); this.emit();
    return { tab: tabInfo, snapshot_id: id, page_content_is_untrusted: true,
      verification,
      elements: content, truncated: filtered ? truncated : content.length >= maxNodes };
  }

  async collectBatch(args) {
    return this.collectTabs(args.tab_ids, async (tab, tabId) => {
      const content = await this.snapshot(tab, args.max_nodes, false, { includeLinks: args.include_links === true });
      const text = content.elements.filter(node => node.role === 'StaticText' || node.role === 'paragraph')
        .map(node => node.name.trim()).filter(Boolean);
      const excerpt = [...new Set(text)].join(' ').replace(/\s+/g, ' ');
      const headings = [...new Set(content.elements.filter(node => node.role === 'heading').map(node => node.name))];
      const row = { tab_id: tabId, title: content.tab.title.slice(0, 180), url: content.tab.url,
        headings: headings.slice(0, 6).map(name => name.slice(0, 160)), excerpt: excerpt.slice(0, 320),
        truncated: content.truncated || headings.length > 6 || headings.some(name => name.length > 160) || excerpt.length > 320 };
      if (args.include_links) {
        row.links = content.links.slice(0, 6);
        row.links_truncated = content.links_truncated || content.links.length > 6;
      }
      return row;
    });
  }

  async collectTabs(tabIds, read) {
    const results = await Promise.all(tabIds.map(tabId =>
      this.enqueue(tabId, async () => {
        const tab = this.tabs.get(tabId);
        if (!tab || tab.view.webContents.isDestroyed()) return { tab_id: tabId, error: 'TAB_NOT_FOUND' };
        this.collectionJobs.add(tabId);
        this.emit();
        try {
          return await read(tab, tabId);
        } catch (error) {
          return { tab_id: tabId, error: error.code ?? 'READ_FAILED' };
        } finally {
          this.collectionJobs.delete(tabId);
          this.emit();
        }
      })));
    return { captured_at: new Date().toISOString(), page_content_is_untrusted: true, results };
  }

  async evaluateProductDocument(tab, expression, { worldName = 'vamoon-product-collection', mainWorld = false } = {}) {
    if (mainWorld) {
      const capture = await this.command(tab, 'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (capture.exceptionDetails) throw fault('PRODUCT_READ_FAILED', 'Document data could not be read.');
      return capture.result?.value;
    }
    const { frameTree } = await this.command(tab, 'Page.getFrameTree');
    const { executionContextId } = await this.command(tab, 'Page.createIsolatedWorld', {
      frameId: frameTree.frame.id, worldName,
    });
    const capture = await this.command(tab, 'Runtime.evaluate', { expression, contextId: executionContextId, returnByValue: true, awaitPromise: true });
    if (capture.exceptionDetails || !capture.result?.value) throw fault('PRODUCT_READ_FAILED', 'Product data could not be read.');
    return capture.result.value;
  }

  backend(t, args) {
    if (!t.snapshot || args.snapshot_id !== t.snapshot.id || t.snapshot.epoch !== t.epoch) {
      throw fault('STALE_SNAPSHOT', 'Page or snapshot changed. Read browser_snapshot again.');
    }
    const id = t.snapshot.refs.get(args.ref);
    if (!id) throw fault('REF_NOT_FOUND', 'Element is not in current snapshot.');
    return id;
  }

  async element(t, backendNodeId, functionDeclaration, values = [], { userGesture = false } = {}) {
    let resolved;
    try {
      resolved = await this.command(t, 'DOM.resolveNode', { backendNodeId });
    } catch (err) {
      if (/No node with given id found|Could not find node with given id|Node is detached from document|Cannot find context with specified id/i.test(String(err?.message || ''))) {
        throw fault('STALE_SNAPSHOT', 'Target element is no longer in the DOM (detached or page updated). Read a fresh browser_snapshot before retrying.');
      }
      throw err;
    }
    const { object } = resolved || {};
    if (!object?.objectId) {
      throw fault('STALE_SNAPSHOT', 'Target element could not be resolved in the DOM. Read a fresh browser_snapshot before retrying.');
    }
    try {
      const response = await this.command(t, 'Runtime.callFunctionOn', {
        objectId: object.objectId, functionDeclaration,
        arguments: values.map(value => ({ value })), returnByValue: true, awaitPromise: true,
        ...(userGesture ? { userGesture: true } : {}),
      });
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.text || 'Element action failed.');
      return response.result?.value;
    } finally {
      if (object.objectId) await this.command(t, 'Runtime.releaseObject', { objectId: object.objectId }).catch(() => {});
    }
  }

  async click(t, id, guard) {
    await this.withTabInput(t, async () => {
      const box = await this.element(t, id, `async function(){
        const parentOf=el=>el?(el.assignedSlot||el.parentElement||(typeof ShadowRoot!=='undefined'&&el.getRootNode?.() instanceof ShadowRoot?el.getRootNode().host:null)):null;
        const closestComposed=(el,sel)=>{for(let c=el;c;c=parentOf(c))if(c.nodeType===1&&c.matches?.(sel))return c;return null;};
        const containsComposed=(anc,node)=>{for(let c=node;c;c=parentOf(c))if(c===anc)return true;return false;};
        const deepElementFromPoint=(doc,x,y)=>{
          let cur=doc.elementFromPoint(x,y);
          const seen=new Set();
          while(cur&&cur.shadowRoot&&!seen.has(cur)){
            seen.add(cur);
            const inner=cur.shadowRoot.elementFromPoint(x,y);
            if(!inner||inner===cur)break;
            cur=inner;
          }
          return cur;
        };
        this.scrollIntoView({block:'center',inline:'center'});
        await Promise.race([new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))),new Promise(resolve=>setTimeout(resolve,250))]);
        const r=this.getBoundingClientRect();
        if(this.disabled || this.hasAttribute?.('disabled') || closestComposed(this,'[aria-disabled="true"],[inert]') || r.width<1 || r.height<1) return {blocked:'ELEMENT_NOT_INTERACTABLE'};
        const x=r.x+r.width/2,y=r.y+r.height/2;
        const front=deepElementFromPoint(this.ownerDocument,x,y);
        if(front && front!==this && !containsComposed(this,front)) return {blocked:'ELEMENT_COVERED'};
        return {x,y};
      }`);
      if (box?.blocked) throw fault(box.blocked, box.blocked === 'ELEMENT_COVERED'
        ? 'Element is covered. Read a fresh snapshot before choosing the next action.'
        : 'Element is disabled or hidden. Read a fresh snapshot when the page is ready.');
      guard();
      if (this.isBackgroundTab(t)) {
        await this.element(t, id, `function(){
          this.focus?.();
          if (typeof this.click === 'function') { this.click(); return; }
          this.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, cancelable: true, view: window }));
        }`, [], { userGesture: true });
        return;
      }
      await this.command(t, 'Input.dispatchMouseEvent', { type: 'mouseMoved', ...box });
      guard();
      await this.command(t, 'Input.dispatchMouseEvent', { type: 'mousePressed', ...box, button: 'left', clickCount: 1 });
      await this.command(t, 'Input.dispatchMouseEvent', { type: 'mouseReleased', ...box, button: 'left', clickCount: 1 });
    });
  }

  isBackgroundTab(t) {
    if (t.isPopup) {
      return !t.popupWindow || t.popupWindow.isDestroyed() || !t.popupWindow.isVisible();
    }
    if (typeof this.window.isMinimized === 'function' && this.window.isMinimized()) return true;
    if (typeof this.window.isVisible === 'function' && !this.window.isVisible()) return true;
    return t.id !== this.active;
  }

  async withTabInput(t, action) {
    return this.withTabRendering(t, async () => {
      await this.command(t, 'Emulation.setFocusEmulationEnabled', { enabled: true });
      try { return await action(); }
      finally { await this.command(t, 'Emulation.setFocusEmulationEnabled', { enabled: false }).catch(() => {}); }
    });
  }

  async withTabRendering(t, action) {
    this.renderingTabs.add(t.id);
    this.updateVisibility();
    try { return await action(); }
    finally {
      this.renderingTabs.delete(t.id);
      if (!this.window.isDestroyed()) this.updateVisibility();
    }
  }

  async pressKey(t, id, key, guard) {
    await this.withTabInput(t, async () => {
      await this.element(t, id, 'function(){this.focus()}');
      guard();
      if (key === 'Control+A') { t.view.webContents.selectAll(); return; }
      const isSpace = key === 'Space';
      if (isSpace && this.isBackgroundTab(t)) {
        await this.element(t, id, `function(){
          this.focus?.();
          const tag = (this.tagName || '').toLowerCase();
          const type = (this.type || '').toLowerCase();
          const role = (this.getAttribute?.('role') || '').toLowerCase();
          if ((tag === 'input' && (type === 'checkbox' || type === 'radio')) || tag === 'button' || ['checkbox','radio','switch','button'].includes(role)) {
            this.click?.();
          }
        }`);
        return;
      }
      const details = isSpace
        ? { key: ' ', code: 'Space', windowsVirtualKeyCode: virtualKeys.Space }
        : { key, code: key, windowsVirtualKeyCode: virtualKeys[key] };
      await this.command(t, 'Input.dispatchKeyEvent', { ...details, type: 'rawKeyDown' });
      try {
        if (key === 'Enter') await this.command(t, 'Input.dispatchKeyEvent', { ...details, type: 'char', text: '\r' });
        else if (isSpace) await this.command(t, 'Input.dispatchKeyEvent', { ...details, type: 'char', text: ' ' });
      } finally { await this.command(t, 'Input.dispatchKeyEvent', { ...details, type: 'keyUp' }); }
    });
  }

  async mutate(name, args, client, callback, persistResult = value => value, extraEntry = null) {
    if (extraEntry?.risk_tier !== 'read') this.assertProfileWritesAllowed(args);
    const key = client + ':' + args.request_id;
    const hash = createHash('sha256').update(JSON.stringify({ name, args })).digest('hex');
    const old = this.receiptStore.get(key);
    if (old) {
      if ((old.profile_id || 'default') !== (this.tabs.get(args.tab_id)?.profileId || this.surfaceRegistry.rows.get(args.surface_id)?.profile_id || args.profile_id || this.activeProfileId)) throw fault('REQUEST_CONFLICT', 'request_id belongs to another profile.');
      if (old.hash !== hash) throw fault('REQUEST_CONFLICT', 'request_id already used with different arguments.');
      if (old.status === 'claimed' || old.status === 'unknown') throw fault('OUTCOME_UNCERTAIN', 'Previous submission outcome is uncertain. Read page and receipts before another action.');
      if (old.error) throw fault(old.error.code, old.error.message);
      return { ...old.result, replayed: true };
    }
    const entry = {
      hash, request_id: args.request_id, tool: name, tab_id: args.tab_id,
      profile_id: this.tabs.get(args.tab_id)?.profileId || this.surfaceRegistry.rows.get(args.surface_id)?.profile_id || args.profile_id || this.activeProfileId,
      risk_tier: DEFAULT_TOOL_RISK_TIERS[name] || 'commit',
      client, status: 'claimed', at: new Date().toISOString(),
      ...(extraEntry || {}),
    };
    this.receiptStore.set(key, entry);
    this.save();
    const started = Date.now();
    let visual = { skipped_reason: 'inspection_failed' }, beforeThumb = null;
    try { visual = await this.visualContext(name, args); beforeThumb = await this.visualThumbnail(visual); } catch {}
    if (['browser_click','browser_fill','browser_select','browser_press_key','browser_scroll','browser_upload'].includes(name)) {
      // HUD geometry is independent of thumbnail recording and never reads values.
      try {
        const tab = this.tabs.get(args.tab_id); let rect = visual.target_rect;
        if (!rect && tab?.ready) {
          if (args.ref && tab.snapshot?.refs.has(args.ref)) rect = await this.element(tab, tab.snapshot.refs.get(args.ref), `function(){const r=this.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}}`);
          else if (name === 'browser_scroll') {
            const { result } = await this.command(tab, 'Runtime.evaluate', { returnByValue: true, expression: '({x:6,y:6,width:Math.max(2,innerWidth-12),height:Math.max(2,innerHeight-12)})' }, { timeoutMs: 1000 });
            rect = result.value;
          }
        }
        await showActionHud(tab?.view.webContents, { rect, client, action: name, epoch: tab?.epoch, color: this.profiles.require(entry.profile_id).color });
      } catch {}
    }
    try {
      this.assertHumanControl(args.tab_id || args.surface_id);
      if (extraEntry?.risk_tier !== 'read') this.assertProfileWritesAllowed(args);
      const result = await callback();
      entry.result = persistResult(result);
      entry.status = 'completed';
      this.save();
      this.emit();
      return result;
    } catch (error) {
      entry.error = { code: error.code || 'ACTION_FAILED', message: error.message };
      entry.status = error.outcomeUncertain || !error.code ? 'unknown' : 'failed';
      if (entry.status === 'unknown') {
        this.pause('uncertain_outcome', { request_id: args.request_id, tab_id: args.tab_id ?? null, tool: name, client });
      }
      this.save();
      this.emit();
      throw error;
    } finally {
      try {
        const after = await this.visualContext(name, args, true);
        const reason = visual.skipped_reason || after.skipped_reason || null;
        const afterThumb = reason ? null : await this.visualThumbnail(after);
        this.receiptStore.attachVisualEvidence(key, { skipped_reason: reason, before_thumb: reason ? null : beforeThumb, after_thumb: afterThumb, target_rect: visual.target_rect, duration_ms: Date.now() - started });
        this.emit();
      } catch {}
    }
  }

  enqueue(tabId, operation) {
    const result = (this.queues.get(tabId) ?? Promise.resolve()).then(operation);
    const tail = result.catch(() => {});
    this.queues.set(tabId, tail);
    void tail.then(() => { if (this.queues.get(tabId) === tail) this.queues.delete(tabId); });
    return result;
  }

  moduleToolTarget(name, args) {
    if (name === 'browser_module_call') {
      const module = this.moduleHost?.getModule(args.module_id);
      if (!module) throw fault('MODULE_NOT_FOUND', 'Module not found.');
      return { moduleId: module.id, toolName: args.tool, riskTier: module.permissions.max_risk_tier };
    }
    return this.moduleHost?.resolveTool(name) || null;
  }

  async execute(name, args, client, context = {}) {
    const generation = this.pauseGeneration;
    const moduleTarget = this.moduleToolTarget(name, args);
    const expectedModule = moduleTarget ? this.moduleHost.require(moduleTarget.moduleId) : null;
    if ((moduleTarget || name === 'browser_module_list') && !args.profile_id) args = { ...args, profile_id: this.activeProfileId };
    if (name === 'surface_open' && !args.profile_id) args = { ...args, profile_id: this.activeProfileId };
    if (['browser_click', 'browser_fill', 'browser_select', 'browser_press_key', 'browser_upload', 'browser_secret_copy'].includes(name)) {
      const { isMailboxUrl } = await import('./mail-tools.js');
      if (isMailboxUrl(this.get(args.tab_id).view.webContents.getURL())) throw fault('MAIL_USE_MAIL_TOOLS', '网页邮箱的 AI 写入已禁用。请用邮箱 MCP 工具起草，由用户在本机确认发送；网页登录和授权设置由用户操作。');
    }
    const mutation = this.toolDefinitions().some(([tool, , , writes]) => tool === name && writes);
    const run = async () => {
      if (mutation && name !== 'browser_pause' && generation !== this.pauseGeneration) {
        throw fault('PAUSED', 'A pause cancelled this queued action. Read the current page before continuing.');
      }
      if (mutation && (!moduleTarget || moduleTarget.riskTier !== 'read') && name !== 'browser_pause') this.assertProfileWritesAllowed(args);
      if (mutation) this.assertHumanControl(args.tab_id || args.surface_id);
      await this.authorizeProfileTool(name, args, client, context, mutation);
      if (mutation && (!moduleTarget || moduleTarget.riskTier !== 'read') && name !== 'browser_pause') this.assertProfileWritesAllowed(args);
      if (name === 'browser_module_list') return { modules: this.moduleHost?.listModules({ profileId: args.profile_id, kind: args.kind, includeDisabled: args.include_disabled }) ?? [], packs: this.moduleHost?.listPacks() ?? [] };
      if (moduleTarget) {
        if (this.paused && moduleTarget.riskTier !== 'read') throw fault('PAUSED', this.pauseMessage());
        return this.mutate(name, args, client, () => this.moduleHost.callModuleTool({ ...moduleTarget, expectedRow: expectedModule, args: args.args || {}, profileId: args.profile_id, client, remote: Boolean(context.remote) }),
          value => value, { module_id: moduleTarget.moduleId, risk_tier: moduleTarget.riskTier });
      }
      if (mutation) this.assertHumanControl(args.tab_id || args.surface_id);
      if (name.startsWith('surface_')) return this.surfaceTool(name, args, client);
      if (name.startsWith('browser_mail_')) {
        if (this.paused && ['browser_mail_draft', 'browser_mail_request_send'].includes(name)) throw fault('PAUSED', this.pauseMessage());
        const { callMailTool } = await import('./mail-tools.js');
        return callMailTool(this.mailManager, name, args);
      }
      return this.dispatch(name, args, client, context);
    };
    const scope = args.tab_id ?? (name.startsWith('browser_video_') ? this.active : null);
    if (name === 'surface_update') return this.enqueue('surface:' + args.surface_id, run);
    if (moduleTarget || name === 'browser_module_list' || name.startsWith('surface_') || name.startsWith('browser_watch_') || this.plugins.isUnscoped(name) ||
        ['browser_status', 'browser_tabs', 'browser_downloads', 'browser_receipt', 'browser_pause', 'browser_new_tab',
          'browser_collect_batch', 'browser_profiles', 'browser_profile_check', 'browser_profile_switch'].includes(name) ||
        (name === 'browser_secret_read' && scope === null)) {
      return run();
    }
    if (scope !== null) args = { ...args, tab_id: scope };
    return this.enqueue(scope, run);
  }

  async dispatch(name, args, client, context = {}) {
    this.clients.set(client, new Date().toISOString());
    this.emit();
    if (name === 'browser_receipt') {
      const prior = this.receiptStore.get(client + ':' + args.request_id);
      if (!prior) return { found: false, request_id: args.request_id };
      const { hash, ...receipt } = prior;
      return { found: true, ...receipt };
    }
    if (args.request_id) {
      const previous = this.receiptStore.get(client + ':' + args.request_id);
      if (previous) {
        if ((previous.profile_id || 'default') !== (this.tabs.get(args.tab_id)?.profileId || this.surfaceRegistry.rows.get(args.surface_id)?.profile_id || args.profile_id || this.activeProfileId)) throw fault('REQUEST_CONFLICT', 'request_id belongs to another profile.');
        const hash = createHash('sha256').update(JSON.stringify({ name, args })).digest('hex');
        if (previous.hash !== hash) throw fault('REQUEST_CONFLICT', 'request_id already used with different arguments.');
        if (previous.status === 'claimed' || previous.status === 'unknown') throw fault('OUTCOME_UNCERTAIN', 'Previous action outcome is uncertain. Read page and receipts.');
        if (previous.error) throw fault(previous.error.code, previous.error.message);
        return { ...previous.result, replayed: true };
      }
    }
    if (name === 'browser_status') return this.state();
    if (name === 'browser_tabs') return { tabs: this.state().tabs.filter(tab => (!args.profile_id || tab.profile_id === args.profile_id) &&
      this.policyEngine.evaluate({ profile: this.profiles.require(tab.profile_id), tool: name, client, remote: Boolean(context.remote), origin: tab.url, riskTier: 'read' }).decision === 'allow'), active: this.active };
    if (name === 'browser_profiles') return { profiles: this.state().profiles, active_profile_id: this.activeProfileId };
    if (name === 'browser_profile_check') return this.checkProfile(args.profile_id);
    if (name === 'browser_profile_switch') return this.mutate(name, args, client, () => this.switchProfile(args.profile_id));
    if (name === 'browser_downloads') return { downloads: args.tab_id ? this.downloads.filter(row => row.tab_id === args.tab_id) : this.downloads };
    if (name === 'browser_collect_batch') return this.collectBatch(args);
    if (name === 'browser_pause') { this.pause('human', { client }); return { paused: true }; }
    if (name === 'browser_secret_read') {
      try { return await this.readSecret(args, client, context); }
      finally { this.receiptStore.attachVisualEvidence('read:' + randomUUID(), { tool: name, profile_id: this.tabs.get(args.tab_id)?.profileId || this.activeProfileId, risk_tier: 'irreversible', skipped_reason: 'secret_tool' }); this.emit(); }
    }
    if (name.startsWith('browser_watch_')) return this.watches.call(name, args, client);

    const pluginResult = await this.plugins.dispatchTool(this, name, args, client);
    if (pluginResult.handled) return pluginResult.result;

    if (name === 'browser_new_tab') {
      if (this.paused) throw fault('PAUSED', this.pauseMessage());
      const generation = this.pauseGeneration;
      return this.mutate(name, args, client, async () => {
        const tab = await this.newTab(args.url, { activate: args.activate === true, profileId: args.profile_id });
        if (generation !== this.pauseGeneration) return { tab: this.describe(tab), lease_token: null, status: 'created_without_lease' };
        return this.claim(tab, client);
      });
    }
    if (name === 'browser_video_list' || name === 'browser_video_read') {
      return runVideoTool(this, this.get(args.tab_id ?? this.active), name, args, client);
    }
    const t = this.get(args.tab_id);
    if (name === 'browser_claim') return this.claim(t, client);
    if (name === 'browser_release') {
      this.requireLease(t, args, client, { autoAcquire: false }); t.lease = null; this.emit(); return { released: true };
    }
    if (name === 'browser_snapshot') return this.snapshot(t, args.max_nodes, true, args);
    if (name === 'browser_collect') return this.snapshot(t, args.max_nodes, false);
    if (name === 'browser_wait') {
      const deadline = Date.now() + args.timeout_ms;
      do {
        const snapshot = await this.snapshot(t, 400);
        if (snapshot.elements.some(n => n.name.includes(args.text))) return { matched: true, ...snapshot };
        await sleep(150);
      } while (Date.now() < deadline);
      throw fault('WAIT_TIMEOUT', 'Expected text did not appear. Inspect the current page; do not repeat the previous action blindly.');
    }
    if (name === 'browser_screenshot') {
      if (this.window.isMinimized()) {
        this.window.showInactive();
        await sleep(180);
      }
      const image = await this.withTabRendering(t, () => t.view.webContents.capturePage(undefined, { stayHidden: true }));
      if (image.isEmpty()) throw fault('FRAME_UNAVAILABLE', 'The selected tab has not produced a rendered frame. Use browser_collect for page data.');
      return { image: image.toPNG().toString('base64'), tab: this.describe(t) };
    }
    if (name === 'browser_secret_copy') {
      if (this.paused) throw fault('PAUSED', this.pauseMessage());
      if (t.lease?.expires > Date.now() && t.lease.client !== client) {
        throw fault('TAB_BUSY', 'Tab belongs to ' + t.lease.client + '. Use another tab or wait for release.');
      }
      const backend = this.backend(t, args);
      return this.copySecret(t, backend, args, client, context);
    }
    const guardControl = this.leaseGuard(t, args, client);
    if (name === 'browser_video_seek_frames') {
      return this.mutate(name, args, client, () => runVideoTool(this, t, name, args, client, guardControl),
        ({ media, ...summary }) => ({ ...summary, replay_has_attachments: false,
          next_action: 'No image bytes were stored in this receipt. Issue a new read only if more evidence is needed.' }));
    }
    const backend = args.ref ? this.backend(t, args) : null;
    if (name === 'browser_navigate') { this.validateUrl(args.url); this.assertProfileNetwork(t.profileId || 'default', args.url); }
    if (name === 'browser_upload') {
      for (const file of args.paths) if (!path.isAbsolute(file) || !fs.statSync(file).isFile()) throw fault('INVALID_FILE', 'Upload paths must be existing absolute files.');
    }
    return this.mutate(name, args, client, async () => {
      guardControl();
      if (name === 'browser_navigate') await this.navigate(t, args.url);
      else if (name === 'browser_click') await this.click(t, backend, guardControl);
      else if (name === 'browser_fill') {
        const result = await this.element(t, backend, `function(text){
        if(this.disabled || this.readOnly || this.type==='file') return 'not_editable';
        this.focus();this.scrollIntoView({block:'center'});
        if(this.isContentEditable) return 'contenteditable';
        else {
          const proto=this.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
          const setter=Object.getOwnPropertyDescriptor(proto,'value')?.set;
          if(!setter) return 'not_editable';
          const previous=this.value;
          setter.call(this,text);
          if(this.type==='number' && text!=='' && this.value==='') {
            setter.call(this,previous);
            return 'invalid_number';
          }
        }
        this.dispatchEvent(new Event('input',{bubbles:true}));
        this.dispatchEvent(new Event('change',{bubbles:true}));
        return 'ok';
        }`, [args.text]);
        if (result === 'not_editable') throw fault('ELEMENT_NOT_INTERACTABLE', 'Input is disabled, read-only, or not editable. Read a fresh snapshot.');
        if (result === 'invalid_number') throw fault('INVALID_NUMBER', 'Input requires a valid number.');
        if (result === 'contenteditable') {
          await this.withTabInput(t, async () => {
            const ceStatus = await this.element(t, backend, `function(){
              if(!this.isContentEditable || this.getAttribute('aria-readonly')==='true' ||
                 this.getAttribute('aria-disabled')==='true') return 'not_editable';
              this.focus();this.scrollIntoView({block:'center'});
              const range=this.ownerDocument.createRange();range.selectNodeContents(this);
              const selection=this.ownerDocument.getSelection();selection.removeAllRanges();selection.addRange(range);
              return 'ok';
            }`);
            if (ceStatus === 'not_editable') throw fault('ELEMENT_NOT_INTERACTABLE', 'Rich text editor is disabled or read-only.');
            guardControl();
            await t.view.webContents.insertText(args.text);
          });
        }
      }
      else if (name === 'browser_select') {
        const sel = await this.element(t, backend, `function(value){
          if(this.tagName!=='SELECT' || this.disabled) return { ok: false, error: 'NOT_A_SELECT' };
          const all = Array.from(this.options);
          const enabled = all.filter(o => !o.disabled);
          let matched = enabled.find(o => o.value === value);
          if (!matched) {
            const trimmed = String(value).trim();
            const byLabel = enabled.filter(o => (o.label || '').trim() === trimmed || (o.textContent || '').trim() === trimmed);
            if (byLabel.length === 1) matched = byLabel[0];
          }
          if (!matched) {
            return {
              ok: false,
              error: 'OPTION_NOT_FOUND',
              options: all.slice(0, 60).map(o => ({
                value: o.value,
                label: (o.textContent || o.label || '').trim().slice(0, 120),
                disabled: Boolean(o.disabled),
              })),
            };
          }
          this.value = matched.value;
          this.dispatchEvent(new Event('input',{bubbles:true}));
          this.dispatchEvent(new Event('change',{bubbles:true}));
          return { ok: true, value: matched.value };
        }`, [args.value]);
        if (!sel?.ok) {
          if (sel?.error === 'NOT_A_SELECT') {
            throw fault('ELEMENT_NOT_INTERACTABLE', 'Target element is not an enabled native <select>. For custom dropdowns (e.g. Ant Design), click to expand or use browser_press_key.');
          }
          const opts = Array.isArray(sel?.options) ? sel.options : [];
          const summary = opts.slice(0, 25).map(o => `${JSON.stringify(o.value)} (${o.label}${o.disabled ? ' [disabled]' : ''})`).join(', ');
          throw fault('OPTION_NOT_FOUND', `Option ${JSON.stringify(args.value)} not found. Available options (${opts.length}): ${summary}${opts.length > 25 ? ', ...' : ''}`);
        }
      }
      else if (name === 'browser_press_key') {
        await this.pressKey(t, backend, args.key, guardControl);
      } else if (name === 'browser_scroll') {
        await this.command(t, 'Runtime.evaluate', { expression: `window.scrollBy(${args.x},${args.y})` });
      } else if (name === 'browser_upload') {
        try {
          await this.command(t, 'DOM.setFileInputFiles', { backendNodeId: backend, files: args.paths });
        } catch (err) {
          if (/No node with given id found|Could not find node with given id|Node is detached from document/i.test(String(err?.message || ''))) {
            throw fault('STALE_SNAPSHOT', 'File input is no longer in the DOM. Read a fresh browser_snapshot before retrying.');
          }
          throw err;
        }
      } else if (name === 'browser_close_tab') {
        this.closeTab(t.id);
        return { closed: true, tab_id: t.id };
      } else throw fault('UNKNOWN_TOOL', name);
      await sleep(180);
      if (t.isPopup && !this.isTabAlive(t)) {
        return { closed: true, tab_id: t.id, popup: true, receipt: { request_id: args.request_id, tool: name, at: new Date().toISOString() } };
      }
      try {
        const snapshot = await this.snapshot(t);
        return { ...snapshot, receipt: { request_id: args.request_id, tool: name, at: new Date().toISOString() } };
      } catch (err) {
        if (t.isPopup && !this.isTabAlive(t)) {
          return { closed: true, tab_id: t.id, popup: true, receipt: { request_id: args.request_id, tool: name, at: new Date().toISOString() } };
        }
        throw err;
      }
    });
  }

  closeTab(id) {
    const t = this.tabs.get(id);
    if (!t) throw fault('TAB_NOT_FOUND', 'Tab no longer exists. List tabs again.');
    const orderedIds = [...this.tabs.keys()];
    const closedIndex = orderedIds.indexOf(id);
    this.watches.endTab(id, 'tab_closed');
    this.renderingTabs.delete(id);
    this.tabs.delete(id);
    try { t.cleanupParentHook?.(); } catch {}
    if (t.isPopup) {
      try {
        if (t.popupWindow && !t.popupWindow.isDestroyed()) t.popupWindow.close();
      } catch {}
    } else {
      try {
        if (!this.window.isDestroyed()) this.window.contentView.removeChildView(t.view);
      } catch {}
      try {
        if (t.view?.webContents && !t.view.webContents.isDestroyed()) t.view.webContents.close();
      } catch {}
    }
    if (this.active === id) this.active = this.pickAdjacentAliveTab(orderedIds, closedIndex);
    if (this.active && !this.window.isDestroyed()) this.activate(this.active);
    else if (!this.window.isDestroyed()) this.emit();
  }
}
