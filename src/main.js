import { app, BrowserWindow, clipboard, ipcMain, nativeImage, screen, session, shell, dialog, Notification, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';
import packageInfo from '../package.json' with { type: 'json' };
import { BrowserEngine, installEditMenu } from './engine.js';
import { SecretVault } from './secret-vault.js';
import { ModuleHost } from './module-host.js';
import { ContextBus } from './context-bus.js';
import { prepareModuleUiDocument } from './module-ui-document.js';
import { WorkflowKernel } from './workflow-kernel.js';
import { ApiConnectorRegistry } from './api-connector.js';
import { ProjectionIndex } from './projection-index.js';
import { BatchPlanner } from './batch-planner.js';
import { createCommandDeckRuntime } from '../modules/command-deck/runtime.js';
import { NetworkProviderRegistry, ByoProxyProvider, detectProxyCollisions, syncMcpNetworkProviders } from './network-provider.js';
import { ProxyCooldownStore, IpProviderRuntime } from './ip-provider-runtime.js';
import { WebMonitor, extractWebMonitorDocument } from './web-monitor.js';
import { createCommandDeckDesktop, DECK_UI_COMMANDS } from './command-deck-desktop.js';
import { ProfileStore } from './profiles.js';
import { LocalElectronRuntime } from './env-runtime.js';
import { PolicyEngine } from './policy-engine.js';
import { startService } from './service.js';
import { installSitePermissions } from './site-permissions.js';
import { resolveDataDir, resolveDownloadDir, appIdForMode, physicalRuntimeRoot, materializeCliRuntime, defaultServicePort, editionMode, sanitizeBrowserUserAgent } from './paths.js';
import { resolveLocale, resolveTheme, saveLocale, saveTheme } from './i18n.js';
import { applyNetworkProxy, resolveNetworkProxy } from './network-proxy.js';
import { createPluginHost, loadOptionalExtensionModule, resolveMode } from './plugins/index.js';
import { inspectMcpConnector, installMcpClient, uninstallMcpClient } from './mcp-connector.js';
import { UpdaterService,createElectronUpdaterAdapter } from './updater.js';
import { OnboardingStore } from './onboarding.js';
import { DependencyManager } from './dep-manager.js';
import {EXPORT_COMMANDS,resolveManagedExport,recordLocalExport,runExportAction,safeOpenExtension} from './export-actions.js';
import { createMailDesktop, MAIL_UI_COMMANDS } from './mail-desktop.js';
import { createDesktopCloudRelay, parseVamoonDeepLink } from './public-cloud-relay.js';

async function loadOptionalCommerceBridgeModule() {
  const candidate = new URL('../packs/commerce/desktop-bridge.js', import.meta.url);
  if (!fs.existsSync(candidate)) return null;
  return import(candidate.href);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.dirname(here);
const appIconIco = path.join(app.isPackaged ? physicalRuntimeRoot(app.getAppPath()) : projectRoot, 'build', 'icon.ico');
const appIconPng = path.join(projectRoot, 'build', 'icon.png');
const windowIcon = (process.platform === 'win32' && fs.existsSync(appIconIco))
  ? appIconIco
  : (fs.existsSync(appIconPng) ? appIconPng : undefined);

function argument(name) {
  const at = process.argv.indexOf(name);
  return at < 0 ? null : process.argv[at + 1];
}

const mode = app.isPackaged?(editionMode(packageInfo.vaEdition)||'oss'):resolveMode(argument('--mode'));
const dataDir = resolveDataDir({ explicitDir: argument('--data-dir'), mode });
const onboarding=new OnboardingStore(dataDir,packageInfo.version);
fs.mkdirSync(dataDir, { recursive: true });
app.setPath('userData', dataDir);
if (process.platform === 'win32') app.setAppUserModelId(appIdForMode(mode));
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

let window;
let mcpModal = null;
let engine;
let service;
let relay;
let cloudRelay;
let onboardingWindow;
let updater;
let commerceBridge = null;
let mailDesktop, commandDeckDesktop;
let profileWindow = null;
let profileEditorRequest = null;
let secretVault, profiles, envRuntime;
const PROXY_POOL_COMMANDS = new Set(['proxy-pool-import-formatted', 'proxy-pool-collisions', 'proxy-pool-list', 'proxy-pool-add', 'proxy-pool-import', 'proxy-pool-remove', 'proxy-pool-bind']);
const IP_PROVIDER_COMMANDS = new Set(['ip-provider-list','ip-provider-configure','ip-provider-save-key','ip-provider-clear-key','ip-provider-summary','ip-provider-sync',
  'ip-provider-catalog','ip-provider-cloud-instances','ip-provider-provision-instance','ip-provider-apply-safety',
  'ip-provider-release','ip-provider-cooldown-list','ip-provider-cooldown-clear','ip-provider-quote','ip-provider-acquire','ip-provider-renew']);
const MODULE_COMMANDS = new Set(['module-list', 'module-toggle', 'module-install-external', 'module-remove-external',
  'module-set-exposure', 'module-probe', 'module-set-token', 'module-clear-token', 'module-set-profile-enabled', 'module-slot-content']);
const fileEffects={openPath:file=>shell.openPath(file),showItemInFolder:file=>shell.showItemInFolder(file),writeText:value=>clipboard.writeText(value)};
// Node-only inspection for isolated source tests; never exposed through IPC or packaged builds.
export function desktopTestRuntime(){if(app.isPackaged)throw Error('PACKAGED_TEST_ACCESS_DENIED');return {engine,depManager,updater,asinMonitor:commerceBridge?.getAsinMonitor?.()??null,fileEffects,mailDesktop,commandDeckDesktop,profiles,envRuntime,profileWindow};}
const depManager = new DependencyManager(dataDir);
const runtimePath = path.join(dataDir, 'runtime.json');
const moduleUiFiles = new Map();
function moduleUiFile(name) {
  if (!moduleUiFiles.has(name)) moduleUiFiles.set(name, prepareModuleUiDocument(path.join(here, 'ui', name), dataDir));
  return moduleUiFiles.get(name);
}
const PROFILE_COMMANDS = new Set(['profile-preflight-open', 'profile-ack-drift', 'profile-list', 'profile-create', 'profile-update', 'profile-delete',
  'profile-switch', 'profile-check-egress', 'profile-set-proxy-auth', 'profile-clear-proxy-auth',
  'profile-modal-open', 'profile-modal-close', 'profile-filter']);
const PROFILE_SPACE_COMMANDS = new Set(['profile-dock-toggle', 'profile-select-space', 'profile-new-tab', 'profile-open-window', 'profile-reclaim-window']);

function isDetachedSender(event) { return engine.stage.detachedSender(event); }
async function detachedCommand(event, command, payload) {
  const row = isDetachedSender(event); if (!row) throw Error('Invalid UI sender');
  const profileId = engine.detachedState(row.id).profile.id;
  if (payload.profile_id && payload.profile_id !== profileId) throw Error('Invalid UI sender');
  const target = payload.tab_id || row.id;
  if (target !== row.id && engine.tabs.get(target)?.profileId !== profileId) throw Error('Invalid UI sender');
  if (command === 'detached-data') return { ...engine.detachedState(row.id), tab_id: row.id };
  if (command === 'detached-reclaim') return engine.stage.reclaim(row.id);
  if (command === 'detached-preflight') { const result = await profileCommand('profile-preflight-open', { profile_id: profileId }); window.show(); window.focus(); return result; }
  if (command === 'detached-new-tab') {
    const tab = await engine.newTab('about:blank', { profileId, activate: false });
    engine.stage.switchDetached(row.id, tab.id); engine.surfaceRegistry.require(tab.id).detached = true; engine.emit(); return { tab_id: tab.id };
  }
  if (command === 'detached-select-tab') { const result = engine.stage.switchDetached(row.id, target); engine.surfaceRegistry.require(target).detached = true; engine.emit(); return result; }
  if (command === 'detached-close-tab') { engine.closeTab(target); return { closed: true }; }
  throw Error('Invalid UI sender');
}

async function profileSpaceCommand(command, payload) {
  if (command === 'profile-dock-toggle') { engine.setProfileDockOpen(typeof payload.open === 'boolean' ? payload.open : !engine.profileDockOpen); return { open: engine.profileDockOpen }; }
  const profileId = payload.profile_id || engine.tabs.get(payload.tab_id)?.profileId;
  profiles.require(profileId);
  const tabs = [...engine.tabs.values()].filter(t => t.profileId === profileId && !t.isPopup && engine.isTabAlive(t)).sort((a, b) => (b.lastActivatedAt || 0) - (a.lastActivatedAt || 0));
  const detached = tabs.filter(t => engine.stage.detachedWindows.has(t.id)), attached = tabs.filter(t => !engine.stage.detachedWindows.has(t.id));
  if (payload.tab_id && !tabs.some(t => t.id === payload.tab_id)) throw Error('PROFILE_NOT_FOUND');
  if (command === 'profile-reclaim-window') {
    for (const tab of payload.tab_id ? tabs.filter(t => t.id === payload.tab_id) : detached) engine.stage.reclaim(tab.id);
    return { reclaimed: true };
  }
  engine.activeProfileId = profileId; engine.profileFilter = 'active';
  if (command === 'profile-select-space') {
    if (attached.length) engine.activate(attached[0].id);
    else if (detached.length) engine.activate(detached[0].id);
    else { engine.active = null; if (payload.open_if_empty === true) await engine.newTab('about:blank', { profileId }); }
  } else if (command === 'profile-new-tab') await engine.newTab(payload.url || 'about:blank', { profileId });
  else if (command === 'profile-open-window') {
    if (!payload.tab_id && detached.length) { const win = engine.stage.detachedWindows.get(detached[0].id).window; win.show(); win.focus(); }
    else { const tab = tabs.find(t => t.id === payload.tab_id) || attached[0] || await engine.newTab('about:blank', { profileId }); engine.detachSurface(tab.id); }
  }
  engine.layout(); engine.emit(); return { active_profile_id: profileId };
}

function profileUiState() {
  const state = engine.state();
  return { profiles: state.profiles, active_profile_id: state.active_profile_id, locale: engine.locale, theme: engine.theme };
}

async function profileCommand(command, payload = {}) {
  if (PROXY_POOL_COMMANDS.has(command)) {
    const pool = engine.proxyPool;
    if (command === 'proxy-pool-list') return { endpoints: pool.listEndpoints() };
    if (command === 'proxy-pool-add') return pool.add(payload);
    if (command === 'proxy-pool-import-formatted') return pool.importFormattedBatch(payload.text, payload.options);
    if (command === 'proxy-pool-collisions') return detectProxyCollisions(profiles.list(), pool.listEndpoints());
    if (command === 'proxy-pool-import') return pool.importBatch(payload.lines);
    if (command === 'proxy-pool-remove') {
      if (profiles.list().some(p => p.network.endpoint_ref === payload.endpoint_id)) throw Error('PROVIDER_ENDPOINT_IN_USE');
      return pool.remove(payload.endpoint_id, { cooldownStore: engine.cooldownStore, profileStore: profiles, cooldownDays: engine.ipProviderRuntime.cooldownDaysFor(pool.resolveEndpoint(payload.endpoint_id).provider_id) });
    }
    if (command === 'proxy-pool-bind') {
      const value = await pool.bindToProfile({ endpointId: payload.endpoint_id, profileId: payload.profile_id, profileStore: profiles, envRuntime, cooldownStore: engine.cooldownStore,
        allowCollision: payload.allowCollision === true, allowCooldownOverride: payload.allow_cooldown_override === true,
        cooldownDays: engine.ipProviderRuntime.cooldownDaysFor(pool.listEndpoints().find(r => r.id === profiles.require(payload.profile_id).network.endpoint_ref)?.provider_id) });
      engine.policyEngine.revokeProfile(payload.profile_id); engine.emit(); return value;
    }
  }
  if (command === 'profile-list') { const state = profileUiState(); if (profileEditorRequest) { state.profile_editor = profileEditorRequest; profileEditorRequest = null; } return state; }
  if (command === 'profile-modal-close') { profileWindow?.close(); return { closed: true }; }
  if (command === 'profile-modal-open') {
    if (payload.profile_id) profiles.require(payload.profile_id);
    profileEditorRequest = { profile_id: payload.profile_id || engine.activeProfileId, create: payload.create === true };
    if (profileWindow && !profileWindow.isDestroyed()) { profileWindow.webContents.send('browser-state', { ...profileUiState(), profile_editor: profileEditorRequest }); profileEditorRequest = null; profileWindow.show(); profileWindow.focus(); return { open: true }; }
    profileWindow = new BrowserWindow({ parent: window, title: engine.locale === 'en' ? 'Work profiles' : '工作身份',
      width: 1000, height: 800, minWidth: 760, minHeight: 600, autoHideMenuBar: true, frame: false, icon: windowIcon, resizable: true,
      backgroundColor: engine.theme === 'light' ? '#f3f4f7' : '#0c0d11',
      webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
    profileWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    profileWindow.webContents.on('will-navigate', event => event.preventDefault());
    profileWindow.on('closed', () => { profileWindow = null; });
    await profileWindow.loadFile(path.join(here, 'ui', 'profile-modal.html'));
    return { open: true };
  }
  if (command === 'profile-create') {
    const value = profiles.create(payload);
    engine.emit(); return profiles.describe(value.id);
  }
  if (command === 'profile-filter') {
    engine.profileFilter = payload.mode === 'active' ? 'active' : 'all'; engine.layout(); engine.emit(); return { mode: engine.profileFilter };
  }
  const id = payload.profile_id || payload.id;
  const profile = profiles.require(id);
  if (command === 'profile-switch') return engine.switchProfile(id);
  if (command === 'profile-check-egress') return engine.checkProfile(id);
  if (command === 'profile-ack-drift') { profiles.acknowledgeDrift(id); engine.emit(); return profiles.describe(id); }
  if (command === 'profile-preflight-open') {
    if (payload.placement !== undefined && !['tab','split_right'].includes(payload.placement)) throw Error('SURFACE_PLACEMENT_INVALID');
    if (!profile.egress_last_check) await engine.checkProfile(id);
    const report = await engine.buildProfilePreflight(id);
    const row = await engine.surfaceRegistry.open({ type: 'viewer', renderer: 'profile_preflight', profile_id: id,
      title: engine.locale === 'en' ? 'Environment checkup' : '环境体检', data: { report, locale: engine.locale }, placement: payload.placement || 'tab' }, 'local-ui');
    engine.window.contentView.addChildView(engine.surfaceRegistry.require(row.id).view); engine.stage.place(row.id, payload.placement || 'tab');
    engine.emit(); return { ...row, report };
  }
  if (command === 'profile-update') {
    profiles.update(id, payload.patch);
    engine.policyEngine.revokeProfile(id);
    await envRuntime.applyProxy(profiles.require(id));
    for (const tab of engine.tabs.values()) if (tab.profileId === id && engine.isTabAlive(tab)) {
      await envRuntime.applyTabCdpOverrides(tab.view.webContents, profiles.require(id));
    }
  } else if (command === 'profile-delete') {
    if (id === 'default') throw Error('PROFILE_DEFAULT_PROTECTED');
    if ([...engine.tabs.values()].some(tab => tab.profileId === id && engine.isTabAlive(tab))) throw Error('PROFILE_IN_USE');
    const target = envRuntime.find(id)?.session;
    const endpoint = engine.proxyPool.listEndpoints().find(r => r.id === profile.network.endpoint_ref);
    if (profile.network.mode === 'fixed_servers') engine.cooldownStore.recordRelease({ endpointId: profile.network.endpoint_ref, proxyRules: profile.network.proxy_rules,
      egressIp: profile.egress_last_check?.ip || endpoint?.last_ip, providerId: endpoint?.provider_id, externalId: endpoint?.external_id,
      profileId: id, profileName: profile.name, reason: 'profile_deleted', cooldownDays: engine.ipProviderRuntime.cooldownDaysFor(endpoint?.provider_id) });
    await target?.clearStorageData(); await target?.clearCache();
    if (fs.existsSync(path.join(dataDir, 'secrets.vault'))) await secretVault.delete('proxy/' + id);
    await envRuntime.resetProxyAuth(id);
    await engine.apiConnectors.clearProfile(id); engine.projectionIndex.clearProfile(id);
    profiles.remove(id); engine.policyEngine.revokeProfile(id); engine.agentPermissions.revokeProfile(id);
    engine.contextBus?.clearProfile(id); engine.moduleHost?.clearProfile(id);
    if (engine.activeProfileId === id) engine.activeProfileId = 'default';
  } else if (command === 'profile-set-proxy-auth') {
    if (typeof payload.username !== 'string' || typeof payload.password !== 'string' || !payload.username ||
        !payload.password || payload.username.length > 512 || payload.password.length > 4096 || /[\x00-\x1f\x7f]/.test(payload.username + payload.password)) throw Error('PROXY_CREDENTIAL_INVALID');
    await secretVault.set('proxy/' + id, { username: payload.username, password: payload.password });
    profiles.update(id, { network: { credential_ref: 'vault://proxy/' + id } });
    await envRuntime.resetProxyAuth(id);
    await envRuntime.applyProxy(profiles.require(id));
  } else if (command === 'profile-clear-proxy-auth') {
    await secretVault.delete('proxy/' + id);
    profiles.update(id, { network: { credential_ref: null } });
    await envRuntime.applyProxy(profiles.require(id));
  }
  engine.emit(); return command === 'profile-delete' ? { removed: true } : profiles.describe(id);
}

function broadcastDepProgress(progress) {
  if (window && !window.isDestroyed()) window.webContents.send('dep-progress', progress);
  if (mcpModal && !mcpModal.isDestroyed()) mcpModal.webContents.send('dep-progress', progress);
}

function saveTabs() {
  if (!engine) return;
  const urls = [];
  const tabs = [];
  let activeIndex = -1;
  for (const tab of engine.tabs.values()) {
    if (!tab || tab.isPopup || (tab.batchOwned && tab.id !== engine.active)) continue;
    try {
      // Capture once: Electron can detach the WebContentsView during shutdown.
      const contents = tab.view?.webContents;
      if (!contents || contents.isDestroyed()) continue;
      const url = contents.getURL();
      if (!url) continue;
      if (tab.id === engine.active) activeIndex = urls.length;
      urls.push(url);
      tabs.push({ url, profile_id: tab.profileId || 'default' });
    } catch {
      // One disposed tab must not discard the remaining restorable tabs.
    }
  }
  if (!urls.length) return;
  const target = path.join(dataDir, 'tabs.json');
  const temporary = path.join(dataDir, 'tabs.' + randomUUID() + '.tmp');
  let descriptor;
  let created = false;
  try {
    descriptor = fs.openSync(temporary, 'wx', 0o600);
    created = true;
    fs.writeFileSync(descriptor, JSON.stringify(engine.profiles ? { version: 2, tabs, urls, active_index: activeIndex } : { urls, active_index: activeIndex }));
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.renameSync(temporary, target);
  } catch (error) {
    console.warn('[tabs] Session save failed; keeping the last saved session:', error.code || error.message);
  } finally {
    if (descriptor !== undefined) { try { fs.closeSync(descriptor); } catch {} }
    if (created) { try { fs.unlinkSync(temporary); } catch {} }
  }
}

function buildConnectorInfo() {
  return inspectMcpConnector({
    mode,
    locale: engine?.locale || 'zh-CN',
    theme: engine?.theme || 'dark',
    projectRoot: cliProjectRoot(),
    endpoint: service ? 'http://127.0.0.1:' + service.port : null,
    toolCount: engine ? engine.toolDefinitions().length : 0,
    dataDir,
    activeClients: engine ? [...engine.clients.keys()] : [],
  });
}

function cliProjectRoot(){const root=path.dirname(here);return app.isPackaged&&process.platform==='linux'&&process.env.APPIMAGE?materializeCliRuntime(root,dataDir,packageInfo.version):root;}

function openMcpModal(initialTab = null) {
  if (!window || window.isDestroyed()) return { open: false };
  if (mcpModal && !mcpModal.isDestroyed()) {
    if (['hub', 'deps', 'modules'].includes(initialTab)) {
      void mcpModal.loadFile(moduleUiFile('mcp-modal.html'), { query: { tab: initialTab } });
    }
    mcpModal.show();
    mcpModal.focus();
    return { open: true };
  }
  const parentBounds = window.getBounds();
  const workArea = screen.getDisplayMatching(parentBounds).workArea;
  const modalWidth = Math.min(1000, parentBounds.width, workArea.width);
  const modalHeight = Math.min(724, workArea.height);
  const x = Math.max(workArea.x, Math.min(workArea.x + workArea.width - modalWidth, Math.round(parentBounds.x + (parentBounds.width - modalWidth) / 2)));
  const y = Math.max(workArea.y, Math.min(workArea.y + workArea.height - modalHeight, Math.round(parentBounds.y + (parentBounds.height - modalHeight) / 2)));

  mcpModal = new BrowserWindow({
    parent: onboardingWindow && !onboardingWindow.isDestroyed() ? onboardingWindow : window,
    modal: true,
    icon: windowIcon,
    width: modalWidth,
    height: modalHeight,
    x,
    y,
    resizable: false,
    minimizable: false,
    maximizable: false,
    frame: false,
    show: false,
    backgroundColor: engine?.theme === 'light' ? '#f3f4f7' : '#0c0d11',
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mcpModal.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mcpModal.webContents.on('will-navigate', event => event.preventDefault());
  mcpModal.once('ready-to-show', () => {
    if (mcpModal && !mcpModal.isDestroyed()) mcpModal.show();
  });
  mcpModal.on('closed', () => { mcpModal = null; });
  void mcpModal.loadFile(moduleUiFile('mcp-modal.html'), initialTab ? { query: { tab: initialTab } } : undefined);
  return { open: true };
}

function openOnboarding() {
  if(onboardingWindow&&!onboardingWindow.isDestroyed()){onboardingWindow.show();onboardingWindow.focus();return {open:true};}
  onboardingWindow=new BrowserWindow({parent:window,frame:false,icon:windowIcon,resizable:true,width:740,height:690,minWidth:540,minHeight:570,show:false,autoHideMenuBar:true,backgroundColor:engine.theme==='light'?'#f3f4f7':'#0c0d11',webPreferences:{preload:path.join(here,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  onboardingWindow.webContents.setWindowOpenHandler(()=>({action:'deny'}));onboardingWindow.webContents.on('will-navigate',e=>e.preventDefault());
  onboardingWindow.once('ready-to-show',()=>onboardingWindow?.show());onboardingWindow.on('closed',()=>{onboardingWindow=null;});
  void onboardingWindow.loadFile(path.join(here,'ui','onboarding-modal.html'));return {open:true};
}

let pendingDeepLinkUrl = process.argv.find(a => typeof a === 'string' && a.toLowerCase().startsWith('vamoon://')) || null;

async function handleVamoonDeepLink(rawUrl) {
  const parsed = parseVamoonDeepLink(rawUrl, process.argv.includes('--test-local-relay'));
  if (!parsed || !cloudRelay) return;
  try {
    await cloudRelay.claimSession(parsed.session, parsed.origin);
    if (Notification.isSupported()) {
      new Notification({
        title: 'VaMoon AI浏览器 -跨境电商',
        body: '已自动完成豆包 AI 安全配对连接，可返回豆包继续操作。',
      }).show();
    }
  } catch (err) {
    if (Notification.isSupported()) {
      new Notification({
        title: 'VaMoon AI浏览器 -跨境电商',
        body: '自动配对失败：' + (err?.message || '请稍后重试'),
      }).show();
    }
  }
}

app.on('open-url', (event, rawUrl) => {
  event.preventDefault();
  if (cloudRelay) void handleVamoonDeepLink(rawUrl);
  else pendingDeepLinkUrl = rawUrl;
});

app.on('second-instance', (_event, argv = []) => {
  window?.restore();
  window?.focus();
  const deepUrl = argv.find(a => typeof a === 'string' && a.toLowerCase().startsWith('vamoon://'));
  if (deepUrl) void handleVamoonDeepLink(deepUrl);
});

if (hasSingleInstanceLock) app.whenReady().then(async () => {
  if (process.platform === 'win32' && !argument('--data-dir') && mode === 'internal') {
    const programs = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
    const shortcut = path.join(programs, packageInfo.productName + '.lnk');
    try {
      fs.mkdirSync(programs, { recursive: true });
      const op = fs.existsSync(shortcut) ? 'update' : 'create';
      const installed = shell.writeShortcutLink(shortcut, op, {
        target: process.execPath, args: app.isPackaged?'':'"' + projectRoot + '"', cwd: projectRoot,
        icon: fs.existsSync(appIconIco) ? appIconIco : process.execPath, iconIndex: 0,
        description: packageInfo.productName, appUserModelId: appIdForMode(mode),
      });
      if (!installed) console.warn('Could not register browser notifications with Windows.');
    } catch { console.warn('Could not register browser notifications with Windows.'); }
  }

  const locale = resolveLocale({ explicitLang: argument('--lang'), dataDir });
  const theme = resolveTheme({ explicitTheme: argument('--theme'), dataDir });
  const downloadDir = resolveDownloadDir({
    explicitDir: argument('--download-dir'),
    electronDownloads: app.getPath('downloads'),
    mode,
  });

  window = new BrowserWindow({
    title: packageInfo.productName || 'VaMoon AI浏览器 -跨境电商',
    icon: windowIcon,
    width: 1480, height: 940, minWidth: 900, minHeight: 620,
    backgroundColor: theme === 'light' ? '#f3f4f7' : '#0c0d11',
    autoHideMenuBar: true,
    frame: false,
    resizable: true,
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: !app.isPackaged },
  });

  const networkProxy = resolveNetworkProxy({
    explicitMode: argument('--proxy-mode'),
    explicitRules: argument('--proxy-rules'),
    explicitBypass: argument('--proxy-bypass-rules'),
    dataDir,
  });
  secretVault = new SecretVault(dataDir, safeStorage);
  profiles = new ProfileStore(dataDir, { legacyProxyConfig: networkProxy });
  if (networkProxy.source === 'cli') profiles.update('default', { network: Object.fromEntries(
    ['mode','proxy_rules','bypass_rules'].map(key => [key, networkProxy[key]])) });
  const pendingProfileSessions = [];
  envRuntime = new LocalElectronRuntime({ secretVault, appRef: app,
    onSessionInit: (targetSession, profile) => {
      if (engine) initializeProfileSession(targetSession, profile);
      else pendingProfileSessions.push([targetSession, profile]);
    } });
  app.on('login', (event, contents, request, authInfo, callback) => {
    void envRuntime.handleProxyLogin(event, contents, request, authInfo, callback);
  });
  const browserSession = await envRuntime.ensureSession(profiles.require('default'));
  await applyNetworkProxy([session.defaultSession], profiles.require('default').network);
  const browserUserAgent = sanitizeBrowserUserAgent(browserSession.getUserAgent());
  app.userAgentFallback = browserUserAgent;
  const ext = mode === 'internal' ? await loadOptionalExtensionModule() : null;
  const extensionContext = ext?.createInternalSessionContext?.(browserSession) ?? {};
  const commerceBridgeMod = mode === 'core' ? null : await loadOptionalCommerceBridgeModule();
  const commerceStores = commerceBridgeMod ? commerceBridgeMod.createCommerceEngineStores({ dataDir, mode }) : { sop: null, productHub: null };
  const plugins = await createPluginHost({ mode, extensionContext });

  engine = new BrowserEngine(window, dataDir, state => {
    if (!window.isDestroyed()) window.webContents.send('browser-state', state);
    if(onboardingWindow&&!onboardingWindow.isDestroyed())onboardingWindow.webContents.send('browser-state',{locale:engine.locale,theme:engine.theme});
    if(profileWindow&&!profileWindow.isDestroyed())profileWindow.webContents.send('browser-state',profileUiState());
    commerceBridge?.onEngineState?.(state);
  }, { mode, locale, theme, plugins, sellerStar: extensionContext.sellerStar ?? null, networkProxy, profiles, envRuntime, policyEngine: new PolicyEngine(), sop: commerceStores.sop, productHub: commerceStores.productHub });
  mailDesktop = await createMailDesktop({ parent: window, here, dataDir, engine, windowIcon });
  engine.mailManager = mailDesktop.manager;
  engine.contextBus = new ContextBus();
  engine.moduleHost = new ModuleHost(dataDir, { secretVault, contextBus: engine.contextBus, getProfile: id => profiles.require(id),
    onChange: reason => {
      engine.invalidateToolRegistry('module:' + reason);
      if (engine.ipProviderRuntime && engine.moduleHost) { engine.ipProviderRuntime.syncMcpProviders(engine.moduleHost); syncMcpNetworkProviders({ registry: engine.networkProviders, moduleHost: engine.moduleHost }); }
      engine.emit();
    } });
  engine.moduleHost.registerManifest(JSON.parse(fs.readFileSync(path.join(projectRoot, 'modules/mailbox/vamoon-module.json'), 'utf8')));
  const workflowViews = new Map();
  engine.workflowKernel = new WorkflowKernel({ dataDir, emit: () => engine.emit(), onSurfaceUpdate: (data, job) => {
    if (engine.workflowKernel?.closed) return;
    let entry = workflowViews.get(job.id);
    if (!entry) { entry = { surface_id: null, pending: Promise.resolve() }; workflowViews.set(job.id, entry); }
    entry.pending = entry.pending.then(async () => {
      if (engine.workflowKernel?.closed) return;
      const viewData = data.gate === null ? { ...data, gate: undefined } : data;
      if (!entry.surface_id || !engine.surfaceRegistry.rows.has(entry.surface_id)) {
        const surface = await engine.surfaceRegistry.open({ type: 'workflow', profile_id: job.profile_id, title: data.title, data: viewData }, 'workflow-kernel');
        entry.surface_id = surface.id; engine.stage.place(surface.id, 'tab');
      } else await engine.surfaceRegistry.update(entry.surface_id, { data: viewData });
      engine.emit();
    }).catch(() => {});
    return entry.pending;
  } });
  engine.apiConnectors = new ApiConnectorRegistry({ dataDir, secretVault });
  engine.projectionIndex = new ProjectionIndex({ dataDir, contextBus: engine.contextBus, getProfile: id => profiles.require(id) });
  engine.batchPlanner = new BatchPlanner({ dataDir, workflowKernel: engine.workflowKernel, apiConnectors: engine.apiConnectors,
    getProfile: id => profiles.require(id), receiptStore: engine.receiptStore });
  let executeUiRef = null;
  commerceBridge = commerceBridgeMod ? commerceBridgeMod.createCommerceDesktopBridge({
    here, dataDir, downloadDir, mode, window, windowIcon, engine, profiles, depManager, onboarding, ext, extensionContext, fileEffects,
    executeUi: (cmd, pay) => executeUiRef(cmd, pay),
    getUpdater: () => updater,
  }) : null;
  commerceBridge?.registerConnectorsAndRules();
  commandDeckDesktop = createCommandDeckDesktop({ parent: window, here, engine, profiles, windowIcon, apiConnectors: engine.apiConnectors,
    projectionIndex: engine.projectionIndex, batchPlanner: engine.batchPlanner,
    seedDemoFn: commerceBridge?.seedDemoFn || null });
  engine.commandDeckDesktop = commandDeckDesktop;
  engine.moduleHost.registerManifest(JSON.parse(fs.readFileSync(path.join(projectRoot, 'modules/command-deck/vamoon-module.json'), 'utf8')), {
    baseDir: path.join(projectRoot, 'modules/command-deck'), runtime: createCommandDeckRuntime({ apiConnectors: engine.apiConnectors,
      projectionIndex: engine.projectionIndex, batchPlanner: engine.batchPlanner, profiles, onPlanProposed: plan => { commandDeckDesktop.open(plan.id); commandDeckDesktop.notify({ selected_plan_id: plan.id }); } }),
  });
  await engine.moduleHost.probeModule('mod-command-deck');
  engine.networkProviders = new NetworkProviderRegistry();
  engine.proxyPool = engine.networkProviders.register(new ByoProxyProvider(dataDir, { secretVault, probeFn: async (endpoint, options) => {
    const id = 'pool-check-' + randomUUID().slice(0, 8), runtime = new LocalElectronRuntime({ secretVault, appRef: app });
    const profile = profiles.build({ id, network: { mode: 'fixed_servers', proxy_rules: endpoint.proxy_rules, bypass_rules: endpoint.bypass_rules, fail_closed: endpoint.fail_closed } });
    profile.partition = 'temp:pool-check-' + id; let copied = false;
    try {
      if (endpoint.has_credential) { const credential = await secretVault.get('proxy-pool/' + endpoint.id); if (!credential) throw Error('PROXY_POOL_CREDENTIAL_INVALID');
        await secretVault.set('proxy/' + id, credential); copied = true; profile.network.credential_ref = 'vault://proxy/' + id; }
      return await runtime.checkEgress(profile, options);
    } finally { runtime.close(); if (copied) await secretVault.delete('proxy/' + id); }
  } }));
  engine.cooldownStore = new ProxyCooldownStore(dataDir);
  engine.ipProviderRuntime = new IpProviderRuntime({ dataDir, secretVault, proxyPool: engine.proxyPool, cooldownStore: engine.cooldownStore,
    profileStore: profiles, envRuntime, receiptStore: engine.receiptStore, policyEngine: engine.policyEngine });
  for (const id of ['generic-http','tencent-lighthouse','aliyun-swas','ipfoxy','kookeey']) {
    const manifestPath = path.join(projectRoot, 'modules/ip-providers', id, 'vamoon-module.json');
    if (!fs.existsSync(manifestPath)) continue;
    const runtime = engine.ipProviderRuntime;
    engine.networkProviders.register({ id, kind: 'adapter', capabilities: ['list','resolve','health','summary','sync','quote','acquire','renew','release'],
      listEndpoints: () => engine.proxyPool.listEndpoints().filter(r => r.provider_id === id),
      resolveEndpoint: ref => { const row = engine.proxyPool.resolveEndpoint(ref); if (row.provider_id !== id) throw Error('PROVIDER_ENDPOINT_INVALID'); return row; },
      checkHealth: (ref, options) => engine.proxyPool.checkHealth(ref, options), getAccountSummary: () => runtime.getAccountSummary(id), syncEndpoints: () => runtime.syncEndpoints(id),
      quoteOrder: options => runtime.quoteOrder(id, options), acquireEndpoint: options => runtime.acquireEndpoint(options), renewEndpoint: options => runtime.renewEndpoint(options), releaseEndpoint: options => runtime.releaseEndpoint({ ...options, providerId: id }) });
    engine.moduleHost.registerManifest(JSON.parse(fs.readFileSync(manifestPath, 'utf8')), { runtime: {
      listTools: () => ({ tools: [
        { name: 'list_endpoints', inputSchema: { type: 'object', additionalProperties: false } },
        { name: 'get_summary', inputSchema: { type: 'object', additionalProperties: false } },
        { name: 'sync_endpoints', inputSchema: { type: 'object', additionalProperties: false } },
        { name: 'quote_order', inputSchema: { type: 'object', properties: { action: { enum: ['acquire','renew'] }, params: { type: 'object' } }, required: ['action'], additionalProperties: false } },
        { name: 'acquire_endpoint', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
        { name: 'renew_endpoint', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
      ] }), callTool: ({name,arguments:args}) => {
        if (name === 'list_endpoints') return { endpoints: engine.proxyPool.listEndpoints().filter(r => r.provider_id === id) };
        if (name === 'get_summary') return runtime.getAccountSummary(id);
        if (name === 'sync_endpoints') return runtime.syncEndpoints(id);
        if (name === 'quote_order') return runtime.quoteOrder(id, { ...args, remote: true });
        return runtime.executePaidOrder({ remote: true });
      },
    } });
    await engine.moduleHost.probeModule('ip-provider-' + id);
  }
  const monitorManifest = JSON.parse(fs.readFileSync(path.join(projectRoot, 'modules/web-monitor/vamoon-module.json'), 'utf8'));
  engine.webMonitor = new WebMonitor({ dataDir, contextBus: engine.contextBus, permissions: monitorManifest.permissions, emit: () => engine.emit(), busy: () => engine.paused,
    read: async (target, { signal }) => {
      profiles.require(target.profile_id);
      if (!engine.active || signal.aborted) return { status: 'unavailable' };
      await engine.authorizeProfileTool('browser_new_tab', { profile_id: target.profile_id, url: target.url }, 'web-monitor', {}, true);
      if (signal.aborted) return { status: 'unavailable' };
      let tab, cancelled = false;
      const stop = () => { cancelled = true; if (tab && engine.tabs.has(tab.id)) engine.closeTab(tab.id); };
      signal.addEventListener('abort', stop, { once: true });
      try {
        tab = await engine.newTab(target.url, { activate: false, profileId: target.profile_id });
        if (cancelled) return { status: 'unavailable' };
        return await engine.evaluateProductDocument(tab, `(${extractWebMonitorDocument.toString()})(${JSON.stringify(target.selector)})`, { worldName: 'web-monitor' });
      } finally { signal.removeEventListener('abort', stop); stop(); }
    } });
  engine.moduleHost.registerManifest(monitorManifest, { baseDir: path.join(projectRoot, 'modules/web-monitor'), runtime: {
    listTools: () => ({ tools: [
      { name: 'list_targets', inputSchema: { type: 'object', additionalProperties: false } },
      { name: 'add_target', inputSchema: { type: 'object', properties: { url: { type: 'string' }, selector: { type: 'string' }, type: { type: 'string', enum: ['text', 'number', 'hash'] }, label: { type: 'string' }, interval_minutes: { type: 'number', minimum: 60 }, abs_delta: { type: 'number', minimum: 0 }, pct_delta: { type: 'number', minimum: 0 } }, required: ['url', 'selector', 'type'], additionalProperties: false } },
      { name: 'remove_target', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } },
      { name: 'list_alerts', inputSchema: { type: 'object', additionalProperties: false } },
      { name: 'run_checks', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, additionalProperties: false } },
    ] }), callTool: ({ name, arguments: args, profileId }) => {
      if (name === 'list_targets') return { targets: engine.webMonitor.listTargets({ profileId }) };
      if (name === 'add_target') return engine.webMonitor.addTarget({ ...args, profile_id: profileId });
      if (name === 'remove_target') return engine.webMonitor.removeTarget(args.id, { profileId });
      if (name === 'list_alerts') return { alerts: engine.webMonitor.listAlerts({ profileId }) };
      return engine.webMonitor.run({ profileId, targetId: args.id });
    },
  } });
  await engine.moduleHost.probeModule(monitorManifest.id);
  engine.moduleHost.registerManifest(JSON.parse(fs.readFileSync(path.join(projectRoot, 'modules/byo-proxy/vamoon-module.json'), 'utf8')), { runtime: {
    listTools: () => ({ tools: [
      { name: 'list_endpoints', inputSchema: { type: 'object', additionalProperties: false } },
      { name: 'add_endpoint', inputSchema: { type: 'object', properties: { proxy_rules: { type: 'string' }, label: { type: 'string' }, fail_closed: { type: 'boolean' } }, required: ['proxy_rules'], additionalProperties: false } },
      { name: 'import_endpoints', inputSchema: { type: 'object', properties: { lines: { type: 'string' } }, required: ['lines'], additionalProperties: false } },
      { name: 'remove_endpoint', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } },
      { name: 'check_health', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } },
      { name: 'bind_endpoint', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } },
    ] }), callTool: async ({ name, arguments: args, profileId, remote }) => {
      if (name === 'list_endpoints') return { endpoints: engine.proxyPool.listEndpoints() };
      if (name === 'add_endpoint') return engine.proxyPool.add(args);
      if (name === 'import_endpoints') return { endpoints: await engine.proxyPool.importBatch(args.lines) };
      if (name === 'remove_endpoint') {
        if (profiles.list().some(p => p.network.endpoint_ref === args.id)) throw Error('PROVIDER_ENDPOINT_IN_USE');
        return engine.proxyPool.remove(args.id, { cooldownStore: engine.cooldownStore, profileStore: profiles });
      }
      if (name === 'check_health') return engine.proxyPool.checkHealth(args.id);
      if (remote) throw Object.assign(Error('MODULE_PERMISSION_DENIED'), { code: 'MODULE_PERMISSION_DENIED' });
      return profileCommand('proxy-pool-bind', { endpoint_id: args.id, profile_id: profileId });
    },
  } });
  await engine.moduleHost.probeModule('mod-byo-proxy');
  if (commerceBridge) await commerceBridge.mountPack();
  await engine.moduleHost.refreshTokenPresence();
  for (const [targetSession, profile] of pendingProfileSessions) initializeProfileSession(targetSession, profile);
  engine.profileDownloadDir = id => {
    if (!/^[a-z][a-z0-9_-]{1,39}$/.test(id)) throw Error('PROFILE_ID_INVALID');
    const directory = id === 'default' ? downloadDir : path.join(downloadDir, 'profiles', id);
    fs.mkdirSync(directory, { recursive: true });
    return directory;
  };
  engine.managedExportRoots=[downloadDir,...['exports','VA-Reviews','VA-Model-Drafts','VA-Boutique-Reports','sample-drafts'].map(dir=>path.join(dataDir,dir))];

  window.on('resize', () => engine.layout());
  window.on('maximize', () => engine.layout());
  window.on('unmaximize', () => engine.layout());
  window.on('restore', () => engine.layout());
  window.on('close', saveTabs);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  installEditMenu(window, window.webContents, () => true, () => engine.locale);

  const MODAL_ALLOWED_COMMANDS = new Set([
    ...MODULE_COMMANDS,
    ...EXPORT_COMMANDS,
    ...(commerceBridge ? commerceBridge.MODAL_EXTRA_COMMANDS : []),
    'mcp-connector-info',
    'mcp-connector-install',
    'mcp-connector-uninstall',
    'mcp-connector-copy',
    'mcp-connector-open-demo',
    'mcp-connector-close',
    'cloud-relay-status',
    'cloud-relay-pair',
    'cloud-relay-disconnect',
    'dep-bind','dep-unbind','dep-diagnostics',
    'dep-list',
    'dep-check',
    'dep-install',
    'dep-cancel',
    'dep-uninstall',
    'dep-open-dir',
  ]);
  const ONBOARDING_COMMANDS=new Set(['onboarding-data','onboarding-mode','onboarding-sample','onboarding-remove-sample','onboarding-finish','onboarding-environment','onboarding-open-mcp']);

  ipcMain.handle('surface-submit', (event, encoded) => engine.surfaceRegistry.submit(event, encoded));
  ipcMain.handle('surface-info', event => engine.surfaceRegistry.info(event));
  const WINDOW_FRAME_COMMANDS = new Set(['self-window-minimize', 'self-window-toggle-maximize', 'self-window-close']);
  function windowFrameCommand(event, command) {
    const target = BrowserWindow.fromWebContents(event.sender);
    const registered = [window, profileWindow, mcpModal, onboardingWindow]
      .some(candidate => candidate && !candidate.isDestroyed() && candidate === target) || Boolean(commerceBridge?.hasWindow(target));
    if (!target || target.isDestroyed() || event.sender !== target.webContents || event.senderFrame !== target.webContents.mainFrame ||
        !(registered || mailDesktop?.isSender(event) || commandDeckDesktop?.isSender(event) || engine.stage?.detachedSender(event))) throw Error('Invalid UI sender');
    if (command === 'self-window-minimize' && target.isMinimizable()) target.minimize();
    if (command === 'self-window-toggle-maximize' && target.isMaximizable()) target.isMaximized() ? target.unmaximize() : target.maximize();
    if (command === 'self-window-close') target.close();
    return { ok: true };
  }
  ipcMain.handle('browser-ui', async (event, command, payload = {}) => {
    if (WINDOW_FRAME_COMMANDS.has(command)) return windowFrameCommand(event, command);
    if (command.startsWith('detached-')) return detachedCommand(event, command, payload);
    if (command.startsWith('overlay-')) return engine.overlayHost.command(event, command, payload);
    const isMainSender = event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame;
    const isModalSender = Boolean(mcpModal && !mcpModal.isDestroyed() &&
      event.sender === mcpModal.webContents && event.senderFrame === mcpModal.webContents.mainFrame);
    const isOnboardingSender=Boolean(onboardingWindow&&!onboardingWindow.isDestroyed()&&event.sender===onboardingWindow.webContents&&event.senderFrame===onboardingWindow.webContents.mainFrame);
    const commerceSender = commerceBridge ? commerceBridge.senderMatch(event, command) : { allowed: false, isPreviewSender: false };
    const isProfileSender = Boolean(profileWindow && !profileWindow.isDestroyed() && event.sender === profileWindow.webContents && event.senderFrame === profileWindow.webContents.mainFrame && (PROFILE_COMMANDS.has(command) || PROXY_POOL_COMMANDS.has(command) || IP_PROVIDER_COMMANDS.has(command)));
    if (IP_PROVIDER_COMMANDS.has(command)) {
      if (!isProfileSender) throw Error('Invalid UI sender');
      const runtime = engine.ipProviderRuntime, id = payload.provider_id;
      if (command === 'ip-provider-list') { runtime.syncMcpProviders(engine.moduleHost); return { providers: await runtime.list(), external: runtime.registry.list() }; }
      if (command === 'ip-provider-configure') return runtime.configure(id, payload.config || {});
      if (command === 'ip-provider-save-key') return runtime.saveApiKey(id, { apiKey: payload.api_key, apiSecret: payload.api_secret });
      if (command === 'ip-provider-clear-key') return runtime.clearApiKey(id);
      if (command === 'ip-provider-summary') return runtime.getAccountSummary(id);
      if (command === 'ip-provider-sync') return runtime.syncEndpoints(id);
      if (command === 'ip-provider-catalog') return runtime.listCatalog(id,{region:payload.region,country:payload.country});
      if (command === 'ip-provider-cloud-instances') return runtime.listCloudInstances(id,{region:payload.region,country:payload.country});
      if (command === 'ip-provider-provision-instance') { const result=await runtime.provisionCloudInstance(id,{instanceId:payload.instance_id,region:payload.region,country:payload.country,proto:payload.proto,allowCidr:payload.allow_cidr,allowAnyIp:payload.allow_any_ip === true,autoBindProfileId:payload.auto_bind_profile_id,enableSafety:payload.enable_safety !== false,safety:payload.safety,remote:payload.remote === true,actor:'local-ui'});engine.emit();return result; }
      if (command === 'ip-provider-apply-safety') { const result=await runtime.applySafety(payload.profile_id,payload.country,{...payload.safety,remote:payload.remote === true,actor:'local-ui'});engine.emit();return result; }
      if (command === 'ip-provider-cooldown-list') return { entries: engine.cooldownStore.list() };
      if (command === 'ip-provider-cooldown-clear') return engine.cooldownStore.clearEntry(payload.id);
      if (command === 'ip-provider-quote') return runtime.quoteOrder(id, { action: payload.action, params: payload.params });
      if (command === 'ip-provider-acquire' || command === 'ip-provider-renew') return runtime.executePaidOrder({ quoteId: payload.quote_id, quoteHash: payload.quote_hash, confirmed: payload.confirmed === true,
        remote: payload.remote === true, actor: 'local-ui', autoBindProfileId:payload.auto_bind_profile_id,expectedCountry:payload.expected_country,enableSafety:payload.enable_safety !== false,safety:payload.safety, action: command === 'ip-provider-acquire' ? 'acquire' : 'renew' });
      const result = await runtime.releaseEndpoint({ endpointId: payload.endpoint_id, providerId: id, profileId: payload.profile_id, callUpstream: payload.call_upstream === true, remote: payload.remote === true }); engine.emit(); return result;
    }
    if (DECK_UI_COMMANDS.has(command)) {
      if (command === 'deck-open' ? !isMainSender && !commandDeckDesktop.isSender(event) : !commandDeckDesktop.isSender(event)) throw Error('Invalid UI sender');
      return commandDeckDesktop.command(command, payload, event);
    }
    const isMailSender = mailDesktop?.isSender(event) && MAIL_UI_COMMANDS.has(command);
    if (!isMainSender && !(isOnboardingSender&&ONBOARDING_COMMANDS.has(command)) && !(isModalSender && MODAL_ALLOWED_COMMANDS.has(command)) &&
        !commerceSender.allowed && !isMailSender && !isProfileSender) {
      throw new Error('Invalid UI sender');
    }

    if (commerceSender.isPreviewSender) commerceBridge.validatePreviewSender(command, payload);
    try { return await executeUi(command, payload); }
    catch (error) {
      if (error.code === 'PROXY_IN_COOLDOWN') return { __profile_error: true, code: error.code, cooldown_matches: error.cooldown_matches };
      throw error;
    }
  });

  async function executeUi(command, payload = {}) {
    const result=await dispatchUi(command,payload);
    if(['sop-boutique-export-html','sop-boutique-export-pdf','sop-boutique-export','sop-boutique-export-brief','cad-render-views','monitor-export','discovery-export','dep-diagnostics'].includes(command)&&result?.path){
      const row=recordLocalExport(engine,result.path,command);if(result.json_path)recordLocalExport(engine,result.json_path,command);
      return {...result,path:row.path,filename:row.filename,export_id:row.id};
    }
    return result;
  }
  executeUiRef = executeUi;
  async function dispatchUi(command, payload = {}) {
    if (PROFILE_SPACE_COMMANDS.has(command)) return profileSpaceCommand(command, payload);
    if (MODULE_COMMANDS.has(command)) {
      const host = engine.moduleHost, id = payload.module_id, profileId = payload.profile_id || engine.activeProfileId;
      profiles.require(profileId);
      if (command === 'module-list') return { modules: host.listModules({ profileId, includeDisabled: true }), packs: host.listPacks(), profile_id: profileId, locale: engine.locale, theme: engine.theme };
      if (command === 'module-toggle') return payload.enabled ? host.enable(id) : host.disable(id);
      if (command === 'module-install-external') return host.installExternalManifest(payload.manifest, { uiDocuments: payload.ui_documents });
      if (command === 'module-remove-external') return host.removeExternalModule(id);
      if (command === 'module-set-exposure') return host.setToolExposure(id, payload.mode, payload.tools ?? null);
      if (command === 'module-probe') return host.probeModule(id);
      if (command === 'module-set-token') return host.setToken(id, payload.token);
      if (command === 'module-clear-token') return host.clearToken(id);
      if (command === 'module-set-profile-enabled') {
        host.require(id);
        const ids = host.profileModules.has(profileId) ? [...host.profileModules.get(profileId)] : host.listModules({ includeDisabled: true }).map(m => m.id);
        return host.setProfileModules(profileId, payload.enabled ? [...new Set([...ids, id])] : ids.filter(v => v !== id));
      }
      if (command === 'module-slot-content') {
        const row = host.require(id);
        if (!host.allowed(row, profileId)) throw Error('MODULE_PERMISSION_DENIED');
        const slot = row.manifest.ui_slots?.find((s, index) => (s.id || `${s.anchor}-${index}`) === payload.slot_id);
        if (!slot) throw Error('SLOT_NOT_FOUND');
        if (Object.hasOwn(row.uiDocuments, slot.entry)) return { html: row.uiDocuments[slot.entry] };
        if (!row.baseDir) return { html: '<h3>Module</h3><p>Use the module gateway to call available tools.</p>' };
        const base = row.baseDir instanceof URL ? fileURLToPath(row.baseDir) : row.baseDir;
        const file = fs.realpathSync(path.resolve(base, slot.entry.slice('sandbox://'.length)));
        const relative = path.relative(fs.realpathSync(base), file);
        if (relative.startsWith('..') || path.isAbsolute(relative) || fs.statSync(file).size > 262144) throw Error('SLOT_CONTENT_INVALID');
        return { html: fs.readFileSync(file, 'utf8') };
      }
    }
    if (command === 'approval-focus') { engine.overlayHost.raise(); engine.overlayHost.view?.webContents.focus(); return { focused: true }; }
    if (command === 'stage-layout') return engine.setStageLayout({ mode: payload.mode, slotIds: payload.slot_ids, splitRatio: payload.split_ratio });
    if (command === 'surface-detach') return engine.detachSurface(payload.surface_id || engine.stage.slotIds[0] || engine.active);
    if (command === 'surface-reclaim') return engine.stage.reclaim(payload.surface_id);
    if (command === 'surface-focus') { if (engine.tabs.has(payload.surface_id)) engine.activate(payload.surface_id); return engine.stage.place(payload.surface_id, 'tab'); }
    if (command === 'surface-close') { const id=payload.surface_id; if(engine.tabs.has(id))engine.closeTab(id);else{engine.stage.remove(id);const view=engine.surfaceView(id);if(view)window.contentView.removeChildView(view);engine.surfaceRegistry.remove(id);engine.layout();engine.emit();}return {closed:true}; }
    if (command === 'take-over') return engine.takeOverTab(payload.tab_id || payload.surface_id || engine.active);
    if (command === 'hand-back') return engine.handBackTab(payload.tab_id || payload.surface_id || engine.active);
    if (command === 'overview-data') return engine.overviewData();
    if (command === 'timeline-data') return { timeline: engine.receiptStore.listTimeline({ profileId: payload.profile_id }), profiles: engine.state().profiles };
    if (command === 'timeline-clear') { engine.receiptStore.clearTimeline(); engine.emit(); return { cleared: true }; }
    if (command === 'timeline-enabled') { engine.recordingEnabledByProfile.set(engine.activeProfileId, payload.enabled !== false); engine.emit(); return { enabled: payload.enabled !== false }; }
    if (PROFILE_COMMANDS.has(command) || PROXY_POOL_COMMANDS.has(command)) return profileCommand(command, payload);
    if (command === 'mail-open' || MAIL_UI_COMMANDS.has(command)) return mailDesktop.command(command, payload);
    if(EXPORT_COMMANDS.has(command))return runExportAction(command,payload.path,{roots:engine.managedExportRoots,effects:fileEffects});
    if(command==='updater-status')return updater.snapshot();
    if(command==='updater-set-channel')return updater.setChannel(payload.channel);
    if(command==='updater-check')return updater.check();
    if(command==='updater-download')return updater.download();
    if(command==='updater-install')return updater.installUpdate();
    if(updater?.installing&&['sellerstar-batch-start','sop-autopilot-start','dep-install'].includes(command))throw Error('UPDATE_INSTALLING');
    if(command==='onboarding-open')return openOnboarding();
    if(command==='onboarding-data')return {locale:engine.locale,theme:engine.theme,mode:engine.sop?.state?.mode || 'core',state:onboarding.state};
    if(command==='onboarding-environment') {
      const [deps,portal]=await Promise.all([depManager.listAll(),mode==='internal'&&engine.sellerStar?engine.sellerStar.status().catch(()=>({status:'login_required'})):null]);
      return {dependencies:deps.items.map(d=>({id:d.id,name:d.name,name_en:d.name_en,installed:d.installed})),configured_clients:buildConnectorInfo().clients.filter(c=>c.configured).length,...(mode==='internal'?{portal_status:portal?.status==='connected'?'connected':'login_required'}:{})};
    }
    if(command==='onboarding-open-mcp')return openMcpModal(payload.tab==='deps'?'deps':null);
    if(command==='onboarding-finish'){const state=onboarding.update(payload.skipped===true?{skipped:true}:{completed:true,skipped:false});const target=onboardingWindow;setTimeout(()=>{if(target&&!target.isDestroyed())target.close();},50);return state;}
    if(command==='dep-bind') {
      let binaryPath=payload.path;
      if(!binaryPath){const chosen=await dialog.showOpenDialog(mcpModal||window,{properties:['openFile'],title:engine.locale==='en'?'Choose existing executable':'选择已有可执行文件'});if(chosen.canceled)return {cancelled:true};binaryPath=chosen.filePaths[0];}
      return depManager.bindCustomPath(payload.id,binaryPath);
    }
    if(command==='dep-unbind')return depManager.unbindCustomPath(payload.id);
    if(command==='dep-diagnostics')return depManager.exportDiagnostics({version:packageInfo.version,mode,hub:engine.productHub ? engine.productHub.snapshot() : { services: [] },errors:{total:Object.values(engine.receiptStore.records).filter(r=>r.status==='failed').length},receipts:{total:Object.keys(engine.receiptStore.records).length+engine.receiptStore.archivedCount,unknown:Object.values(engine.receiptStore.records).filter(r=>['unknown','claimed'].includes(r.status)).length}});

    // ===== Self-Installing Local Dependency Manager (Consent-First) =====
    if (command === 'dep-list') return depManager.listAll();
    if (command === 'dep-check') return depManager.check(String(payload?.id || ''));
    if (command === 'dep-install') {
      const id = String(payload?.id || '');
      return depManager.install(id, {
        approved: payload?.approved === true,
        reason: payload?.reason || 'user_ui_confirmed',
        onProgress: progress => broadcastDepProgress(progress),
      });
    }
    if (command === 'dep-cancel') return depManager.cancel(String(payload?.id || ''));
    if (command === 'dep-uninstall') return depManager.uninstall(String(payload?.id || ''));
    if (command === 'dep-open-dir') {
      fs.mkdirSync(depManager.runtimesDir, { recursive: true });
      await shell.openPath(depManager.runtimesDir);
      return { opened: true, dir: depManager.runtimesDir };
    }

    if (commerceBridge) {
      const handled = await commerceBridge.handleCommand(command, payload);
      if (handled?.handled) return handled.result;
    }

    if (command === 'mcp-connector-open') return openMcpModal(payload?.tab || null);
    if (command === 'mcp-connector-close') {
      const target=mcpModal;
      // Reply before destroying the renderer that owns this invoke (Electron/Windows).
      setTimeout(()=>{if(target&&!target.isDestroyed())target.close();},50);
      return { closed: true };
    }
    if (command === 'mcp-connector-info') return buildConnectorInfo();
    if (command === 'mcp-connector-install') {
      const clientId = String(payload?.client || '');
      const result = installMcpClient({ client: clientId, mode, projectRoot: cliProjectRoot() });
      return { ...result, info: buildConnectorInfo() };
    }
    if (command === 'mcp-connector-uninstall') {
      const clientId = String(payload?.client || '');
      const result = uninstallMcpClient({ client: clientId, mode, projectRoot: cliProjectRoot() });
      return { ...result, info: buildConnectorInfo() };
    }
    if (command === 'mcp-connector-copy') {
      clipboard.writeText(String(payload?.text || ''));
      return { copied: true };
    }
    if (command === 'mcp-connector-open-demo') {
      if (!service) throw new Error('Local service not ready');
      return engine.newTab('http://127.0.0.1:' + service.port + '/demo').then(t => engine.describe(t));
    }
    if (command === 'cloud-relay-status') return cloudRelay ? cloudRelay.status() : { configured: false, connected: false };
    if (command === 'cloud-relay-pair') {
      if (!cloudRelay) throw new Error('Cloud relay not ready');
      return await cloudRelay.pair();
    }
    if (command === 'cloud-relay-disconnect') {
      return cloudRelay ? cloudRelay.disconnect() : { configured: false, connected: false };
    }

    if (command === 'state') return engine.state();
    if (command === 'set-panel-width') {
      const width = Number(payload.width);
      if (!Number.isFinite(width)) throw new Error('Invalid panel width');
      engine.panelWidth = width === 0 ? 0 : Math.max(300, Math.min(600, width));
      engine.layout();
      return { chrome_layout: engine.chromeLayout() };
    }
    if (['download-open','download-reveal','download-copy-path'].includes(command)) {
      const file = engine.downloads.find(row => row.id === payload.id);
      if (!file || file.state !== 'completed') throw new Error('EXPORT_PATH_DENIED');
      return runExportAction(command.replace('download-','export-'),file.path,{roots:engine.managedExportRoots,effects:fileEffects});
    }
    if (command === 'pause') { engine.pause(); return engine.state(); }
    if (command === 'resume') { engine.resume(); return engine.state(); }
    if (command === 'set-locale') {
      engine.locale = saveLocale(dataDir, payload.locale);
      engine.emit();
      return engine.state();
    }
    if (command === 'set-theme') {
      engine.theme = saveTheme(dataDir, payload.theme);
      window.setBackgroundColor(engine.theme === 'light' ? '#f3f4f7' : '#0c0d11');

      engine.emit();
      return engine.state();
    }
    if (command === 'toggle-sidebar') {
      engine.sidebarOpen = typeof payload.open === 'boolean' ? payload.open : !engine.sidebarOpen;
      engine.layout();
      engine.emit();
      return engine.state();
    }
    if (command === 'set-clipboard-default') {
      engine.setClipboardDefaultAllowed(payload.allowed);
      return engine.state();
    }
    if (command === 'set-agent-control') {
      engine.setAgentControlAutomatic(payload.automatic);
      return engine.state();
    }
    if (command === 'set-agent-secret-mode') {
      engine.agentPermissions.setMode(payload.mode);
      engine.emit();
      return engine.state();
    }
    if (command === 'set-agent-secret-block-remote') {
      engine.agentPermissions.setBlockRemote(Boolean(payload.blocked));
      engine.emit();
      return engine.state();
    }
    if (command === 'set-agent-secret-site-scope') {
      engine.agentPermissions.setSiteScope(payload.origin, payload.scope, Boolean(payload.allowed), engine.tabs.get(engine.active)?.profileId || engine.activeProfileId);
      engine.emit();
      return engine.state();
    }
    if (command === 'grant-agent-secret-temp') {
      const origin = payload.origin || '';
      const scopes = Array.isArray(payload.scopes) && payload.scopes.length ? payload.scopes : ['clipboard_read', 'protected_field_read'];
      const granted = engine.agentPermissions.grantTemporary(origin, scopes, payload.duration_ms, engine.tabs.get(engine.active)?.profileId || engine.activeProfileId);
      const delay = Math.max(1000, granted.expiresAt - Date.now() + 200);
      setTimeout(() => {
        if (engine.agentPermissions.pruneExpired()) engine.emit();
      }, delay).unref();
      engine.emit();
      return engine.state();
    }
    if (command === 'revoke-agent-secret-origin') {
      engine.agentPermissions.revokeOrigin(payload.origin, engine.tabs.get(engine.active)?.profileId || engine.activeProfileId);
      engine.emit();
      return engine.state();
    }
    if (command === 'revoke-agent-secret-all') {
      engine.agentPermissions.revokeAll();
      engine.emit();
      return engine.state();
    }
    if (command === 'clear-agent-secret-audit') {
      engine.agentPermissions.clearAudit();
      engine.emit();
      return engine.state();
    }
    if (command === 'new') return engine.newTab(payload.url || 'about:blank').then(t => engine.describe(t));

    if (engine.plugins.hasIpc(command)) {
      const handled = await engine.plugins.handleIpc(command, payload, { engine, window, downloadDir });
      if (handled.handled) return handled.result;
    }

    const tab = engine.get(payload.tab_id || engine.active);
    if (command === 'switch') return engine.activate(tab.id);
    if (command === 'set-site-permission') {
      await engine.sitePermissions.update(engine, window, tab, payload);
      return engine.state();
    }
    if (['toggle-clipboard', 'toggle-site-clipboard'].includes(command)) {
      engine.toggleClipboard(tab, command === 'toggle-site-clipboard');
      tab.view.webContents.focus();
      return engine.state();
    }
    tab.lease = null;
    tab.snapshot = null;
    return engine.enqueue(tab.id, async () => {
      engine.get(tab.id);
      tab.lease = null;
      tab.snapshot = null;
      if (command === 'navigate') await engine.navigate(tab, payload.url);
      else if (command === 'back' && tab.view.webContents.navigationHistory.canGoBack()) tab.view.webContents.navigationHistory.goBack();
      else if (command === 'forward' && tab.view.webContents.navigationHistory.canGoForward()) tab.view.webContents.navigationHistory.goForward();
      else if (command === 'reload') tab.view.webContents.reload();
      else if (command === 'zoom') tab.view.webContents.setZoomFactor(Math.max(0.5, Math.min(3, payload.zoom)));
      else if (command === 'close') engine.closeTab(tab.id);
      engine.emit();
      return engine.state();
    });
  }

  let updateAdapter=null;
  if(app.isPackaged&&fs.existsSync(path.join(process.resourcesPath,'app-update.yml'))){try{const lib=await import('electron-updater');updateAdapter=createElectronUpdaterAdapter((lib.default||lib).autoUpdater);}catch{}}
  updater=new UpdaterService({dataDir,version:packageInfo.version,engine,depManager,adapter:updateAdapter,emit:state=>{if(!window.isDestroyed())window.webContents.send('updater-state',state);}});
  updater.start();
  commerceBridge?.startBackgroundServices();
  function initializeProfileSession(targetSession, profile) {
  installSitePermissions(targetSession, engine, window);
  targetSession.on('will-download', (_event, item, contents) => {
    const profileDownloadDir = engine.profileDownloadDir(profile.id);
    if (!engine.managedExportRoots.includes(profileDownloadDir)) engine.managedExportRoots.push(profileDownloadDir);
    const filename = path.basename(item.getFilename()).replace(/[<>:"/\\|?*]/g, '_');
    const destination = path.join(profileDownloadDir, Date.now() + '-' + filename);
    item.setSavePath(destination);
    const tab = [...engine.tabs.values()].find(tab => tab.view.webContents === contents);
    const record = { id: randomBytes(8).toString('hex'), profile_id: profile.id, tab_id: tab?.id ?? null, filename, path: destination, state: 'progressing',can_open:safeOpenExtension(destination) };
    engine.downloads.push(record);
    engine.emit();
    item.once('done', (_ev, state) => { record.state = state; engine.emit(); });
  });

  }

  const token = randomBytes(32).toString('hex');
  const explicitPort=argument('--port');
  const serviceOpts = { getCloudRelay: () => cloudRelay };
  try{service=await startService(engine,token,explicitPort===null?defaultServicePort(mode):Number(explicitPort),serviceOpts);}
  catch(error){if(explicitPort!==null||error.code!=='EADDRINUSE')throw error;service=await startService(engine,token,0,serviceOpts);}
  fs.writeFileSync(runtimePath, JSON.stringify({
    pid: process.pid, endpoint: 'http://127.0.0.1:' + service.port, token, mode, started_at: new Date().toISOString(),
  }), { mode: 0o600 });

  if (app.isPackaged) {
    try { app.setAsDefaultProtocolClient('vamoon'); } catch {}
  }
  relay = ext?.maybeStartCloudRelay?.({
    dataDir, engine, testLocalRelay: process.argv.includes('--test-local-relay'),
  }) ?? null;
  cloudRelay = createDesktopCloudRelay({
    dataDir,
    engine,
    version: packageInfo.version,
    allowLoopback: process.argv.includes('--test-local-relay'),
  });
  if (pendingDeepLinkUrl) {
    const urlToHandle = pendingDeepLinkUrl;
    pendingDeepLinkUrl = null;
    setTimeout(() => { void handleVamoonDeepLink(urlToHandle); }, 400);
  }

  await window.loadFile(moduleUiFile('index.html'));
  let restore;
  try { restore = JSON.parse(fs.readFileSync(path.join(dataDir, 'tabs.json'), 'utf8')); } catch {}
  const restoreTabs = restore?.version === 2 && Array.isArray(restore.tabs)
    ? restore.tabs : (restore?.urls || []).map(url => ({ url, profile_id: 'default' }));
  if (restoreTabs.length) {
    const restored = [];
    for (const row of restoreTabs.slice(0, 100)) {
      try { restored.push(await engine.newTab(/^http:\/\/127\.0\.0\.1:\d+\/demo$/.test(row.url)
        ? 'http://127.0.0.1:' + service.port + '/demo' : row.url, { profileId: row.profile_id || 'default' })); }
      catch { restored.push(null); }
    }
    const active = restored[restore.active_index];
    if (active) engine.activate(active.id);
  }
  if (!engine.tabs.size) await engine.newTab('http://127.0.0.1:' + service.port + '/demo');
  engine.emit();
  if(onboarding.shouldOpen())openOnboarding();
  commerceBridge?.startTimers();
  const suppressed = commerceBridge ? commerceBridge.monitorSuppressed() : (process.env.VA_SKIP_MONITOR === '1' || Boolean(process.env.NODE_TEST_CONTEXT));
  if (!suppressed) engine.webMonitor.start();
  if (process.argv.includes('--test-minimize')) window.minimize();
  if (process.argv.includes('--open-mcp-modal')) setTimeout(() => openMcpModal(), 250);
  if (process.argv.includes('--open-mail')) setTimeout(() => mailDesktop.open(), 250);
}).catch(error => {
  fs.appendFileSync(path.join(dataDir, 'startup-error.log'), new Date().toISOString() + ' ' + error.stack + '\n');
  app.quit();
});

app.on('window-all-closed', () => { commandDeckDesktop?.close(); app.quit(); });
app.on('before-quit', () => {
  engine?.webMonitor?.close(); engine?.workflowKernel?.close();
  // Snapshot before plugin/child-window teardown can dispose tab contents.
  saveTabs();
  mailDesktop?.close();
  commandDeckDesktop?.close();
  if(profileWindow&&!profileWindow.isDestroyed())profileWindow.destroy();
  commerceBridge?.onBeforeQuit();
  updater?.close();if(onboardingWindow&&!onboardingWindow.isDestroyed())onboardingWindow.destroy();
  if (mcpModal && !mcpModal.isDestroyed()) mcpModal.destroy();
  relay?.close();
  cloudRelay?.close();
  envRuntime?.close();
  engine?.overlayHost.close();
  engine?.stage.close();
  engine?.surfaceRegistry.close();
  engine?.receiptStore.clearTimeline();
  engine?.watches.endAll('browser_closed');
  engine?.plugins.onBeforeQuit(engine);
  for (const file of moduleUiFiles.values()) {
    try { fs.unlinkSync(file); fs.rmdirSync(path.dirname(file)); } catch {}
  }
  moduleUiFiles.clear();
  service?.server.close();
  try {
    const live = JSON.parse(fs.readFileSync(runtimePath, 'utf8'));
    if (live.pid === process.pid) fs.unlinkSync(runtimePath);
  } catch {}
});
