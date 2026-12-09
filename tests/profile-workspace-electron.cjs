const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os'), http = require('node:http');
const { spawn } = require('node:child_process');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const arg = name => { const i = process.argv.indexOf(name); return i < 0 ? null : process.argv[i + 1]; };
async function until(check, label) { for (let n = 0; n < 200; n++) { const value = await check(); if (value) return value; await delay(50); } throw Error('Timed out: ' + label); }

async function verify() {
  const { app, desktopCapturer } = require('electron');
  const evidence = path.resolve(arg('--evidence') || path.join(__dirname, '../evidence/step-17-profile-workspace'));
  fs.mkdirSync(evidence, { recursive: true });
  const errors = [], geometry = []; let passed = 0;
  const pass = label => { passed++; console.log('PASS ' + passed + ': ' + label); };
  async function screenshot(win, file, crop) {
    win.show(); win.focus(); await delay(350);
    const [width, height] = win.getSize();
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width, height } });
    const source = sources.find(s => s.id === win.getMediaSourceId());
    assert(source && !source.thumbnail.isEmpty(), 'Native test window screenshot available');
    const bitmap = crop ? source.thumbnail.crop(crop) : source.thumbnail;
    fs.writeFileSync(path.join(evidence, file), bitmap.toPNG());
  }
  app.on('web-contents-created', (_event, wc) => wc.on('console-message', event => { if (event.level === 'error' && /\/(?:index|profile-modal|detached-header)\.html/.test(wc.getURL()) && !/Autofill|GPU/.test(event.message)) errors.push(event.message); }));
  const server = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<!doctype html><title>Workspace ' + req.url.replace(/[^a-z0-9/-]/gi, '') + '</title><style>body{margin:0;background:#f8fafc;color:#324052;font:16px system-ui;padding:42px}small{color:#718096}h1{font-size:28px}section{margin-top:32px;background:white;border:1px solid #e4e9ee;border-radius:16px;padding:28px;max-width:520px}</style><small>VAMOON · LOCAL WORKSPACE</small><h1>Your independent workspace</h1><section><h3>Session stays with this space</h3><p>This local page remains open when its window returns to the main stage.</p><input id="session-note" value="Keep my work"></section>'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const base = 'http://127.0.0.1:' + server.address().port;
  try {
    const main = await import('../src/main.js'); await until(() => fs.existsSync(path.join(arg('--data-dir'), 'runtime.json')), 'runtime');
    const { engine, profiles } = main.desktopTestRuntime(); await until(() => [...engine.tabs.values()].some(t => t.ready), 'initial tab');
    const details = [], overlays = [], created = [], factory = engine.stage.windowFactory;
    engine.stage.windowFactory = options => {
      const w = factory(options); created.push({ parent: options.parent, icon: options.icon });
      if (process.platform === 'win32') {
        const setDetails = w.setAppDetails.bind(w), setOverlay = w.setOverlayIcon.bind(w);
        w.setAppDetails = data => { details.push(data); return setDetails(data); };
        w.setOverlayIcon = (icon, label) => { overlays.push({ size: icon.getSize(), label }); return setOverlay(icon, label); };
      }
      return w;
    };
    const win = engine.window, js = (w, source) => (w.webContents || w).executeJavaScript(source);
    const ui = (name, payload = {}) => js(win, `browserUI.command(${JSON.stringify(name)},${JSON.stringify(payload)})`);
    const modal = () => main.desktopTestRuntime().profileWindow;
    win.setContentSize(1360, 900); await ui('set-locale', { locale: 'zh-CN' }); await ui('set-theme', { theme: 'light' });
    await ui('profile-create', { id: 'us_a', name: '美站 A', color: '#367edb', network: { mode: 'direct', expected_country: 'US' } });
    await ui('profile-create', { id: 'de_b', name: '德站 B', color: '#aa72cd', network: { mode: 'system', expected_country: 'DE' } });
    await ui('profile-modal-open', { create: true });
    await until(() => js(modal(), `!document.getElementById('id').disabled && document.activeElement.id==='name'`), 'new form autofocus');
    assert.equal(await js(modal(), `document.getElementById('id').required || document.getElementById('id').hasAttribute('pattern')`), false);
    await js(modal(), `document.getElementById('name').value='光锥';document.getElementById('name').dispatchEvent(new Event('input'));true`);
    const preview = await js(modal(), `document.getElementById('id').value`); assert.match(preview, /^[a-z][a-z0-9_-]{1,39}$/);
    await js(modal(), `document.getElementById('id').value='光锥';document.getElementById('id').dispatchEvent(new Event('input'));document.getElementById('form').requestSubmit();true`);
    await until(() => profiles.list().find(p => p.name === '光锥'), 'Chinese name saved');
    const localized = profiles.list().find(p => p.name === '光锥'); assert.match(localized.id, /^[a-z][a-z0-9_-]{1,39}$/);
    await until(() => js(modal(), `document.getElementById('status').textContent.includes('已自动生成环境标识：')`), 'auto ID confirmation');
    assert.equal(await js(modal(), `document.getElementById('error').hidden`), true);
    pass('Chinese name in both fields saves with unique legal ID and visible confirmation');
    await js(modal(), `document.getElementById('create').click();document.getElementById('name').value='Invalid custom';document.getElementById('id').value='123!';document.getElementById('id').dispatchEvent(new Event('input'));document.getElementById('form').requestSubmit();true`);
    assert.match(await js(modal(), `document.getElementById('error').textContent`), /标识需以小写/);
    assert(!profiles.list().some(p => p.name === 'Invalid custom'));
    await ui('profile-modal-open', { profile_id: 'us_a' });
    await until(() => js(modal(), `document.getElementById('id').value==='us_a' && document.getElementById('id').disabled`), 'settings deep link');
    await ui('profile-modal-close');
    win.show(); win.focus();
    pass('Invalid custom ID is readable; settings and create deep links select correct forms');

    const tabs = []; for (let n = 1; n <= 27; n++) {
      const tab = await engine.newTab(base + '/page-' + n, { profileId: 'us_a', activate: false });
      await js(tab.view, `document.title=${JSON.stringify(['VaMoonAI 浏览器', 'safesellai 专利查询', '星卖家 SellerStar', '商品分析 Product review', '物流逆向测试', 'AI 个人决策 Agent'][((n - 1) % 6)])}`); tabs.push(tab);
    }
    await engine.newTab(base + '/other', { profileId: 'de_b', activate: false });
    await js(win, `document.querySelector('.dock-card[data-profile-id="us_a"] .dock-select').click();true`);
    await until(() => engine.profileFilter === 'active' && engine.activeProfileId === 'us_a', 'space selected');
    await until(() => js(win, `document.querySelectorAll('#tabs .tab').length===27 && document.querySelectorAll('.dock-tabs .dock-tab').length===27`), '27 per-profile tabs');
    assert.equal(await js(win, `document.querySelectorAll('.dock-card').length`), 4);
    assert.equal(await js(win, `Array.from(document.querySelectorAll('#profile-dock .dock-name')).map(n=>n.textContent).join('|')`), 'Default|美站 A|德站 B|光锥');
    const bounds = engine.chromeLayout(); assert.equal(bounds.dock, 256); assert.equal(tabs[0].view.getBounds().x, bounds.rail + bounds.dock);
    for (const tab of engine.tabs.values()) if (tab.profileId !== 'us_a') assert.equal(tab.view.getVisible(), false);
    pass('Dock groups all four identities; selection filters tabs and native stage excludes other identities');

    for (const width of [1024, 1360, 1600]) {
      if (win.isMinimized()) win.restore(); if (win.isMaximized()) win.unmaximize(); win.show(); win.focus(); win.setContentSize(width, 900);
      await until(() => js(win, `innerWidth===${width}`), 'resize to ' + width);
      await delay(200);
      const rects = await js(win, `(()=>{const p=document.getElementById('profile-switcher').getBoundingClientRect(),a=document.getElementById('tabs-scroll-left').getBoundingClientRect(),t=document.querySelector('.tab-strip-shell').getBoundingClientRect();return {width:innerWidth,profileRight:p.right,arrowLeft:a.left,stripLeft:t.left,arrowVisible:!document.getElementById('tabs-scroll-left').hidden,nowrap:Array.from(document.querySelectorAll('#profile-switcher button')).every(b=>getComputedStyle(b).whiteSpace==='nowrap'),overflow:document.documentElement.scrollWidth>innerWidth}})()`);
      console.log('Geometry:', JSON.stringify(rects));
      if (rects.overflow) console.error('Overflow diagnostics:', JSON.stringify(await js(win, `Array.from(document.querySelectorAll('body *')).filter(n=>{const r=n.getBoundingClientRect();return r.width && r.right>innerWidth+1}).slice(0,16).map(n=>({tag:n.tagName,id:n.id,cls:String(n.className),x:n.getBoundingClientRect().x,width:n.getBoundingClientRect().width,right:n.getBoundingClientRect().right}))`)));
      assert(rects.profileRight <= rects.stripLeft, JSON.stringify(rects)); assert(rects.arrowVisible); assert(rects.profileRight <= rects.arrowLeft); assert(rects.nowrap); assert.equal(rects.overflow, false, JSON.stringify(rects)); geometry.push(rects);
      const b = engine.chromeLayout(); for (const tab of tabs) if (tab.view.getVisible()) assert(tab.view.getBounds().x >= b.rail + b.dock);
      assert.equal(await js(win, `document.getElementById('stage-controls').getBoundingClientRect().left`), b.stage.x);
    }
    win.setContentSize(1360, 900); win.show(); win.focus(); await delay(500); console.log('Capturing main window');
    async function platformFonts() {
      const debug = win.webContents.debugger; debug.attach('1.3');
      try {
        await debug.sendCommand('DOM.enable'); await debug.sendCommand('CSS.enable');
        const { root } = await debug.sendCommand('DOM.getDocument'), result = {};
        for (const selector of ['.dock-card[data-profile-id=us_a] .dock-name', '.dock-tab-title', '.dock-tab:nth-child(2) .dock-tab-title', '#address']) {
          const { nodeId } = await debug.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector });
          result[selector] = await debug.sendCommand('CSS.getPlatformFontsForNode', { nodeId });
        }
        return result;
      } finally { debug.detach(); }
    }
    const fontComparison = { primary: await platformFonts() };
    await screenshot(win, 'main-zh-CN-light.png');
    const crop = await js(win, `(()=>{const r=document.getElementById('profile-dock').getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}})()`);
    await screenshot(win, 'dock-closeup-zh-CN-light.png', crop);
    const fontStack = await js(win, `getComputedStyle(document.documentElement).getPropertyValue('--va-font').trim()`);
    await js(win, `document.documentElement.style.setProperty('--va-font',${JSON.stringify(fontStack.replace('"Noto Sans SC", "Microsoft YaHei"', '"Microsoft YaHei", "Noto Sans SC"'))});true`);
    fontComparison.alternative = await platformFonts();
    await screenshot(win, 'dock-closeup-yahei-comparison.png', crop);
    fs.writeFileSync(path.join(evidence, 'font-comparison.json'), JSON.stringify(fontComparison, null, 2));
    await js(win, `document.documentElement.style.removeProperty('--va-font');true`);
    const typography = await js(win, `(()=>{const q=s=>{const n=document.querySelector(s),c=getComputedStyle(n);return {size:c.fontSize,weight:c.fontWeight,lineHeight:c.lineHeight,family:c.fontFamily,opacity:c.opacity}};return {fontStack:getComputedStyle(document.documentElement).getPropertyValue('--va-font').trim(),smoothing:getComputedStyle(document.documentElement).webkitFontSmoothing,name:q('.dock-name'),tab:q('.dock-tab-title'),actions:q('.dock-actions'),rail:[...document.querySelectorAll('.rail-button')].map(n=>({text:n.textContent.trim(),width:n.clientWidth,scroll:n.scrollWidth}))}})()`);
    assert.equal(typography.name.size, '14px'); assert.equal(typography.tab.size, '14px');
    assert(typography.rail.every(row => row.scroll <= row.width), JSON.stringify(typography.rail));
    fs.writeFileSync(path.join(evidence, 'typography-metrics.json'), JSON.stringify(typography, null, 2));
    pass('27 tabs fit 1024/1360/1600 widths with zero overlap and stage controls aligned');
    win.setContentSize(900, 740); await delay(150); assert.equal(engine.chromeLayout().dock, 0); assert.equal(engine.profileDockOpen, true); assert.equal(await js(win, `document.getElementById('profile-dock').hidden`), true);
    win.setContentSize(1360, 900); await delay(150); assert.equal(engine.chromeLayout().dock, 256);
    await ui('profile-dock-toggle', { open: false }); assert.equal(JSON.parse(fs.readFileSync(path.join(arg('--data-dir'), 'ui-prefs.json'))).profile_dock_open, false);
    await ui('profile-dock-toggle', { open: true });
    pass('Narrow windows fold temporarily and toggle preference persists independently');

    await js(tabs[0].view, `document.getElementById('session-note').value='Preserved session';localStorage.setItem('session','preserved');true`);
    await js(win, `document.querySelector('.dock-card[data-profile-id="us_a"] [data-action="open-window"]').click();true`);
    const shellRow = await until(() => [...engine.stage.detachedWindows.values()].find(row => engine.tabs.get(row.id)?.profileId === 'us_a'), 'detached window'); await shellRow.ready;
    const detached = shellRow.window, originalId = shellRow.id, originalView = engine.tabs.get(originalId).view;
    assert.equal(detached.getParentWindow(), null); assert(detached.isVisible()); assert.match(detached.getTitle(), /\[美站 A · US\]/);
    assert.equal(originalView.getBounds().y, 36);
    await until(() => js(detached, `document.getElementById('identity-name').textContent==='美站 A'`), 'identity header');
    assert.equal(await js(detached, `document.getElementById('identity-header').getBoundingClientRect().height`), 36);
    assert.equal(await js(detached, `document.getElementById('identity-isolated').textContent`), '独立隔离');
    assert.match(await js(detached, `document.getElementById('identity-network').textContent`), /US.*直连/);
    assert.equal(await js(detached, `document.getElementById('identity-reclaim').textContent`), '收回主窗');
    assert.equal(await js(detached, `document.querySelectorAll('.identity-tab').length`), 27);
    const { createProfileBadgeIcon } = await import('../src/window-stage.js');
    const badge = createProfileBadgeIcon('#367edb'); assert(badge && !badge.isEmpty()); assert.deepEqual(badge.getSize(), { width: 32, height: 32 });
    const bitmap = badge.toBitmap(), mid = (16 * 32 + 16) * 4; assert.deepEqual([...bitmap.subarray(mid, mid + 4)], [0xdb, 0x7e, 0x36, 255]);
    originalView.webContents.emit('page-title-updated', {}, 'Updated title'); await js(originalView, `document.title='Live detached title'`);
    await until(() => detached.getTitle().includes('Live detached title'), 'live window title');
    assert.equal(await js(detached, `Array.from(document.querySelectorAll('.identity-tab')).every(n=>{const b=n.querySelector('button');return b.getBoundingClientRect().right<=n.getBoundingClientRect().right})`), true, 'tab titles never overlap');
    if (process.platform === 'win32') { assert.equal(details.at(-1).appId, 'com.vamoon.profile.us_a'); assert.deepEqual(overlays.at(-1).size, { width: 16, height: 16 }); }
    assert(created.at(-1).icon && !created.at(-1).icon.isEmpty());
    await screenshot(detached, 'detached-profile-window-zh-CN-light.png');
    pass('Top-level independent window has native identity badge, title and real 36px isolated header');
    await assert.rejects(ui('detached-data'), /Invalid UI sender/);
    await assert.rejects(js(detached, `browserUI.command('state')`), /Invalid UI sender/);
    const other = [...engine.tabs.values()].find(t => t.profileId === 'de_b');
    await assert.rejects(js(detached, `browserUI.command('detached-select-tab',{tab_id:${JSON.stringify(other.id)}})`), /Invalid UI sender/);
    await assert.rejects(js(detached, `browserUI.command('detached-new-tab',{profile_id:'de_b'})`), /Invalid UI sender/);
    pass('Detached IPC rejects main, wrong-profile and unrelated privileged commands');
    const next = tabs.find(t => t.id !== originalId);
    await js(detached, `browserUI.command('detached-select-tab',{tab_id:${JSON.stringify(next.id)}})`);
    assert.equal(engine.stage.detachedWindows.get(next.id).window, detached); assert.equal(next.view.getBounds().y, 36); assert.equal(originalView.webContents.isDestroyed(), false);
    await js(detached, `browserUI.command('detached-new-tab')`); assert.equal(engine.tabs.size, 30);
    const newRow = [...engine.stage.detachedWindows.values()].find(r => r.window === detached); assert.equal(engine.tabs.get(newRow.id).profileId, 'us_a');
    const newId = newRow.id; await js(detached, `browserUI.command('detached-close-tab',{tab_id:${JSON.stringify(originalId)}})`); assert(!engine.tabs.has(originalId)); assert(!detached.isDestroyed());
    detached.close(); assert(!engine.stage.detachedWindows.has(newId)); assert(engine.tabs.has(newId)); assert(!engine.tabs.get(newId).view.webContents.isDestroyed());
    assert.equal(await js(next.view, `localStorage.getItem('session')`), 'preserved');
    pass('Header switches only same-profile tabs, creates/closes tabs and OS close reclaims live views');

    await ui('profile-open-window', { profile_id: localized.id });
    const emptyRow = [...engine.stage.detachedWindows.values()].find(r => engine.tabs.get(r.id)?.profileId === localized.id); assert(emptyRow); await emptyRow.ready;
    assert.equal(engine.tabs.get(emptyRow.id).view.webContents.getURL(), 'about:blank'); emptyRow.window.close();
    await ui('profile-select-space', { profile_id: 'de_b' });
    await ui('profile-open-window', { profile_id: 'de_b' }); const deRow = [...engine.stage.detachedWindows.values()][0]; await deRow.ready;
    await ui('profile-select-space', { profile_id: 'de_b' }); assert.equal(engine.activeProfileId, 'de_b'); assert.equal(engine.profileFilter, 'active');
    await ui('profile-reclaim-window', { profile_id: 'de_b' }); assert.equal(engine.stage.detachedWindows.size, 0);
    pass('Empty space creates an isolated blank window and detached-only spaces can focus and reclaim');
    await ui('profile-select-space', { profile_id: 'us_a' }); await ui('set-locale', { locale: 'en' }); await ui('set-theme', { theme: 'dark' });
    await until(() => js(win, `document.querySelector('.dock-heading strong').textContent==='Spaces' && document.documentElement.dataset.theme==='dark'`), 'English dark dock');
    assert.equal(await js(win, `document.getElementById('profile-dock-toggle').textContent.includes('Spaces')`), true);
    await ui('profile-open-window', { profile_id: 'us_a' }); const enRow = [...engine.stage.detachedWindows.values()][0]; await enRow.ready;
    await until(() => js(enRow.window, `document.documentElement.lang==='en' && document.documentElement.dataset.theme==='dark' && document.getElementById('identity-isolated').textContent==='Isolated'`), 'English dark header');
    enRow.window.close(); await ui('profile-filter', { mode: 'all' });
    await screenshot(win, 'main-en-US-dark.png');
    assert.equal(await js(win, `Array.from(document.querySelectorAll('.rail-button')).every(n=>n.scrollWidth<=n.clientWidth)`), true, 'English rail labels fit');
    assert.deepEqual(errors, [], 'No unexpected console/CSP errors');
    assert.equal(JSON.parse(fs.readFileSync(path.join(__dirname, '../antigravity-plugin/scripts/oss-tools.json'))).length, 49);
    pass('Bilingual light/dark UI and five real Electron screenshots including font comparison, zero console/CSP errors');
    if (process.platform === 'win32') assert(new Set(details.map(d => d.appId)).size >= 3);
    fs.writeFileSync(path.join(evidence, 'electron-verification.json'), JSON.stringify({ passed, failed: 0, geometry, screenshots: 5, screenshot_method: 'native desktopCapturer window source (includes child views)', console_errors: errors, profile_id: localized.id, taskbar_details: details, overlay_icons: overlays, taskbar_shell_visual_verified: false, native_icon_verified: true, isolated: true }, null, 2));
  } finally { server.closeAllConnections(); server.close(); }
}
if (process.versions.electron) verify().then(() => require('electron').app.exit(0), error => { console.error(error.stack); require('electron').app.exit(1); });
else {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'va-profile-workspace-')), env = { ...process.env, VA_SKIP_ONBOARDING: '1', VA_SKIP_UPDATER: '1', VA_SKIP_MONITOR: '1' }; delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(require('electron'), [__filename, '--evidence', path.resolve(arg('--evidence') || path.join(__dirname, '../evidence/step-17-profile-workspace')), '--mode', 'oss', '--lang', 'zh-CN', '--disable-gpu', '--user-data-dir=' + dataDir, '--data-dir', dataDir, '--port', '0'], { env, stdio: 'inherit', windowsHide: true });
  const timer = setTimeout(() => { console.error('Profile workspace test exceeded 180 seconds'); child.kill(); }, 180000);
  child.on('error', error => { clearTimeout(timer); console.error(error.message); process.exitCode = 1; });
  child.on('exit', code => { clearTimeout(timer); process.exitCode = code ?? 1; if (code === 0) { assert.equal(path.dirname(dataDir), os.tmpdir()); assert(path.basename(dataDir).startsWith('va-profile-workspace-')); fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } else console.error('Preserved isolated failure data:', dataDir); });
}
