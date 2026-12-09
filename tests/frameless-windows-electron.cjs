const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { spawn } = require('node:child_process');
const arg = name => { const n = process.argv.indexOf(name); return n < 0 ? null : process.argv[n + 1]; };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label) { for (let n = 0; n < 200; n++) { const value = await check(); if (value) return value; await delay(50); } throw Error('Timed out: ' + label); }
async function verify() {
  const { app, BrowserWindow, desktopCapturer, ipcMain, screen } = require('electron');
  const evidence = path.resolve(arg('--evidence') || path.join(__dirname, '../evidence/step-19-frameless-windows'));
  fs.mkdirSync(evidence, { recursive: true });
  const errors = [], windows = [], geometry = [], screenshots = []; let handler, passed = 0;
  const originalHandle = ipcMain.handle;
  ipcMain.handle = function (channel, fn) { if (channel === 'browser-ui') handler = fn; return originalHandle.call(this, channel, fn); };
  app.on('web-contents-created', (_event, wc) => wc.on('console-message', e => { if (e.level === 'error' && /\/ui\/.*\.html/.test(wc.getURL()) && !/GPU|Autofill/.test(e.message)) errors.push(e.message); }));
  const server = http.createServer((_req, res) => res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><title>Independent workspace</title><style>body{margin:0;padding:42px;background:#f3f4f7;color:#111827;font:16px system-ui}section{padding:28px;background:white;border:1px solid #dfe2e9;border-radius:14px;max-width:620px}small{color:#70788c}input{padding:10px;border:1px solid #ccd1de;border-radius:6px}</style><small>VAMOON · LOCAL WORKSPACE</small><h1>Your independent workspace</h1><section><h3>Session stays with this space</h3><p>Returning the window keeps this page and its session alive.</p><input id="note" value="Preserve my work"></section>'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const js = (w, code) => w.webContents.executeJavaScript(code);
  const command = (w, name, args = {}) => js(w, `browserUI.command(${JSON.stringify(name)},${JSON.stringify(args)})`);
  const owned = page => until(() => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().split('?')[0].endsWith('/' + page + '.html') && !w.webContents.isLoading()), page);
  async function screenshot(w, name) {
    const display = screen.getDisplayMatching(w.getBounds()), area = display.workArea;
    w.setBounds({ x: area.x + 20, y: area.y + 20, width: Math.min(w.getSize()[0], area.width - 40), height: Math.min(w.getSize()[1], area.height - 40) });
    w.show(); w.moveTop(); w.focus(); await until(() => w.isFocused(), 'focused screenshot window'); await delay(350);
    const bounds = w.getBounds(), [width, height] = w.getSize();
    // Windows can omit owned popups from desktop capture and return focus to the
    // parent while enumerating sources. Their compositor contains the whole UI.
    let bitmap = w.getParentWindow() ? await w.webContents.capturePage() : null;
    let source;
    if (!bitmap) {
      source = (await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width, height } })).find(s => s.id === w.getMediaSourceId());
      bitmap = source?.thumbnail;
    }
    if (!bitmap || bitmap.isEmpty()) {
      // Windows picker omits owned popups. Capture the actual focused window from its display instead.
      source = (await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: display.size.width * display.scaleFactor, height: display.size.height * display.scaleFactor } })).find(s => s.display_id === String(display.id));
      assert(source && !source.thumbnail.isEmpty(), name + ': display source');
      assert(w.isFocused(), 'only crop the focused isolated window');
      const size = source.thumbnail.getSize(), scaleX = size.width / display.bounds.width, scaleY = size.height / display.bounds.height;
      bitmap = source.thumbnail.crop({ x: Math.round((bounds.x - display.bounds.x) * scaleX), y: Math.round((bounds.y - display.bounds.y) * scaleY), width: Math.round(bounds.width * scaleX), height: Math.round(bounds.height * scaleY) });
    }
    assert(bitmap && !bitmap.isEmpty(), name); fs.writeFileSync(path.join(evidence, name), bitmap.toPNG()); screenshots.push(name);
  }
  async function checkFrame(w, name) {
    await until(() => js(w, 'document.querySelectorAll("[data-window-action]").length===3'), name + ' controls');
    assert.equal(w.isResizable(), true, name);
    const outer = w.getBounds(), content = w.getContentBounds();
    assert(Math.abs(outer.height - content.height) <= 2, name + ': native titlebar gap');
    const ui = await js(w, `(()=>{const bar=document.querySelector('.va-titlebar-drag');return {drag:getComputedStyle(bar).webkitAppRegion,buttons:[...document.querySelectorAll('[data-window-action]')].map(b=>({action:b.dataset.windowAction,svg:b.querySelectorAll('svg').length,text:b.textContent,width:b.getBoundingClientRect().width,height:b.getBoundingClientRect().height,label:b.getAttribute('aria-label'),drag:getComputedStyle(b).webkitAppRegion})),interactive:[...bar.querySelectorAll('button,input,select,a,summary,[role=tab]')].every(b=>getComputedStyle(b).webkitAppRegion==='no-drag')}})()`);
    assert.equal(ui.drag, 'drag', name); assert(ui.interactive, name);
    assert.deepEqual(ui.buttons.map(b => b.action), ['minimize', 'toggle-maximize', 'close']);
    for (const b of ui.buttons) { assert.equal(b.svg, 1); assert.equal(b.text, ''); assert.equal(b.width, 28); assert.equal(b.height, 28); assert(b.label); assert.equal(b.drag, 'no-drag'); }
    windows.push(name); geometry.push({ name, outer, content, controls: ui.buttons });
    await js(w, 'document.querySelector("[data-window-action=minimize]").click();true'); await until(() => w.isMinimized(), name + ' minimized');
    w.restore(); w.show(); w.focus(); await delay(100);
    await js(w, 'document.querySelector("[data-window-action=toggle-maximize]").click();true'); await until(() => w.isMaximized(), name + ' maximized');
    await js(w, 'document.querySelector(".va-titlebar-drag").dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));true'); await until(() => !w.isMaximized(), name + ' restored');
    passed++; console.log('PASS frame: ' + name);
  }
  async function closeByButton(w, selector = '[data-window-action=close]') {
    let closes = 0; w.on('close', () => closes++);
    // Schedule after executeJavaScript replies; a synchronous close may destroy
    // that reply's frame before Electron delivers it to the test process.
    await js(w, `setTimeout(()=>document.querySelector(${JSON.stringify(selector)}).click(),0);true`);
    await until(() => w.isDestroyed(), 'closed window'); assert.equal(closes, 1, 'one close dispatch');
  }
  try {
    const main = await import('../src/main.js'); await until(() => fs.existsSync(path.join(arg('--data-dir'), 'runtime.json')), 'runtime');
    ipcMain.handle = originalHandle;
    const { engine, profiles } = main.desktopTestRuntime(), win = engine.window;
    await until(() => [...engine.tabs.values()].some(t => t.ready), 'initial tab');
    const ui = (name, args) => command(win, name, args);
    await ui('set-locale', { locale: 'zh-CN' }); await ui('set-theme', { theme: 'light' });
    await checkFrame(win, 'main');
    await ui('deck-open'); const deck = await owned('command-deck');
    await until(() => js(deck, 'document.body.dataset.busy==="false"'), 'deck ready'); await checkFrame(deck, 'command-deck');
    const brand = await js(deck, `(()=>{const b=document.querySelector('.brand-mark'),r=b.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(b);const g=range.getBoundingClientRect();return {text:b.textContent,x:Math.abs((r.left+r.right-g.left-g.right)/2),y:Math.abs((r.top+r.bottom-g.top-g.bottom)/2)}})()`);
    assert.equal(brand.text, 'VA'); assert(brand.x <= 2 && brand.y <= 2, JSON.stringify(brand));
    await command(deck, 'deck-seed-demo'); await until(() => js(deck, 'document.querySelectorAll(".record-row").length===13'), 'demo');
    await screenshot(deck, 'command-deck-frameless-light.png'); await closeByButton(deck, '#close');
    await ui('profile-modal-open'); const profile = await owned('profile-modal'); await checkFrame(profile, 'profile-modal');
    assert.equal(await js(profile, 'document.querySelectorAll("#close").length'), 1);
    await screenshot(profile, 'profile-modal-frameless-light.png');
    // The actual registered handler rejects tab webContents, other frames, and unregistered windows.
    const tab = [...engine.tabs.values()][0];
    for (const name of ['self-window-minimize', 'self-window-toggle-maximize', 'self-window-close']) {
      for (const event of [
        { sender: tab.view.webContents, senderFrame: tab.view.webContents.mainFrame },
        { sender: profile.webContents, senderFrame: win.webContents.mainFrame },
        { sender: win.webContents, senderFrame: {} },
      ]) await assert.rejects(handler(event, name, { target_id: win.id }), /Invalid UI sender/);
    }
    const rogue = new BrowserWindow({ show: false, frame: false, icon: path.join(__dirname, '../build/icon.png'), webPreferences: { preload: path.join(__dirname, '../src/preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
    await rogue.loadFile(path.join(__dirname, '../src/ui/onboarding-modal.html'));
    await assert.rejects(command(rogue, 'self-window-close'), /Invalid UI sender/); assert(!rogue.isDestroyed()); rogue.destroy();
    const wasMaximized = win.isMaximized();
    await command(profile, 'self-window-toggle-maximize', { target_id: win.id }); await until(() => profile.isMaximized(), 'self targeting'); assert.equal(win.isMaximized(), wasMaximized);
    profile.unmaximize(); await closeByButton(profile, '#close'); passed++;
    await ui('mail-open'); const mail = await owned('mailbox'); await checkFrame(mail, 'mailbox'); await closeByButton(mail, '#mail-close');
    await ui('onboarding-open'); const onboarding = await owned('onboarding-modal'); await checkFrame(onboarding, 'onboarding-modal');
    assert.equal(await js(onboarding, 'document.querySelectorAll("#skip").length'), 1);
    await js(onboarding, 'setTimeout(()=>document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true})),0);true'); await until(() => onboarding.isDestroyed(), 'Escape close');
    await ui('monitor-add', { marketplace: 'amazon_us', asin: 'B0FRAMET01', title: 'Local monitor fixture' });
    await ui('preview-open', { type: 'monitor_trend', key: 'amazon_us:B0FRAMET01' }); const preview = await owned('preview-modal'); await checkFrame(preview, 'preview-modal'); await closeByButton(preview, '#close');
    await ui('monitor-open'); const monitor = await owned('asin-monitor'); await checkFrame(monitor, 'asin-monitor'); await closeByButton(monitor, '#close');
    await ui('boutique-board-open'); const board = await owned('boutique-board'); await checkFrame(board, 'boutique-board'); await closeByButton(board, '#close');
    await ui('profile-create', { id: 'frame-test', name: 'Independent', color: '#4f5fe5', network: { mode: 'direct', expected_country: 'US' } });
    const localTab = await engine.newTab('http://127.0.0.1:' + server.address().port, { profileId: 'frame-test', activate: true });
    await until(() => localTab.ready && localTab.view.webContents.getURL().startsWith('http://127.'), 'local page');
    await localTab.view.webContents.executeJavaScript('document.getElementById("note").value="Still alive"');
    await ui('profile-open-window', { profile_id: 'frame-test' }); const row = [...engine.stage.detachedWindows.values()][0]; await row.ready;
    await checkFrame(row.window, 'detached-header'); assert.equal(localTab.view.getBounds().y, 36);
    assert.equal(await js(row.window, 'document.getElementById("identity-header").getBoundingClientRect().height'), 36);
    await screenshot(row.window, 'detached-window-frameless-light.png'); await closeByButton(row.window);
    assert(!engine.stage.detachedWindows.has(row.id)); assert(!localTab.view.webContents.isDestroyed());
    assert.equal(await localTab.view.webContents.executeJavaScript('document.getElementById("note").value'), 'Still alive'); passed++;
    const tabs = [];
    for (const locale of ['zh-CN', 'en']) for (const selection of ['modules', 'all']) {
      await ui('set-locale', { locale }); await ui('set-theme', { theme: 'dark' }); await ui('mcp-connector-open', { tab: selection });
      const modal = await owned('mcp-modal'); await until(() => js(modal, `document.documentElement.lang===${JSON.stringify(locale)}`), 'MCP locale'); await delay(200);
      const metrics = await js(modal, '(()=>{const t=document.querySelector(".toolbar .tabs"),r=t.getBoundingClientRect(),bs=[...t.querySelectorAll(".tab-pill")].map(b=>({left:b.getBoundingClientRect().left,right:b.getBoundingClientRect().right,top:b.getBoundingClientRect().top,height:b.getBoundingClientRect().height,nowrap:getComputedStyle(b).whiteSpace}));return {locale:document.documentElement.lang,theme:document.documentElement.dataset.theme,wrap:getComputedStyle(t).flexWrap,left:r.left,right:r.right,buttons:bs,overflow:document.documentElement.scrollWidth>innerWidth}})()');
      assert.equal(metrics.wrap, 'nowrap'); assert.equal(metrics.overflow, false); assert.equal(metrics.buttons.length, 6);
      assert(metrics.buttons.every(b => Math.abs(b.top - metrics.buttons[0].top) <= 1 && b.height <= 34 && b.nowrap === 'nowrap'));
      assert(metrics.buttons.every(b => b.left >= metrics.left && b.right <= metrics.right), JSON.stringify(metrics));
      tabs.push({ selection, ...metrics });
      if (locale === 'zh-CN' && selection === 'modules') await screenshot(modal, 'mcp-modal-single-row-dark.png');
      await js(modal, "setTimeout(()=>void browserUI.command('self-window-close').catch(()=>{}),0);true"); await until(() => modal.isDestroyed(), 'MCP close');
    }
    assert.deepEqual(errors, [], 'zero UI console/CSP errors'); passed++;
    assert.equal(profiles.require('frame-test').partition, 'persist:profile_frame-test');
    fs.writeFileSync(path.join(evidence, 'frameless-electron-verification.json'), JSON.stringify({ passed, failed: 0, windows, geometry, brand, tabs, screenshots, screenshot_method: 'native desktopCapturer for top-level windows including child views; Electron compositor capturePage for owned popups', invalid_senders_rejected: true, payload_cannot_target_other_window: true, detached_page_preserved: true, console_errors: errors, isolated: true }, null, 2));
    console.log('PASS ' + passed + ': nine frameless shells, real controls, secure self IPC, preserved detached page, centered VA, bilingual single-row MCP tabs and four native screenshots');
  } finally { ipcMain.handle = originalHandle; server.closeAllConnections(); server.close(); }
}
if (process.versions.electron) verify().then(() => require('electron').app.exit(0), error => { console.error(error.stack); require('electron').app.exit(1); });
else {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'va-frameless-')), env = { ...process.env, VA_SKIP_ONBOARDING: '1', VA_SKIP_MONITOR: '1', VA_SKIP_UPDATER: '1' }; delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(require('electron'), [__filename, '--mode', 'oss', '--evidence', path.resolve(arg('--evidence') || path.join(__dirname, '../evidence/step-19-frameless-windows')), '--disable-gpu', '--user-data-dir=' + dataDir, '--data-dir', dataDir, '--port', '0'], { env, stdio: 'inherit', windowsHide: true });
  const timer = setTimeout(() => { console.error('Frameless verification timed out'); child.kill(); }, 180000);
  child.on('exit', code => { clearTimeout(timer); process.exitCode = code ?? 1; if (code === 0) { assert.equal(path.dirname(dataDir), os.tmpdir()); assert(path.basename(dataDir).startsWith('va-frameless-')); fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } else console.error('Preserved isolated failure data:', dataDir); });
}
