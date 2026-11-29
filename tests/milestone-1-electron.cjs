const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { app, BrowserWindow, nativeImage } = require('electron');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const arg = name => { const i = process.argv.indexOf(name); return i < 0 ? null : process.argv[i + 1]; };
async function until(fn, label) { for (let i = 0; i < 150; i++) { if (await fn()) return; await wait(80); } throw new Error('Timed out: ' + label); }
async function verify() {
  const mode = arg('--mode') || 'internal';
  const evidence = arg('--evidence'); fs.mkdirSync(evidence, { recursive: true });
  const profile = arg('--data-dir');
  const { startReviewFixture } = await import('./fixtures/cad-review-server.js');
  const fixture = await startReviewFixture();
  const errors = []; let win;
  app.on('web-contents-created', (_e, wc) => {
    wc.on('console-message', event => { if (event.level === 'error' && !/Autofill|GPU|favicon/.test(event.message)) errors.push(event.message); });
  });
  try {
    await import('../src/main.js');
    await until(() => { win = BrowserWindow.getAllWindows().find(w => /index\.html/.test(w.webContents.getURL())); return win && !win.webContents.isLoading(); }, 'main desktop');
    const js = text => win.webContents.executeJavaScript(text);
    const command = (name, data = {}) => js(`window.browserUI.command(${JSON.stringify(name)},${JSON.stringify(data)})`);
    await until(() => js("Boolean(document.getElementById('bt-focus-toggle')?.onclick)"), 'UI ready');
    win.setSize(1460, 1100); win.show(); win.moveTop();
    win.webContents.setBackgroundThrottling(false);
    await command('set-panel-width', { width: 590 });
    await command('sop-set-mode', { mode: 'boutique' });
    const asin = 'B0M1TEST01';
    await command('sop-boutique-add', { item: { asin, title: 'Modular drawer organizer', price: 35, keyword: 'drawer organizer', url: 'https://www.amazon.com/dp/' + asin } });
    await command('sop-boutique-update', { asin, patch: {
      sellerlens: { tier: 'A', composite_score: 78.5, ai_verdict: 'GO', ai_headline: 'Consistent demand; verify sourcing costs.' },
      compliance: { status: 'passed', checks: ['trademark', 'design'] },
      ip_report: { verdict: '可上', dims: { trademark_text: { scanned: true, hit_count: 0 }, design_patent: { scanned: true, hit_count: 0 } }, refs: [], hits: [] },
      teardown: { status: 'ok', bullets: ['Modular compartments', 'Reusable material'], pain_points: { themes: [{ label: 'Compartment fit', hits: 12 }] } },
      profit: { sale_price_usd: 35, cost_cny: 22, weight_kg: 0.4, fba_fee_usd: 4.2, acos_pct: 15 }, diff_note: 'Adjust divider spacing and corner radius.'
    } });
    const generated = await command('sop-cad-generate', { asin, engine: 'builtin', spec: { template: 'organizer_tray', length_mm: 300, width_mm: 200, height_mm: 65 } });
    assert(generated.ok); await command('hub-save', { id: 'safesellai', enabled: true, url: fixture.url, token: 'isolated-test-only' });
    for (let step = 0; step < 6; step++) {
      await js(`document.querySelectorAll('#sop-stepper button')[${step}].click()`);
      assert.equal(await js("[...document.querySelectorAll('.bt-step-body')].filter(e=>!e.hidden).length"), 1);
    }
    await command('sop-set-mode', { mode: 'distribution' });
    assert.equal(await js("[...document.querySelectorAll('.bt-step-header')].filter(e=>!e.hidden).length"), 0);
    assert.equal(await js("document.getElementById('bt-focus-body-0').hidden"), false, 'distribution search remains available');
    await command('sop-set-mode', { mode: 'boutique' });
    await js("window.switchStudio('discovery'); document.querySelectorAll('#sop-stepper button')[3].click(); document.getElementById('cad-view-3d').click()");
    await until(() => js("document.getElementById('cad-view-message').textContent.includes('offline') || document.getElementById('cad-view-message').textContent.includes('离线')"), 'STL view');
    await js("document.getElementById('cad-stl-canvas').scrollIntoView({block:'center'})");
    await until(() => js("document.getElementById('cad-stl-canvas').width > 300"), 'painted STL canvas');
    await wait(200);
    const before = await js("document.getElementById('cad-stl-canvas').toDataURL()");
    await js("document.getElementById('cad-front').click()"); await wait(150);
    assert((await js("document.getElementById('cad-stl-canvas').toDataURL()")) !== before, 'camera preset changes pixels');
    const front = await js("document.getElementById('cad-stl-canvas').toDataURL()");
    await js("document.getElementById('cad-top').click()"); await wait(100);
    assert((await js("document.getElementById('cad-stl-canvas').toDataURL()")) !== front, 'top view changes pixels');
    const top = await js("document.getElementById('cad-stl-canvas').toDataURL()");
    await js("document.getElementById('cad-stl-canvas').dispatchEvent(new WheelEvent('wheel', {deltaY:-180,cancelable:true}))"); await wait(100);
    assert((await js("document.getElementById('cad-stl-canvas').toDataURL()")) !== top, 'wheel zoom changes pixels');
    await js("document.getElementById('cad-iso').click()");
    await wait(100);
    const preDrag = await js("document.getElementById('cad-stl-canvas').toDataURL()");
    const position = await js("(()=>{const r=document.getElementById('cad-stl-canvas').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()");
    win.webContents.sendInputEvent({type:'mouseDown', ...position, button:'left', clickCount:1});
    win.webContents.sendInputEvent({type:'mouseMove', x:position.x+70, y:position.y+25, movementX:70, movementY:25});
    win.webContents.sendInputEvent({type:'mouseUp', x:position.x+70, y:position.y+25, button:'left', clickCount:1});
    await wait(100);
    assert((await js("document.getElementById('cad-stl-canvas').toDataURL()")) !== preDrag, 'native left drag rotates geometry');
    await js("document.getElementById('cad-iso').click()");
    const rendered = await command('cad-render-views', { asin });
    assert.equal(path.basename(rendered.path), 'render-iso.png'); assert.equal(path.dirname(rendered.path), generated.draft.files.dir);
    const img = nativeImage.createFromPath(rendered.path); assert.deepEqual(img.getSize(), { width: 1024, height: 768 });
    fs.copyFileSync(rendered.path, path.join(evidence, `${mode}-render-iso.png`));
    await js("document.getElementById('cad-recheck').click()");
    await until(() => js("!document.getElementById('cad-review-consent').hidden && !document.getElementById('cad-review-confirm').disabled"), 'visible consent gate');
    await js("document.getElementById('cad-review-cancel').click()");
    assert.equal(await js("document.getElementById('cad-review-consent').hidden"), true);
    const quote = await command('sop-cad-ip-recheck', { asin, category: 'home furniture' });
    assert.equal(fixture.state.calls.filter(c => c.name === 'website_request').length, 0, 'quote never scans');
    await assert.rejects(command('sop-cad-ip-recheck', { ...quote, approved: true, budget: 1 }), /BUDGET/);
    await js("document.getElementById('cad-recheck').click()");
    await until(() => js("!document.getElementById('cad-review-consent').hidden && !document.getElementById('cad-review-confirm').disabled"), 'repeat consent gate');
    await js("document.getElementById('cad-review-confirm').click()");
    await until(async () => (await command('state')).sop.boutique.items[0].model_draft.design_recheck?.status === 'clear', 'click to scan and persist');
    await command('sop-cad-ip-recheck', { ...quote, approved: true, budget: 8 });
    assert.equal(fixture.state.calls.filter(c => c.name === 'website_request').length, 1);
    const brief = await command('sop-boutique-export-brief'); assert.match(fs.readFileSync(brief.path, 'utf8'), /Design patent recheck/);
    const matrix = [];
    for (const locale of ['zh-CN', 'en']) for (const theme of ['light', 'dark']) {
      await command('set-locale', { locale }); await command('set-theme', { theme });
      if (locale === 'en') assert.doesNotMatch(await js("document.getElementById('cad-view-message').textContent"), /[\u4e00-\u9fff]/, 'dynamic status switches to English');
      await js("document.querySelectorAll('#sop-stepper button')[3].click()");
      await wait(120);
      const sizes = await js(`(() => {
        const card=document.getElementById('boutique-sop-card');
        const focused=card.getBoundingClientRect().height;
        document.getElementById('bt-focus-toggle').click(); const expanded=card.getBoundingClientRect().height;
        document.getElementById('bt-focus-toggle').click();
        return {focused,expanded,reduction:1-focused/expanded};
      })()`);
      matrix.push({ locale, theme, ...sizes });
      await js("document.getElementById('bt-step-cad').scrollIntoView({block:'start'}); document.querySelector('.studio-body').scrollTop-=8"); await wait(200);
      fs.writeFileSync(path.join(evidence, `${mode}-${locale}-${theme}-cad.png`), (await win.webContents.capturePage()).toPNG());
      await js("document.querySelectorAll('#sop-stepper button')[1].click()"); await wait(250);
      fs.writeFileSync(path.join(evidence, `${mode}-${locale}-${theme}-focus.png`), (await win.webContents.capturePage()).toPNG());
    }
    const widths = [];
    for (const width of [300, 400, 500, 590]) {
      await command('set-panel-width', { width }); await js("document.querySelectorAll('#sop-stepper button')[3].click()"); await wait(120);
      const overflow = await js(`(() => {
        const visible = e => e.getBoundingClientRect().height > 0 && !e.closest('[hidden]');
        return [...document.querySelectorAll('.bt-step-header,.cad-preview-toolbar button,#cad-recheck')].filter(visible).filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>({id:e.id,text:e.textContent,width:e.clientWidth,scroll:e.scrollWidth}));
      })()`);
      widths.push({ width, overflow });
      fs.writeFileSync(path.join(evidence, `${mode}-narrow-${width}.png`), (await win.webContents.capturePage()).toPNG());
    }
    for (const [scenario, category, expected] of [['high','pet','is-review'],['unscanned','tool hardware','is-unscanned']]) {
      fixture.state.scenario = scenario;
      const q = await command('sop-cad-ip-recheck', {asin,category});
      await command('sop-cad-ip-recheck', {...q,approved:true,budget:8}); await wait(100);
      const classes = await js("document.getElementById('cad-review-result').className"); assert(classes.includes(expected));
      const text = await js("document.getElementById('cad-review-result').textContent");
      if (scenario === 'high') assert.match(text, /USD123456S1.*91%/);
      else { assert.match(text, /Not scanned/); assert(!classes.includes('is-clear')); }
      fs.writeFileSync(path.join(evidence, `${mode}-${scenario}.png`), (await win.webContents.capturePage()).toPNG());
    }
    const occt = [];
    for (const [name, expectedHash] of [['occt-shape.stl', '41793c78563624205829ef9877cc9d9f12ce9cf87ab229a786731600465734b6'], ['occt-binary.stl', 'c7204731e8202f9f8f19192f95699429d7912e4dfc6a44802ebe30693c1895b7']]) {
      const fixturePath = path.join(evidence, name);
      if (!fs.existsSync(fixturePath)) continue; // Public external fixture is explicitly supplied by the acceptance run.
      const bytes = fs.readFileSync(fixturePath); assert.equal(createHash('sha256').update(bytes).digest('hex'), expectedHash);
      fs.writeFileSync(generated.draft.files.stl, bytes);
      const draft = (await command('state')).sop.boutique.items[0].model_draft;
      await command('sop-boutique-update', { asin, patch: { model_draft: { ...draft, kernel: 'cadquery_occt', render: null, design_recheck: null, created_at: name } } });
      await js("document.querySelectorAll('#sop-stepper button')[3].click();document.getElementById('cad-view-3d').click()"); await wait(300);
      const result = await command('cad-render-views', { asin });
      assert.equal(nativeImage.createFromPath(result.path).getSize().width, 1024);
      fs.copyFileSync(result.path, path.join(evidence, `${mode}-${name}.png`));
      const performance = await js(`(() => {const mesh=VaStl.parseStl(Uint8Array.from(atob(${JSON.stringify(bytes.toString('base64'))}),c=>c.charCodeAt(0)));const c=document.createElement('canvas');c.width=480;c.height=240;const times=[];for(let i=0;i<5;i++){const start=performance.now();VaStl.drawMesh(c,mesh,{yaw:i*.2});times.push(performance.now()-start);}return {triangles:mesh.count,render_ms:times};})()`);
      occt.push({ name, sha256: expectedHash, ...performance });
    }
    fs.writeFileSync(path.join(evidence, `${mode}-metrics.json`), JSON.stringify({ matrix, widths, occt, errors, profile, version: (await command('state')).version }, null, 2));
    assert(matrix.every(row => row.reduction >= 0.55), 'focus reduction >= 55%: ' + JSON.stringify(matrix));
    assert(widths.every(row => !row.overflow.length), 'no narrow text/button clipping: ' + JSON.stringify(widths));
    assert.deepEqual(errors, [], 'no renderer or CSP errors');
    console.log('PASS M1 real Electron: offline STL, PNG, consent/budget, receipt, exports, four locale/theme combinations', JSON.stringify(matrix));
  } catch (error) {
    fs.writeFileSync(path.join(evidence, `${mode}-failure.log`), String(error.stack || error));
    if (win && !win.isDestroyed()) {
      try { fs.writeFileSync(path.join(evidence, `${mode}-failure.png`), (await win.webContents.capturePage()).toPNG()); }
      catch (captureError) { console.error('Failure screenshot unavailable:', captureError.message); }
    }
    throw error;
  } finally { await fixture.close(); }
}
if (process.versions.electron) {
  verify().then(() => app.exit(0), error => { console.error(error.stack); app.exit(1); });
} else {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'va-m1-desktop-'));
  const env = { ...process.env, VA_SKIP_UPDATER:"1", VA_SKIP_ONBOARDING:"1" }; delete env.ELECTRON_RUN_AS_NODE;
  const evidence = arg('--evidence') || path.join(root, 'evidence', 'milestone-1-20261129');
  const child = spawn(require('electron'), [__filename, '--disable-gpu', '--user-data-dir=' + profile,
    '--data-dir', profile, '--download-dir', path.join(profile, 'downloads'), '--port', '0', '--mode', arg('--mode') || 'internal', '--evidence', evidence], { env, stdio: 'inherit', windowsHide: true });
  child.on('error', error => { console.error(error); process.exitCode = 1; });
  child.on('exit', code => { process.exitCode = code ?? 1; });
}
