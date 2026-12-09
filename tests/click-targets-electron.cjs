const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { app, BrowserWindow } = require('electron');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vamoon-click-targets-'));
app.setPath('userData', profile);
let server, window, engine;
const results = [];
async function check(name, action) {
  await action(); results.push({ name, passed: true }); console.log('PASS ' + name);
}

app.whenReady().then(async () => {
  try {
    const { BrowserEngine } = await import('../src/engine.js');
    window = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    engine = new BrowserEngine(window, profile, null, { mode: 'oss' });
    const html = `<!doctype html><meta charset="utf-8"><title>Click target regression</title>
      <style>.pointer{cursor:pointer}.card{display:inline-block;padding:12px;margin:8px}</style>
      <span id="enterprise" class="card pointer">飞书一键登录</span>
      <div id="save" class="card pointer">保存并复查</div>
      <span id="hidden" style="display:none;cursor:pointer">隐藏入口</span>
      <span id="transparent" style="opacity:0;cursor:pointer">透明入口</span>
      <div aria-hidden="true"><span class="pointer">隐藏容器入口</span></div>
      <span id="disabled" class="card pointer" aria-disabled="true">不可用入口</span>
      <span id="covered" class="card pointer" style="position:relative">遮挡入口<i style="position:absolute;inset:0;background:white;z-index:2"></i></span>
      <button id="native">原生按钮</button>
      <div onclick="void 0"><button>嵌套原生按钮</button></div>
      <span id="plain">普通说明</span><input type="password" value="fixture-secret">
      <p id="count">完成次数 0</p>
      <script>let count=0; const done=()=>document.getElementById('count').textContent='完成次数 '+(++count);
      document.getElementById('enterprise').onclick=done;
      document.getElementById('save').addEventListener('click',done);
      for(const id of ['hidden','transparent','disabled','covered'])document.getElementById(id).onclick=done;
      </script>`;
    server = http.createServer((_req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(html); });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = 'http://127.0.0.1:' + server.address().port;
    const tab = await engine.newTab(url);
    const who = 'click-targets-qa';
    const rpc = (tool, args = {}, client = who) => engine.execute(tool, args, client);
    let lease = await rpc('browser_claim', { tab_id: tab.id });
    const snap = options => rpc('browser_snapshot', { tab_id: tab.id, max_nodes: 400, ...options });
    const argsFor = (s, name) => {
      const target = s.elements.find(x => x.name === name && x.ref);
      assert(target, 'Missing actionable ref for ' + name);
      return { tab_id: tab.id, lease_token: lease.lease_token, snapshot_id: s.snapshot_id, ref: target.ref, request_id: randomUUID() };
    };
    await check('Visible framework text/card controls have one ref, native controls are not duplicated', async () => {
      const s = await snap();
      for (const name of ['飞书一键登录', '保存并复查', '原生按钮', '嵌套原生按钮']) {
        assert.equal(s.elements.filter(x => x.name === name && x.ref).length, 1, name);
      }
      for (const name of ['隐藏入口', '透明入口', '隐藏容器入口', '普通说明']) assert(!s.elements.some(x => x.name === name && x.ref), name);
      assert(!JSON.stringify(s).includes('fixture-secret'));
    });
    await check('Interactive/name-filter snapshots surface text targets without values', async () => {
      const s = await snap({ mode: 'interactive', name_contains: '飞书' });
      assert.equal(s.elements.filter(x => x.ref && x.name === '飞书一键登录').length, 1);
      assert(s.elements.every(x => x.value === undefined));
    });
    await check('Background generic click invokes the real handler; replay does not double-submit', async () => {
      const a = argsFor(await snap(), '飞书一键登录');
      const first = await rpc('browser_click', a);
      assert(first.elements.some(x => x.name === '完成次数 1'));
      const replay = await rpc('browser_click', a);
      assert.equal(replay.replayed, true);
      assert((await snap()).elements.some(x => x.name === '完成次数 1'));
    });
    await check('Pointer target with addEventListener invokes the actual handler', async () => {
      await rpc('browser_click', argsFor(await snap(), '保存并复查'));
      assert((await snap()).elements.some(x => x.name === '完成次数 2'));
    });
    await check('CDP mouse-dispatch path invokes the text target in an isolated hidden renderer', async () => {
      const original = engine.isBackgroundTab;
      engine.isBackgroundTab = () => false;
      try {
        await rpc('browser_click', argsFor(await snap(), '飞书一键登录'));
        assert((await snap()).elements.some(x => x.name === '完成次数 3'));
      } finally { engine.isBackgroundTab = original; }
    });
    await check('Other clients cannot use a claimed tab', async () => {
      await assert.rejects(rpc('browser_click', argsFor(await snap(), '飞书一键登录'), 'another-client'), { code: 'TAB_BUSY' });
    });
    await check('ARIA-disabled targets cannot be clicked', async () => {
      await assert.rejects(rpc('browser_click', argsFor(await snap(), '不可用入口')), { code: 'ELEMENT_NOT_INTERACTABLE' });
    });
    await check('Covered targets retain hit-testing protection', async () => {
      // The overlay is a sibling so the real click target must fail its center hit test.
      await tab.view.webContents.executeJavaScript(`(() => { const el=document.getElementById('covered'), r=el.getBoundingClientRect();
        const cover=document.createElement('div'); cover.style.cssText='position:fixed;z-index:999;background:white;left:'+r.x+'px;top:'+r.y+'px;width:'+r.width+'px;height:'+r.height+'px';document.body.appendChild(cover); })()`);
      await assert.rejects(rpc('browser_click', argsFor(await snap(), '遮挡入口')), { code: 'ELEMENT_COVERED' });
    });
    await check('Stale snapshots are rejected after navigation', async () => {
      const a = argsFor(await snap(), '飞书一键登录');
      await rpc('browser_navigate', { tab_id: tab.id, lease_token: lease.lease_token, request_id: randomUUID(), url: url + '/again' });
      await assert.rejects(rpc('browser_click', a), { code: 'STALE_SNAPSHOT' });
    });
    await check('Human pause still rejects generic-target actions', async () => {
      const a = argsFor(await snap(), '飞书一键登录');
      engine.pause();
      await assert.rejects(rpc('browser_click', a), { code: 'PAUSED' });
      engine.resume();
      lease = await rpc('browser_claim', { tab_id: tab.id });
    });
    console.log(JSON.stringify({ results, isolated_profile: true, visible_windows: false, external_business_requests: 0 }));
  } catch (error) { console.error(error.stack); process.exitCode = 1; }
  finally {
    for (const tab of engine?.tabs.values() || []) tab.view.webContents.close();
    window?.destroy();
    if (server) await new Promise(resolve => server.close(resolve));
    app.exit(process.exitCode || 0);
  }
});
