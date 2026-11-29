import { app, BrowserWindow, clipboard, ipcMain, nativeImage, session, shell, dialog, Notification } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';
import packageInfo from '../package.json' with { type: 'json' };
import { BrowserEngine, installEditMenu } from './engine.js';
import { startService } from './service.js';
import { installSitePermissions } from './site-permissions.js';
import { resolveDataDir, resolveDownloadDir, appIdForMode, physicalRuntimeRoot, materializeCliRuntime, defaultServicePort, editionMode } from './paths.js';
import { resolveLocale, resolveTheme, saveLocale, saveTheme } from './i18n.js';
import { createPluginHost, loadOptionalExtensionModule, resolveMode } from './plugins/index.js';
import { inspectMcpConnector, installMcpClient, uninstallMcpClient } from './mcp-connector.js';
import { build1688SearchUrl, enrichDistributionItems, runBoutiqueTeardown } from './sop-engine.js';
import { build1688AgentPrompt, run1688McpSearch, runCadDraftMcp, runSafeSellMcpAudit, runSellerLensMcpAnalyze, testHubMcp } from './product-hub.js';
import { applyCadQueryCompileResult, generateModelDraft, inferDraftSpec } from './cad-draft-engine.js';
import { UpdaterService,createElectronUpdaterAdapter } from './updater.js';
import { AsinMonitor, MONITOR_COMMANDS, monitorSuppressed } from './asin-monitor.js';
import { OnboardingStore } from './onboarding.js';
import { DependencyManager } from './dep-manager.js';
import { SopAutopilot } from './sop-autopilot.js';
import { createSopAutopilotAdapter } from './sop-autopilot-adapter.js';
import { CadReviewService } from './cad-review.js';
import { createSafeSellDesignProvider } from './product-hub.js';
import { extractSourcingQuoteDocument, sourcingPageKind } from './sourcing-quote.js';
import { exportBoutiqueReview } from './report-exporter.js';
import { buildDifferentiationMatrix } from './differentiation.js';
import {EXPORT_COMMANDS,resolveManagedExport,recordLocalExport,runExportAction,safeOpenExtension} from './export-actions.js';
import {PREVIEW_COMMANDS,resolvePreviewRequest,resolveDraftPreview} from './preview.js';

const here = app.isPackaged ? path.join(physicalRuntimeRoot(app.getAppPath()),'src') : path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.dirname(here);
const appIconIco = path.join(projectRoot, 'build', 'icon.ico');
const appIconPng = path.join(projectRoot, 'build', 'icon.png');
const windowIcon = (process.platform === 'win32' && fs.existsSync(appIconIco))
  ? appIconIco
  : (fs.existsSync(appIconPng) ? appIconPng : undefined);

function titleBarOverlayOptions(theme) {
  return theme === 'light'
    ? { color: '#eeece7', symbolColor: '#2f2e2b', height: 43 }
    : { color: '#252523', symbolColor: '#c0bdb5', height: 43 };
}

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
if (!app.requestSingleInstanceLock()) app.quit();

let window;
let mcpModal = null;
let discoveryModal = null;
let lastDiscoveryData = null;
let lastDiscoveryFocusAsin = null;
let engine;
let service;
let relay;
let cadReview;
let boutiqueBoard;
let onboardingWindow;
let hubProbeTimer;
let updater;
let asinMonitor;
let monitorWindow;
let previewWindow,previewRequest,previewId;
const fileEffects={openPath:file=>shell.openPath(file),showItemInFolder:file=>shell.showItemInFolder(file),writeText:value=>clipboard.writeText(value)};
// Node-only inspection for isolated source tests; never exposed through IPC or packaged builds.
export function desktopTestRuntime(){if(app.isPackaged)throw Error('PACKAGED_TEST_ACCESS_DENIED');return {engine,depManager,updater,asinMonitor,fileEffects};}
const depManager = new DependencyManager(dataDir);
const runtimePath = path.join(dataDir, 'runtime.json');

function broadcastDepProgress(progress) {
  if (window && !window.isDestroyed()) window.webContents.send('dep-progress', progress);
  if (mcpModal && !mcpModal.isDestroyed()) mcpModal.webContents.send('dep-progress', progress);
}

function saveTabs() {
  if (!engine) return;
  const tabs = [...engine.tabs.values()].filter(t => !t.view.webContents.isDestroyed() && (!t.batchOwned || t.id === engine.active));
  if (!tabs.length) return;
  fs.writeFileSync(path.join(dataDir, 'tabs.json'), JSON.stringify({
    urls: tabs.map(t => t.view.webContents.getURL()),
    active_index: tabs.findIndex(t => t.id === engine.active),
  }), { mode: 0o600 });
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
    if (initialTab === 'hub' || initialTab === 'deps') {
      void mcpModal.loadFile(path.join(here, 'ui', 'mcp-modal.html'), { query: { tab: initialTab } });
    }
    mcpModal.show();
    mcpModal.focus();
    return { open: true };
  }
  const modalWidth = 860;
  const modalHeight = 724;
  const parentBounds = window.getBounds();
  const x = Math.round(parentBounds.x + (parentBounds.width - modalWidth) / 2);
  const y = Math.round(parentBounds.y + (parentBounds.height - modalHeight) / 2);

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
    backgroundColor: engine?.theme === 'light' ? '#f7f6f3' : '#1f1f1d',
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
  void mcpModal.loadFile(path.join(here, 'ui', 'mcp-modal.html'), initialTab ? { query: { tab: initialTab } } : undefined);
  return { open: true };
}

function openOnboarding() {
  if(onboardingWindow&&!onboardingWindow.isDestroyed()){onboardingWindow.show();onboardingWindow.focus();return {open:true};}
  onboardingWindow=new BrowserWindow({parent:window,width:740,height:690,minWidth:540,minHeight:570,show:false,autoHideMenuBar:true,backgroundColor:engine.theme==='light'?'#f7f6f3':'#252523',webPreferences:{preload:path.join(here,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  onboardingWindow.webContents.setWindowOpenHandler(()=>({action:'deny'}));onboardingWindow.webContents.on('will-navigate',e=>e.preventDefault());
  onboardingWindow.once('ready-to-show',()=>onboardingWindow?.show());onboardingWindow.on('closed',()=>{onboardingWindow=null;});
  void onboardingWindow.loadFile(path.join(here,'ui','onboarding-modal.html'));return {open:true};
}
function buildDiscoveryModalPayload() {
  const sopSnap = engine?.sop?.snapshot() ?? null;
  const rules = sopSnap?.distribution || {};
  const run = engine?.autopilot?.status();
  const restoringRun = run?.mode === 'distribution' && (!lastDiscoveryData || !['completed','cancelled','failed'].includes(run.state));
  const discovery = restoringRun ? {
    ...(lastDiscoveryData || {}), account: { status:'connected', tenant_id:run.tenant_id },
    items: run.rows.map((row,index)=>({...(lastDiscoveryData?.items?.find(i=>i.asin===row.item.asin)||{}),...row.item,rank:index+1})),
  } : lastDiscoveryData;
  const enrichedResult = discovery ? {
    ...discovery,
    items: enrichDistributionItems(discovery.items || [], rules).map(item=>{
      const row=restoringRun ? run.rows.find(r=>r.item.asin===item.asin) : null;
      if(!row) return item;
      return {...item, distribution_safe:['ready','override'].includes(row.outcome),
        safesell_verdict:row.outcome==='ready'?'可上':row.outcome==='override'?'人工放行':row.outcome==='rejected'?'命中风险':'部分未查成'};
    }),
  } : null;
  return {
    locale: engine?.locale || 'zh-CN',
    theme: engine?.theme || 'dark',
    mode,
    sellerstar_enabled: Boolean(engine?.plugins?.enabledPanels?.().includes('sellerstar-batch')),
    paused: Boolean(engine?.paused),
    focus_asin: lastDiscoveryFocusAsin,
    sop: sopSnap,
    autopilot: engine?.autopilot?.status() || null,
    result: enrichedResult,
  };
}

function pushDiscoveryModalState() {
  if (discoveryModal && !discoveryModal.isDestroyed()) {
    discoveryModal.webContents.send('browser-state', buildDiscoveryModalPayload());
  }
}

function previewState(){try{return {locale:engine.locale,theme:engine.theme,preview_id:previewId,preview:resolvePreviewRequest(previewRequest,{items:engine.sop.snapshot().boutique.items,monitors:asinMonitor.snapshot().items,roots:engine.managedExportRoots})};}catch{return {locale:engine.locale,theme:engine.theme,preview_id:previewId,error:'PREVIEW_SOURCE_UNAVAILABLE'};}}
function openPreview(request){
  const data=resolvePreviewRequest(request,{items:engine.sop.snapshot().boutique.items,monitors:asinMonitor.snapshot().items,roots:engine.managedExportRoots});
  previewRequest=data.type==='image'?{type:'image',item:data}:data.type==='monitor_trend'?{type:data.type,key:data.key,metric:data.metric}:{type:data.type,asin:data.asin};previewId=randomUUID();
  if(previewWindow&&!previewWindow.isDestroyed()){previewWindow.webContents.send('browser-state',previewState());previewWindow.show();previewWindow.focus();return {open:true};}
  previewWindow=new BrowserWindow({parent:window,width:1120,height:780,minWidth:720,minHeight:540,show:false,autoHideMenuBar:true,backgroundColor:engine.theme==='light'?'#f7f6f3':'#252523',webPreferences:{preload:path.join(here,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  previewWindow.webContents.setWindowOpenHandler(()=>({action:'deny'}));previewWindow.webContents.on('will-navigate',e=>e.preventDefault());previewWindow.once('ready-to-show',()=>previewWindow?.show());previewWindow.on('closed',()=>{previewWindow=null;previewRequest=null;});
  void previewWindow.loadFile(path.join(here,'ui','preview-modal.html'));return {open:true};
}
function monitorState() { return {locale:engine.locale,theme:engine.theme,monitor:asinMonitor.snapshot()}; }
function openMonitor() {
  if(monitorWindow&&!monitorWindow.isDestroyed()){monitorWindow.show();monitorWindow.focus();return {open:true};}
  monitorWindow=new BrowserWindow({parent:window,width:1180,height:820,minWidth:680,minHeight:580,show:false,autoHideMenuBar:true,backgroundColor:engine.theme==='light'?'#f7f6f3':'#252523',webPreferences:{preload:path.join(here,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  monitorWindow.webContents.setWindowOpenHandler(()=>({action:'deny'}));monitorWindow.webContents.on('will-navigate',e=>e.preventDefault());
  monitorWindow.once('ready-to-show',()=>monitorWindow?.show());monitorWindow.on('closed',()=>{monitorWindow=null;});
  void monitorWindow.loadFile(path.join(here,'ui','asin-monitor.html'));return {open:true};
}
function boardState() { return {locale:engine.locale,theme:engine.theme,sop:engine.sop.snapshot()}; }
function openBoutiqueBoard() {
  if(boutiqueBoard&&!boutiqueBoard.isDestroyed()){boutiqueBoard.show();boutiqueBoard.focus();return {open:true};}
  boutiqueBoard=new BrowserWindow({parent:window,width:1180,height:800,minWidth:650,minHeight:500,show:false,autoHideMenuBar:true,backgroundColor:engine.theme==='light'?'#f7f6f3':'#252523',
    webPreferences:{preload:path.join(here,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  boutiqueBoard.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  boutiqueBoard.webContents.on('will-navigate',event=>event.preventDefault());
  boutiqueBoard.once('ready-to-show',()=>boutiqueBoard?.show());
  boutiqueBoard.on('closed',()=>{boutiqueBoard=null;});
  void boutiqueBoard.loadFile(path.join(here,'ui','boutique-board.html'));return {open:true};
}

async function renderReviewPdf(file) {
  const reportSession=session.fromPartition('review-'+randomUUID());
  reportSession.setPermissionRequestHandler((_wc,_p,cb)=>cb(false));
  const allowed=pathToFileURL(file).href;
  reportSession.webRequest.onBeforeRequest((details,callback)=>callback({cancel:details.url!==allowed&&!details.url.startsWith('data:')}));
  const renderer=new BrowserWindow({show:false,width:794,height:1123,webPreferences:{session:reportSession,javascript:false,contextIsolation:true,nodeIntegration:false,sandbox:true}});
  renderer.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  renderer.webContents.on('will-navigate',event=>event.preventDefault());
  try {await renderer.loadFile(file);return await renderer.webContents.printToPDF({pageSize:'A4',printBackground:true,preferCSSPageSize:true});}
  finally{renderer.destroy();}
}

function openDiscoveryModal(result, focusAsin = null) {
  if (!window || window.isDestroyed()) return { open: false };
  if (result) lastDiscoveryData = result;
  lastDiscoveryFocusAsin = focusAsin || null;
  if (discoveryModal && !discoveryModal.isDestroyed()) {
    discoveryModal.webContents.send('browser-state', buildDiscoveryModalPayload());
    discoveryModal.show();
    discoveryModal.focus();
    return { open: true };
  }
  const modalWidth = 1080;
  const modalHeight = 736;
  const parentBounds = window.getBounds();
  const x = Math.round(parentBounds.x + (parentBounds.width - modalWidth) / 2);
  const y = Math.round(parentBounds.y + (parentBounds.height - modalHeight) / 2);

  discoveryModal = new BrowserWindow({
    parent: window,
    modal: true,
    icon: windowIcon,
    width: modalWidth,
    height: modalHeight,
    x,
    y,
    resizable: true,
    minWidth: 880,
    minHeight: 580,
    minimizable: false,
    maximizable: true,
    frame: false,
    show: false,
    backgroundColor: engine?.theme === 'light' ? '#f7f6f3' : '#1f1f1d',
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  discoveryModal.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  discoveryModal.webContents.on('will-navigate', event => event.preventDefault());
  discoveryModal.once('ready-to-show', () => {
    if (discoveryModal && !discoveryModal.isDestroyed()) discoveryModal.show();
  });
  discoveryModal.on('closed', () => { discoveryModal = null; });
  void discoveryModal.loadFile(path.join(here, 'ui', 'discovery-modal.html'));
  return { open: true };
}

app.on('second-instance', () => { window?.restore(); window?.focus(); });

app.whenReady().then(async () => {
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

  const isMac = process.platform === 'darwin';
  window = new BrowserWindow({
    title: mode === 'oss' ? 'VA Commerce Browser' : packageInfo.productName,
    icon: windowIcon,
    width: 1480, height: 940, minWidth: 900, minHeight: 620,
    backgroundColor: theme === 'light' ? '#f7f6f3' : '#1f1f1d',
    autoHideMenuBar: true,
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    ...(isMac
      ? { trafficLightPosition: { x: 14, y: 14 } }
      : { titleBarOverlay: titleBarOverlayOptions(theme) }),
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });

  const browserSession = session.fromPartition('persist:internal-browser');
  const ext = mode === 'internal' ? await loadOptionalExtensionModule() : null;
  const extensionContext = ext?.createInternalSessionContext?.(browserSession) ?? {};
  const plugins = await createPluginHost({ mode, extensionContext });

  engine = new BrowserEngine(window, dataDir, state => {
    if (!window.isDestroyed()) window.webContents.send('browser-state', state);
    if(boutiqueBoard&&!boutiqueBoard.isDestroyed())boutiqueBoard.webContents.send('browser-state',boardState());
    if(onboardingWindow&&!onboardingWindow.isDestroyed())onboardingWindow.webContents.send('browser-state',{locale:engine.locale,theme:engine.theme});
    if(monitorWindow&&!monitorWindow.isDestroyed())monitorWindow.webContents.send('browser-state',monitorState());
    if(previewWindow&&!previewWindow.isDestroyed())previewWindow.webContents.send('browser-state',previewState());
  }, { mode, locale, theme, plugins, sellerStar: extensionContext.sellerStar ?? null });
  engine.managedExportRoots=[downloadDir,...['exports','VA-Reviews','VA-Model-Drafts','VA-Boutique-Reports','sample-drafts'].map(dir=>path.join(dataDir,dir))];

  window.on('resize', () => engine.layout());
  window.on('maximize', () => engine.layout());
  window.on('unmaximize', () => engine.layout());
  window.on('close', saveTabs);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  installEditMenu(window, window.webContents, () => true, () => engine.locale);

  const MODAL_ALLOWED_COMMANDS = new Set([
    ...EXPORT_COMMANDS,
    'mcp-connector-info',
    'mcp-connector-install',
    'mcp-connector-uninstall',
    'mcp-connector-copy',
    'mcp-connector-open-demo',
    'mcp-connector-close',
    'hub-add','hub-remove','hub-probe-all','dep-bind','dep-unbind','dep-diagnostics',
    'hub-status',
    'hub-save',
    'hub-test',
    'sop-open-sellerstar',
    'dep-list',
    'dep-check',
    'dep-install',
    'dep-cancel',
    'dep-uninstall',
    'dep-open-dir',
  ]);

  const DISCOVERY_MODAL_COMMANDS = new Set([
    ...EXPORT_COMMANDS,'preview-open',
    'sop-autopilot-start', 'sop-autopilot-control', 'sop-autopilot-status',
    'discovery-modal-data',
    'discovery-modal-close',
    'discovery-modal-open-url',
    'discovery-export',
    'mcp-connector-copy',
    'sellerstar-batch-start',
    'sop-set-mode',
    'sop-update-rules',
    'sop-boutique-add',
    'sop-boutique-remove',
    'sop-open-boutique-workbench',
    'sop-open-sellerstar',
    'sop-batch-ip-check',
    'sop-ip-check',
  ]);
  const ONBOARDING_COMMANDS=new Set(['onboarding-data','onboarding-mode','onboarding-sample','onboarding-remove-sample','onboarding-finish','onboarding-environment','onboarding-open-mcp']);
  const BOARD_COMMANDS=new Set([...EXPORT_COMMANDS,'boutique-board-data','boutique-board-update','boutique-board-select','boutique-board-close','sop-boutique-export-html','sop-boutique-export-pdf']);

  ipcMain.handle('browser-ui', async (event, command, payload = {}) => {
    const isMainSender = event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame;
    const isModalSender = Boolean(mcpModal && !mcpModal.isDestroyed() &&
      event.sender === mcpModal.webContents && event.senderFrame === mcpModal.webContents.mainFrame);
    const isDiscoveryModalSender = Boolean(discoveryModal && !discoveryModal.isDestroyed() &&
      event.sender === discoveryModal.webContents && event.senderFrame === discoveryModal.webContents.mainFrame);
    const isBoardSender=Boolean(boutiqueBoard&&!boutiqueBoard.isDestroyed()&&event.sender===boutiqueBoard.webContents&&event.senderFrame===boutiqueBoard.webContents.mainFrame);
    const isOnboardingSender=Boolean(onboardingWindow&&!onboardingWindow.isDestroyed()&&event.sender===onboardingWindow.webContents&&event.senderFrame===onboardingWindow.webContents.mainFrame);
    const isMonitorSender=Boolean(monitorWindow&&!monitorWindow.isDestroyed()&&event.sender===monitorWindow.webContents&&event.senderFrame===monitorWindow.webContents.mainFrame);
    const isPreviewSender=Boolean(previewWindow&&!previewWindow.isDestroyed()&&event.sender===previewWindow.webContents&&event.senderFrame===previewWindow.webContents.mainFrame);
    if (!isMainSender && !(isOnboardingSender&&ONBOARDING_COMMANDS.has(command)) && !(isModalSender && MODAL_ALLOWED_COMMANDS.has(command)) &&
        !(isDiscoveryModalSender && DISCOVERY_MODAL_COMMANDS.has(command)) && !(isBoardSender&&BOARD_COMMANDS.has(command)) && !(isMonitorSender&&MONITOR_COMMANDS.has(command)) && !(isPreviewSender&&PREVIEW_COMMANDS.has(command))) {
      throw new Error('Invalid UI sender');
    }

    if(isPreviewSender){
      if(['cad-read-stl','cad-render-views'].includes(command)&&(!previewRequest?.type.startsWith('cad_')||payload.asin!==previewRequest.asin))throw Error('PREVIEW_COMMAND_DENIED');
      if(command==='monitor-export'&&(previewRequest?.type!=='monitor_trend'||payload.key!==previewRequest.key))throw Error('PREVIEW_COMMAND_DENIED');
    }
    return executeUi(command, payload);
  });

  async function executeUi(command, payload = {}) {
    const result=await dispatchUi(command,payload);
    if(['sop-boutique-export-html','sop-boutique-export-pdf','sop-boutique-export','sop-boutique-export-brief','cad-render-views','monitor-export','discovery-export','dep-diagnostics'].includes(command)&&result?.path){
      const row=recordLocalExport(engine,result.path,command);if(result.json_path)recordLocalExport(engine,result.json_path,command);
      return {...result,path:row.path,filename:row.filename,export_id:row.id};
    }
    return result;
  }
  async function dispatchUi(command, payload = {}) {
    if(EXPORT_COMMANDS.has(command))return runExportAction(command,payload.path,{roots:engine.managedExportRoots,effects:fileEffects});
    if(command==='preview-open')return openPreview(payload);
    if(command==='preview-data')return previewState();
    if(command==='preview-close'){const target=previewWindow;setTimeout(()=>{if(target&&!target.isDestroyed())target.close();},50);return {closed:true};}
    if(command==='monitor-open')return openMonitor();
    if(command==='monitor-data')return monitorState();
    if(command==='monitor-add'){
      const item=payload.boutique_asin?engine.sop.snapshot().boutique.items.find(i=>i.asin===payload.boutique_asin):payload;
      if(!item||item.is_sample)throw Error('MONITOR_REAL_PRODUCT_REQUIRED');
      asinMonitor.add(item);return monitorState();
    }
    if(command==='monitor-remove'){asinMonitor.remove(payload.key);return monitorState();}
    if(command==='monitor-settings'){asinMonitor.configure(payload);return monitorState();}
    if(command==='monitor-read'){asinMonitor.markRead();return monitorState();}
    if(command==='monitor-clear'){asinMonitor.clearHistory(payload.key);return monitorState();}
    if(command==='monitor-run'){const result=await asinMonitor.run(payload.key);return {...monitorState(),result:{status:result.status,checked:result.checked}};}
    if(command==='monitor-export')return asinMonitor.exportTrends(payload.format,payload.key);
    if(command==='monitor-open-product'){const item=asinMonitor.get(payload.key);const tab=await engine.newTab(item.url,{activate:true});return {tab_id:tab.id};}
    if(command==='monitor-boutique'){
      const item=asinMonitor.get(payload.key);engine.sop.addBoutiqueItem(item);engine.sop.selectBoutiqueItem(item.asin);engine.sop.setMode('boutique');engine.emit();
      window.webContents.send('browser-state',{...engine.state(),_focus_view:'boutique'});monitorWindow?.hide();window.show();window.focus();return {ok:true};
    }
    if(command==='monitor-close'){const target=monitorWindow;setTimeout(()=>{if(target&&!target.isDestroyed())target.close();},50);return {closed:true};}
    if(command==='updater-status')return updater.snapshot();
    if(command==='updater-set-channel')return updater.setChannel(payload.channel);
    if(command==='updater-check')return updater.check();
    if(command==='updater-download')return updater.download();
    if(command==='updater-install')return updater.installUpdate();
    if(updater?.installing&&['sellerstar-batch-start','sop-autopilot-start','dep-install'].includes(command))throw Error('UPDATE_INSTALLING');
    const sample=engine.sop.state.boutique.items.find(i=>i.asin===(payload.asin||payload.item?.asin))?.is_sample;
    if(sample&&['sop-autopilot-start','sop-ip-check','sop-boutique-analyze','sop-boutique-teardown','sop-cad-ip-recheck','sop-boutique-find-1688','sop-boutique-search-1688','sop-boutique-sellerlens','sop-sellerlens-analyze','sop-1688-handoff','sop-boutique-source-1688','sop-open-sellerstar'].includes(command))throw Error('SAMPLE_DEMO_ONLY');
    if(command==='onboarding-open')return openOnboarding();
    if(command==='onboarding-data')return {locale:engine.locale,theme:engine.theme,mode:engine.sop.state.mode,state:onboarding.state};
    if(command==='onboarding-mode'){if(!['boutique','distribution'].includes(payload.mode))throw Error('INVALID_MODE');engine.sop.setMode(payload.mode);engine.emit();return {mode:payload.mode};}
    if(command==='onboarding-environment') {
      const [deps,portal]=await Promise.all([depManager.listAll(),mode==='internal'&&engine.sellerStar?engine.sellerStar.status().catch(()=>({status:'login_required'})):null]);
      return {dependencies:deps.items.map(d=>({id:d.id,name:d.name,name_en:d.name_en,installed:d.installed})),configured_clients:buildConnectorInfo().clients.filter(c=>c.configured).length,...(mode==='internal'?{portal_status:portal?.status==='connected'?'connected':'login_required'}:{})};
    }
    if(command==='onboarding-open-mcp')return openMcpModal(payload.tab==='deps'?'deps':null);
    if(command==='onboarding-sample'){const sop=onboarding.loadSample(engine.sop);engine.emit();window.webContents.send('browser-state',{...engine.state(),_focus_view:'boutique'});return {sop};}
    if(command==='onboarding-remove-sample'){const sop=onboarding.removeSamples(engine.sop);engine.emit();return {sop};}
    if(command==='onboarding-finish'){const state=onboarding.update(payload.skipped===true?{skipped:true}:{completed:true,skipped:false});const target=onboardingWindow;setTimeout(()=>{if(target&&!target.isDestroyed())target.close();},50);return state;}
    if(command==='hub-add'){const result=engine.productHub.addCustomService(payload);engine.emit();return {...result,hub:engine.productHub.snapshot()};}
    if(command==='hub-remove'){engine.productHub.removeCustomService(payload.id);engine.emit();return engine.productHub.snapshot();}
    if(command==='hub-probe-all'){const results=await engine.productHub.probeAll();engine.emit();return {results,hub:engine.productHub.snapshot()};}
    if(command==='dep-bind') {
      let binaryPath=payload.path;
      if(!binaryPath){const chosen=await dialog.showOpenDialog(mcpModal||window,{properties:['openFile'],title:engine.locale==='en'?'Choose existing executable':'选择已有可执行文件'});if(chosen.canceled)return {cancelled:true};binaryPath=chosen.filePaths[0];}
      return depManager.bindCustomPath(payload.id,binaryPath);
    }
    if(command==='dep-unbind')return depManager.unbindCustomPath(payload.id);
    if(command==='dep-diagnostics')return depManager.exportDiagnostics({version:packageInfo.version,mode,hub:engine.productHub.snapshot(),errors:{total:Object.values(engine.receiptStore.records).filter(r=>r.status==='failed').length},receipts:{total:Object.keys(engine.receiptStore.records).length+engine.receiptStore.archivedCount,unknown:Object.values(engine.receiptStore.records).filter(r=>['unknown','claimed'].includes(r.status)).length}});

    if(command==='boutique-board-open')return openBoutiqueBoard();
    if(command==='boutique-board-data')return boardState();
    if(command==='boutique-board-close'){const target=boutiqueBoard;setTimeout(()=>{if(target&&!target.isDestroyed())target.close();},50);return {closed:true};}
    if(command==='boutique-board-update'){
      const patch={...(payload.stage!==undefined?{stage:payload.stage}:{}),...(typeof payload.archived==='boolean'?{archived:payload.archived}:{})};
      const sop=engine.sop.updateBoutiqueItem(payload.asin,patch);engine.emit();return {sop};
    }
    if(command==='boutique-board-select'){
      engine.sop.selectBoutiqueItem(payload.asin);engine.sop.setMode('boutique');engine.emit();
      window.webContents.send('browser-state',{...engine.state(),_focus_view:'boutique'});boutiqueBoard?.hide();window.show();window.focus();return {ok:true};
    }
    if(command==='sop-boutique-export-html'||command==='sop-boutique-export-pdf'){
      const item=engine.sop.snapshot().boutique.items.find(i=>i.asin===payload.asin);if(!item)throw Error('BOUTIQUE_ITEM_REQUIRED');
      return exportBoutiqueReview(item,{outputDir:path.join(downloadDir||dataDir,'VA-Reviews'),exportRoot:downloadDir||dataDir,roots:[downloadDir||dataDir,dataDir],format:command.endsWith('-pdf')?'pdf':'html',locale:engine.locale,renderPdf:renderReviewPdf});
    }
    if(command==='sop-diff-build'){
      const item=engine.sop.state.boutique.items.find(i=>i.asin===payload.asin);if(!item)throw Error('BOUTIQUE_ITEM_REQUIRED');
      const sop=engine.sop.updateBoutiqueItem(item.asin,{diff_matrix:buildDifferentiationMatrix(item)});engine.emit();return {sop};
    }
    if(command==='sop-diff-apply') {const result=engine.sop.applyDifferentiation(payload.asin,payload.spec);engine.emit();return result;}
    if (command === 'sellerstar-batch-start' && engine.autopilot?.status() && !['completed','cancelled','failed'].includes(engine.autopilot.status().state)) throw new Error('AUTOPILOT_FINAL_CONFIRMATION_REQUIRED');
    if (command === 'sop-autopilot-status') return engine.autopilot.status();
    if (command === 'sop-autopilot-control') return engine.autopilot.control(payload);
    if (command === 'sop-autopilot-start') {
      const items = payload.mode === 'boutique'
        ? engine.sop.state.boutique.items.filter(i => i.asin === payload.asin)
        : (lastDiscoveryData?.items || []);
      return engine.autopilot.start({ ...payload, items, tenant_id: payload.mode === 'distribution' ? lastDiscoveryData?.account?.tenant_id : null });
    }
    if (['cad-read-stl', 'cad-render-views', 'sop-cad-ip-recheck'].includes(command)) {
      if (!cadReview) cadReview = new CadReviewService({
        dataDir, sop: engine.sop, roots: [path.join(downloadDir || dataDir, 'VA-Model-Drafts'),path.join(dataDir,'sample-drafts')],
        paused: () => engine.paused || engine.receiptStore.hasUncertain(), emit: () => engine.emit(),
        provider: () => {
          if (!engine.productHub.isConfigured('safesellai')) throw new Error('CAD_SAFESELL_MCP_REQUIRED');
          return createSafeSellDesignProvider(engine.productHub.getRaw('safesellai'));
        },
      });
      const asin = String(payload.asin || '').trim().toUpperCase();
      if (command === 'cad-read-stl') return cadReview.read(asin);
      if (command === 'cad-render-views') {
        return cadReview.render(asin, async base64 => {
          const renderer = new BrowserWindow({ show: false, width: 1024, height: 768,
            webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'cad-offline-render' } });
          renderer.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
          renderer.webContents.on('will-navigate', e => e.preventDefault());
          try {
            await renderer.loadFile(path.join(here, 'ui', 'cad-render.html'));
            const uri = await renderer.webContents.executeJavaScript(`VaStl.renderToPng(${JSON.stringify(base64)})`);
            const image = nativeImage.createFromDataURL(uri);
            if (image.isEmpty() || image.getSize().width !== 1024 || image.getSize().height !== 768) throw new Error('CAD_RENDER_INVALID');
            return image.toPNG();
          } finally { renderer.destroy(); }
        });
      }
      if (payload.approved !== true) return cadReview.prepare(asin, payload.category);
      return cadReview.run({ ...payload, asin });
    }

    if (command === 'discovery-modal-open') return openDiscoveryModal(payload?.result || null, payload?.focus_asin || null);
    if (command === 'discovery-modal-data') return buildDiscoveryModalPayload();
    if (command === 'discovery-modal-close') {
      const target=discoveryModal;setTimeout(()=>{if(target&&!target.isDestroyed())target.close();},50);
      return { closed: true };
    }
    if (command === 'discovery-modal-open-url') {
      const targetUrl = engine.validateUrl(String(payload?.url || ''));
      const tab = await engine.newTab(targetUrl, { activate: true });
      if(payload?.close_modal!==false){const target=discoveryModal;setTimeout(()=>{if(target&&!target.isDestroyed())target.close();},50);}
      window.focus();
      return engine.describe(tab);
    }

    if (command === 'sop-set-mode') {
      const sop = engine.sop.setMode(payload?.mode);
      engine.emit();
      pushDiscoveryModalState();
      return sop;
    }
    if (command === 'sop-update-rules') {
      const sop = engine.sop.updateDistributionRules(payload || {});
      engine.emit();
      pushDiscoveryModalState();
      return sop;
    }
    if (command === 'sop-boutique-add') {
      const list = Array.isArray(payload?.items) ? payload.items : (payload?.item ? [payload.item] : []);
      let sop = engine.sop.snapshot();
      for (const item of list) sop = engine.sop.addBoutiqueItem(item);
      engine.emit();
      pushDiscoveryModalState();
      return sop;
    }
    if (command === 'sop-boutique-remove') {
      const sop = engine.sop.removeBoutiqueItem(payload?.asin);
      engine.emit();
      pushDiscoveryModalState();
      return sop;
    }
    if (command === 'sop-boutique-select') {
      const sop = engine.sop.selectBoutiqueItem(payload?.asin);
      engine.emit();
      return sop;
    }
    if (command === 'sop-boutique-update') {
      const sop = engine.sop.updateBoutiqueItem(payload?.asin, payload?.patch || {});
      engine.emit();
      return sop;
    }
    if (command === 'sop-boutique-teardown') {
      const targetAsin = String(payload?.asin || '').trim().toUpperCase();
      const item = engine.sop.state.boutique.items.find(i => i.asin === targetAsin);
      if (!item) throw new Error('Boutique item not found');
      const teardown = await runBoutiqueTeardown(engine, item);
      const sop = engine.sop.updateBoutiqueItem(targetAsin, { teardown });
      engine.emit();
      return { teardown, sop };
    }
    if (command === 'sop-boutique-source-1688') {
      const targetAsin = String(payload?.asin || '').trim().toUpperCase();
      const item = engine.sop.state.boutique.items.find(i => i.asin === targetAsin) || payload;
      const url = build1688SearchUrl(item);
      const tab = await engine.newTab(url, { activate: true });
      window.focus();
      return { url, tab: engine.describe(tab) };
    }
    if (command === 'sop-boutique-read-1688-tab') {
      const targetAsin = String(payload?.asin || '').trim().toUpperCase();
      const tab = engine.tabs.get(engine.active);
      if (!tab) return { status: 'no_tab' };
      const url = tab.view.webContents.getURL();
      if (!sourcingPageKind(url,extensionContext.sourcingOrigins||[])) return { status: 'not_1688' };
      const raw=await engine.evaluateProductDocument(tab,`(${extractSourcingQuoteDocument.toString()})()`,{worldName:'vamoon-sourcing-quote'});
      if(tab.view.webContents.getURL()!==url)return {status:'page_changed'};
      const result=engine.sop.applySourcingQuote(targetAsin,raw);
      engine.emit();
      return result;
    }
    if (command === 'sop-boutique-export-brief'||command==='sop-boutique-export') {
      return engine.sop.exportBrief(downloadDir || dataDir);
    }
    if (command === 'sop-open-boutique-workbench') {
      engine.sop.setMode('boutique');
      if (discoveryModal && !discoveryModal.isDestroyed()) discoveryModal.close();
      engine.emit();
      if (!window.isDestroyed()) {
        window.webContents.send('browser-state', { ...engine.state(), _focus_view: 'boutique' });
        window.focus();
      }
      return { ok: true };
    }
    if (command === 'sop-open-sellerstar') {
      if (discoveryModal && !discoveryModal.isDestroyed()) discoveryModal.close();
      if (engine.plugins.hasIpc('sellerstar-open')) {
        const res = await engine.plugins.handleIpc('sellerstar-open', {}, { engine, window, downloadDir });
        window.focus();
        return res.result;
      }
      return { ok: false };
    }

    // ===== Product MCP Hub & External Ecosystem Orchestrator (v0.8.0) =====
    if (command === 'hub-status') {
      let portal = { status: 'unavailable', tenant_name: '' };
      if (engine.sellerStar) {
        portal = await engine.sellerStar.status().catch(() => ({ status: 'login_required' }));
      }
      return engine.productHub.snapshot({
        portalConnected: portal.status === 'connected',
        portalTenant: portal.tenant_name || portal.tenant_id || '',
      });
    }
    if (command === 'hub-save') {
      const id = String(payload?.id || '');
      engine.productHub.update(id, payload || {});
      engine.emit();
      let portal = { status: 'unavailable', tenant_name: '' };
      if (engine.sellerStar) portal = await engine.sellerStar.status().catch(() => ({ status: 'login_required' }));
      return engine.productHub.snapshot({
        portalConnected: portal.status === 'connected',
        portalTenant: portal.tenant_name || portal.tenant_id || '',
      });
    }
    if(command==='hub-test') {
      const id=String(payload.id||'');engine.productHub.update(id,{...(payload.url!==undefined?{url:payload.url}:{}),...(payload.token?{token:payload.token}:{})});
      const tested=await engine.productHub.probe(id);engine.emit();return {...tested,hub:engine.productHub.snapshot()};
    }

    if (command === 'sop-ip-check') {
      const targetAsin = String(payload?.asin || '').trim().toUpperCase();
      const item = engine.sop.state.boutique.items.find(i => i.asin === targetAsin) || payload?.item;
      if (!item) throw new Error('找不到待查侵权的商品。');
      const dims = payload?.dims || { text: true, design: true, copyright: true, vision: true };
      let report;
      if (engine.productHub.isConfigured('safesellai')) {
        const res = await runSafeSellMcpAudit(engine.productHub.getRaw('safesellai'), [item], dims);
        report = res.results[0];
      } else if (engine.ecosystemBridge) {
        report = await engine.ecosystemBridge.runPortalIpFullCheck(item, dims);
      } else {
        throw new Error('请先在「MCP 连接器 → 产品 Hub」中配置 SafeSellAI MCP（https://safesellai.com/mcp + API Key），或在塞星中登录账号。');
      }
      if (engine.sop.state.boutique.items.some(i => i.asin === targetAsin)) {
        const checkedLabels = [];
        if (report.dims?.trademark_text?.scanned) checkedLabels.push('商标');
        if (report.dims?.design_patent?.scanned) checkedLabels.push('外观专利');
        if (report.dims?.copyright?.scanned) checkedLabels.push('版权');
        if (report.dims?.trademark_vision?.scanned) checkedLabels.push('图形商标');
        const sop = engine.sop.updateBoutiqueItem(targetAsin, {
          ip_report: report,
          compliance: {
            status: report.compliance_status || 'pending',
            checks: checkedLabels,
            note: `SafeSellAI (${report.verdict}) · ${report.checked_at?.slice(0, 16) || ''}`,
          },
        });
        engine.emit();
        return { report, sop };
      }
      return { report };
    }
    if (command === 'sop-batch-ip-check') {
      const targetItems = Array.isArray(payload?.items) && payload.items.length
        ? payload.items
        : (lastDiscoveryData?.items || []);
      if(targetItems.some(i=>i.is_sample||engine.sop.state.boutique.items.find(s=>s.asin===i.asin)?.is_sample))throw Error('SAMPLE_DEMO_ONLY');
      if (!targetItems.length) throw new Error('当前没有待检查的商品列表。');
      let scanRes;
      if (engine.productHub.isConfigured('safesellai')) {
        scanRes = await runSafeSellMcpAudit(engine.productHub.getRaw('safesellai'), targetItems, { text: true, design: false, copyright: false, vision: false });
      } else if (engine.ecosystemBridge) {
        scanRes = await engine.ecosystemBridge.runPortalBatchIpScan(targetItems);
      } else {
        throw new Error('请先登录塞星或在「产品 MCP Hub」中配置 SafeSellAI MCP。');
      }
      const byKey = new Map((scanRes.results || []).map(r => [String(r.key), r]));
      if (lastDiscoveryData?.items?.length) {
        for (const it of lastDiscoveryData.items) {
          const hit = byKey.get(it.asin);
          if (hit) {
            it.safesell_verdict = hit.verdict;
            it.safesell_hits = hit.hits || [];
          }
        }
        pushDiscoveryModalState();
      }
      return scanRes;
    }
    if (command === 'sop-sellerlens-analyze') {
      const targetAsin = String(payload?.asin || '').trim().toUpperCase();
      const item = engine.sop.state.boutique.items.find(i => i.asin === targetAsin);
      if (!item) throw new Error('找不到精品候选商品。');
      const kw = String(payload?.keyword || item.keyword || item.title || '').trim().split(/\s+/).slice(0, 5).join(' ');
      let slReport;
      if (engine.productHub.isConfigured('sellerlens')) {
        slReport = await runSellerLensMcpAnalyze(engine.productHub.getRaw('sellerlens'), kw, 'US');
      } else if (engine.ecosystemBridge) {
        slReport = await engine.ecosystemBridge.runPortalSellerLensAnalyze(
          { ...item, keyword: kw },
          lastDiscoveryData?.items || []
        );
      } else {
        throw new Error('请先在「MCP 连接器 → 产品 Hub」配置 SellerLens MCP 地址，或登录塞星账号复用 SellerLens 选品引擎。');
      }
      const sop = engine.sop.updateBoutiqueItem(targetAsin, { sellerlens: slReport });
      engine.emit();
      return { sellerlens: slReport, sop };
    }
    if (command === 'sop-1688-handoff') {
      const targetAsin = String(payload?.asin || '').trim().toUpperCase();
      const item = engine.sop.state.boutique.items.find(i => i.asin === targetAsin) || payload;
      if (!item) throw new Error('找不到商品信息。');
      if (payload?.mode === 'agent_prompt') {
        const prompt = build1688AgentPrompt(item);
        clipboard.writeText(prompt);
        return { mode: 'agent_prompt', copied: true, prompt };
      }
      if (engine.productHub.isConfigured('sourcing_1688')) {
        const mcpRes = await run1688McpSearch(engine.productHub.getRaw('sourcing_1688'), item);
        if (engine.sop.state.boutique.items.some(i => i.asin === targetAsin)) {
          engine.sop.updateBoutiqueItem(targetAsin, { sourcing_handoff: mcpRes });
          engine.emit();
        }
        return mcpRes;
      }
      if (engine.ecosystemBridge) {
        const handoff = await engine.ecosystemBridge.runPortal1688Handoff(item);
        if (engine.sop.state.boutique.items.some(i => i.asin === targetAsin)) {
          engine.sop.updateBoutiqueItem(targetAsin, { sourcing_handoff: handoff, sourcing_url: handoff.portal_url });
          engine.emit();
        }
        if (handoff.portal_url) {
          await engine.newTab(handoff.portal_url, { activate: true });
          window.focus();
        }
        return handoff;
      }
      const prompt = build1688AgentPrompt(item);
      clipboard.writeText(prompt);
      return { mode: 'agent_prompt_fallback', copied: true, prompt, message: '已复制 1688 Skill / Agent 寻源指令到剪贴板。' };
    }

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

    // ===== Parametric CAD Model Draft (STEP / STL / DXF / DFM / RFQ) =====
    if (command === 'sop-cad-infer') {
      const targetAsin = String(payload?.asin || '').trim().toUpperCase();
      const item = engine.sop.state.boutique.items.find(i => i.asin === targetAsin) || payload || {};
      return item.cad_spec || inferDraftSpec(item);
    }
    if (command === 'sop-cad-generate') {
      const targetAsin = String(payload?.asin || '').trim().toUpperCase();
      const item = engine.sop.state.boutique.items.find(i => i.asin === targetAsin);
      const requestedEngine = String(payload?.engine || 'auto'); // 'auto' | 'builtin' | 'cadquery'
      const baseSpec = item ? inferDraftSpec(item) : {};
      const mergedSpec = {
        ...baseSpec,
        ...(item?.cad_spec||{}),
        ...(payload?.spec || {}),
        asin: targetAsin || payload?.spec?.asin || baseSpec.asin || '',
        title: item?.title || payload?.spec?.title || baseSpec.title || '',
        diff_note: item?.diff_note || payload?.spec?.diff_note || baseSpec.diff_note || '',
        diff_matrix:item?buildDifferentiationMatrix(item):[],
      };

      // If customer explicitly requested CadQuery OCCT precision kernel and it is missing,
      // return structured missing_dependency so UI asks customer consent before installing & auto-resuming.
      let cadDep = null;
      if (!engine.productHub.isConfigured('cad_draft') && requestedEngine !== 'builtin') {
        cadDep = await depManager.check('cadquery');
        if (requestedEngine === 'cadquery' && !cadDep.installed) {
          return {
            ok: false,
            missing_dependency: cadDep,
            pending_action: { command: 'sop-cad-generate', payload: { ...payload, engine: 'cadquery' } },
          };
        }
      }

      const outDir = path.join(downloadDir || dataDir, 'VA-Model-Drafts');
      let draft;
      if (engine.productHub.isConfigured('cad_draft') && !item?.is_sample) {
        draft = await runCadDraftMcp(engine.productHub.getRaw('cad_draft'), mergedSpec);
      } else {
        draft = generateModelDraft(mergedSpec, outDir);
        if (cadDep?.installed && (requestedEngine === 'cadquery' || requestedEngine === 'auto')) {
          try {
            const occt = await depManager.compileCadQueryDraft(draft.files.cadquery_py, draft.files.dir);
            draft = applyCadQueryCompileResult(draft, occt);
          } catch (occtErr) {
            if (requestedEngine === 'cadquery') throw occtErr;
            draft.occt_warning = occtErr?.message || String(occtErr);
          }
        }
      }
      if (item) {
        const sop = engine.sop.updateBoutiqueItem(targetAsin, { model_draft: draft });
        engine.emit();
        return { ok: true, draft, sop };
      }
      return { ok: true, draft };
    }
    if (command === 'sop-cad-apply-weight') {
      const targetAsin = String(payload?.asin || '').trim().toUpperCase();
      const item = engine.sop.state.boutique.items.find(i => i.asin === targetAsin);
      if (!item?.model_draft?.dfm) throw new Error('请先生成模型草稿。');
      const wKg = Number(item.model_draft.dfm.weight_kg);
      const sop = engine.sop.updateBoutiqueItem(targetAsin, {
        profit: { ...(item.profit || {}), weight_kg: wKg > 0 ? wKg : item.profit?.weight_kg },
      });
      engine.emit();
      return { weight_kg: wKg, sop };
    }
    if (command === 'sop-cad-copy-rfq') {
      const targetAsin = String(payload?.asin || '').trim().toUpperCase();
      const item = engine.sop.state.boutique.items.find(i => i.asin === targetAsin);
      const text = item?.model_draft?.rfq_text;
      if (!text) throw new Error('请先生成模型草稿。');
      clipboard.writeText(text);
      return { copied: true };
    }
    if (command === 'sop-cad-open-folder'||command==='sop-cad-copy-folder') {
      const item=engine.sop.snapshot().boutique.items.find(i=>payload.asin?i.asin===payload.asin:i.model_draft?.files?.dir===payload.dir);
      // A superseded draft remains a valid local engineering package to locate.
      // Interactive previews still require the current, non-stale draft.
      const {folder}=resolveDraftPreview(item&&{...item,model_stale:false},engine.managedExportRoots);
      if(command==='sop-cad-copy-folder'){await fileEffects.writeText(folder);return {copied:true,dir:folder};}
      const error=await fileEffects.openPath(folder);if(error)throw Error('EXPORT_OPEN_FAILED');return {opened:true,dir:folder};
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
      window.setBackgroundColor(engine.theme === 'light' ? '#f7f6f3' : '#1f1f1d');
      if (!isMac && typeof window.setTitleBarOverlay === 'function') {
        window.setTitleBarOverlay(titleBarOverlayOptions(engine.theme));
      }
      engine.emit();
      return engine.state();
    }
    if (command === 'toggle-sidebar') {
      engine.sidebarOpen = typeof payload.open === 'boolean' ? payload.open : !engine.sidebarOpen;
      engine.layout();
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
      if (command === 'navigate') await tab.view.webContents.loadURL(engine.validateUrl(payload.url));
      else if (command === 'back' && tab.view.webContents.navigationHistory.canGoBack()) tab.view.webContents.navigationHistory.goBack();
      else if (command === 'forward' && tab.view.webContents.navigationHistory.canGoForward()) tab.view.webContents.navigationHistory.goForward();
      else if (command === 'reload') tab.view.webContents.reload();
      else if (command === 'zoom') tab.view.webContents.setZoomFactor(Math.max(0.5, Math.min(3, payload.zoom)));
      else if (command === 'close') engine.closeTab(tab.id);
      engine.emit();
      return engine.state();
    });
  }

  engine.autopilot = new SopAutopilot({ dataDir,
    adapter: createSopAutopilotAdapter({ engine, execute: executeUi, outDir: path.join(downloadDir || dataDir, 'VA-SOP') }),
    emit: () => { engine.emit(); pushDiscoveryModalState(); },
  });

  let updateAdapter=null;
  if(app.isPackaged&&fs.existsSync(path.join(process.resourcesPath,'app-update.yml'))){try{const lib=await import('electron-updater');updateAdapter=createElectronUpdaterAdapter((lib.default||lib).autoUpdater);}catch{}}
  updater=new UpdaterService({dataDir,version:packageInfo.version,engine,depManager,adapter:updateAdapter,emit:state=>{if(!window.isDestroyed())window.webContents.send('updater-state',state);}});
  updater.start();
  asinMonitor=new AsinMonitor({dataDir,engine,busy:()=>Boolean(updater?.installing||updater?.busy||updater?.getActiveBlockers().some(b=>b!=='product_monitor')),
    notify:monitorSuppressed()?undefined:({asin,type,key})=>{if(!Notification.isSupported())return;const n=new Notification({title:engine.locale==='en'?'Product monitor alert':'商品巡检异动',body:asin+' · '+type,silent:true});n.on('click',()=>{openMonitor();monitorWindow?.webContents.send('monitor-focus',key);});n.show();},
    emit:summary=>{if(!window.isDestroyed())window.webContents.send('monitor-state',summary);if(monitorWindow&&!monitorWindow.isDestroyed())monitorWindow.webContents.send('browser-state',monitorState());}});
  engine.asinMonitor=asinMonitor;
  installSitePermissions(browserSession, engine, window);
  browserSession.on('will-download', (_event, item, contents) => {
    fs.mkdirSync(downloadDir, { recursive: true });
    const filename = path.basename(item.getFilename()).replace(/[<>:"/\\|?*]/g, '_');
    const destination = path.join(downloadDir, Date.now() + '-' + filename);
    item.setSavePath(destination);
    const tab = [...engine.tabs.values()].find(tab => tab.view.webContents === contents);
    const record = { id: randomBytes(8).toString('hex'), tab_id: tab?.id ?? null, filename, path: destination, state: 'progressing',can_open:safeOpenExtension(destination) };
    engine.downloads.push(record);
    engine.emit();
    item.once('done', (_ev, state) => { record.state = state; engine.emit(); });
  });

  const token = randomBytes(32).toString('hex');
  const explicitPort=argument('--port');
  try{service=await startService(engine,token,explicitPort===null?defaultServicePort(mode):Number(explicitPort));}
  catch(error){if(explicitPort!==null||error.code!=='EADDRINUSE')throw error;service=await startService(engine,token,0);}
  fs.writeFileSync(runtimePath, JSON.stringify({
    pid: process.pid, endpoint: 'http://127.0.0.1:' + service.port, token, mode, started_at: new Date().toISOString(),
  }), { mode: 0o600 });

  relay = ext?.maybeStartCloudRelay?.({
    dataDir, engine, testLocalRelay: process.argv.includes('--test-local-relay'),
  }) ?? null;

  await window.loadFile(path.join(here, 'ui', 'index.html'));
  let restore;
  try { restore = JSON.parse(fs.readFileSync(path.join(dataDir, 'tabs.json'), 'utf8')); } catch {}
  if (restore?.urls?.length) {
    for (const url of restore.urls.slice(0, 20)) {
      try { await engine.newTab(/^http:\/\/127\.0\.0\.1:\d+\/demo$/.test(url) ? 'http://127.0.0.1:' + service.port + '/demo' : url); } catch {}
    }
    const active = [...engine.tabs.values()][restore.active_index];
    if (active) engine.activate(active.id);
  }
  if (!engine.tabs.size) await engine.newTab('http://127.0.0.1:' + service.port + '/demo');
  engine.emit();
  if(onboarding.shouldOpen())openOnboarding();
  asinMonitor.start();
  // Only configured services are probed, without invoking chargeable tools. No overlapping probes.
  let probing=false;hubProbeTimer=setInterval(async()=>{if(probing||engine.paused)return;probing=true;try{await engine.productHub.probeAll();}catch{}finally{probing=false;}},300000);hubProbeTimer.unref();
  if (process.argv.includes('--test-minimize')) window.minimize();
  if (process.argv.includes('--open-mcp-modal')) setTimeout(() => openMcpModal(), 250);
}).catch(error => {
  fs.appendFileSync(path.join(dataDir, 'startup-error.log'), new Date().toISOString() + ' ' + error.stack + '\n');
  app.quit();
});

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  if(previewWindow&&!previewWindow.isDestroyed())previewWindow.destroy();
  asinMonitor?.close();if(monitorWindow&&!monitorWindow.isDestroyed())monitorWindow.destroy();
  updater?.close();clearInterval(hubProbeTimer);if(onboardingWindow&&!onboardingWindow.isDestroyed())onboardingWindow.destroy();
  if (mcpModal && !mcpModal.isDestroyed()) mcpModal.destroy();
  if (discoveryModal && !discoveryModal.isDestroyed()) discoveryModal.destroy();
  relay?.close();
  engine?.watches.endAll('browser_closed');
  engine?.plugins.onBeforeQuit(engine);
  saveTabs();
  service?.server.close();
  try {
    const live = JSON.parse(fs.readFileSync(runtimePath, 'utf8'));
    if (live.pid === process.pid) fs.unlinkSync(runtimePath);
  } catch {}
});
