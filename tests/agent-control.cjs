const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const arg = name => { const i = process.argv.indexOf(name); return i < 0 ? null : process.argv[i + 1]; };
async function until(fn, label) {
  for (let i = 0; i < 160; i++) { const value = await fn(); if (value) return value; await wait(80); }
  throw Error('Timed out: ' + label);
}

async function verify() {
  const { app, BrowserWindow } = require('electron');
  const directory = arg('--data-dir'), evidence = arg('--evidence'), mode = arg('--mode');
  const phase = arg('--phase');
  const results = [], errors = [];
  const deadline = setTimeout(() => { console.error('Agent control QA exceeded 90 seconds'); app.exit(1); }, 90_000);
  let fixture, win;
  const check = async (name, action) => { await action(); results.push(name); console.log('PASS ' + name); };
  app.on('web-contents-created', (_event, wc) => wc.on('console-message', event => {
    if (event.level === 'error' && !/Autofill|GPU|favicon/.test(event.message)) errors.push(event.message);
  }));
  try {
    await import('../src/main.js');
    const runtime = await until(() => fs.existsSync(path.join(directory, 'runtime.json')) &&
      JSON.parse(fs.readFileSync(path.join(directory, 'runtime.json'), 'utf8')), 'runtime');
    const rpc = async (tool, args = {}, client = 'control-qa') => {
      const response = await fetch(runtime.endpoint + '/rpc', { method: 'POST',
        headers: { Authorization: 'Bearer ' + runtime.token, 'Content-Type': 'application/json', 'X-Agent-Client': client },
        body: JSON.stringify({ tool, args }) });
      const body = await response.json();
      if (!response.ok) throw Object.assign(Error(body.message), { code: body.error });
      return body.result;
    };
    win = await until(() => BrowserWindow.getAllWindows().find(w => /index(?:\.oss)?\.html/.test(w.webContents.getURL()) && !w.webContents.isLoading()), 'window');
    win.webContents.setBackgroundThrottling(false);
    const js = source => win.webContents.executeJavaScript(source);
    const command = (name, args = {}) => js(`window.browserUI.command(${JSON.stringify(name)},${JSON.stringify(args)})`);
    await until(() => js("Boolean(document.getElementById('agent-control-auto')?.onchange)"), 'control UI');
    await until(async () => (await rpc('browser_tabs')).tabs.some(t => t.ready && !t.loading), 'startup tab');
    win.hide();

    if (phase !== 'full') {
      const expected = phase === 'restored-auto';
      await check('Preference and checkbox restored after restart: ' + expected, async () => {
        assert.equal((await rpc('browser_status')).agent_control_automatic, expected);
        assert.equal(await js("document.getElementById('agent-control-auto').checked"), expected);
        const idleTab = await command('new', { url: 'about:blank' });
        const args = { tab_id: idleTab.id, request_id: randomUUID(), y: 0 };
        if (expected) await rpc('browser_scroll', args);
        else await assert.rejects(rpc('browser_scroll', args), { code: 'LEASE_REQUIRED' });
      });
      await command('set-agent-control', { automatic: true });
      return;
    }

    await check('Existing profiles without the new preference default to automatic control', async () => {
      assert.equal((await rpc('browser_status')).agent_control_automatic, true);
      assert.equal(await js("document.getElementById('agent-control-auto').checked"), true);
    });
    fixture = http.createServer((_req, res) => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end('<!doctype html><title>Control fixture</title><h1>Agent control test</h1><input aria-label="Title"><button onclick="document.querySelector(\'p\').textContent=++window.count">Save</button><p>0</p><script>window.count=0</script>');
    });
    await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
    const url = 'http://127.0.0.1:' + fixture.address().port;
    const tab = await command('new', { url });
    const snap = () => rpc('browser_snapshot', { tab_id: tab.id });
    const target = (s, name) => ({ tab_id: tab.id, snapshot_id: s.snapshot_id,
      ref: s.elements.find(e => e.name === name && e.ref).ref, request_id: randomUUID() });
    await check('Fill and click work through authenticated RPC without browser_claim or lease_token', async () => {
      await rpc('browser_fill', { ...target(await snap(), 'Title'), text: 'Automatic control' });
      const args = target(await snap(), 'Save');
      await rpc('browser_click', args);
      assert((await snap()).elements.some(e => e.name === '1'));
      assert.equal((await rpc('browser_click', args)).replayed, true);
      assert((await snap()).elements.some(e => e.name === '1'));
      assert.equal((await rpc('browser_receipt', { request_id: args.request_id })).status, 'completed');
    });
    await check('Another active client cannot take the same tab; release needs its actual token', async () => {
      await assert.rejects(rpc('browser_scroll', { tab_id: tab.id, request_id: randomUUID(), y: 0 }, 'other-agent'), { code: 'TAB_BUSY' });
      await assert.rejects(rpc('browser_release', { tab_id: tab.id, lease_token: 'not-the-token' }), { code: 'LEASE_REQUIRED' });
    });
    await check('Human navigation invalidates old refs and allows the next fresh action automatically', async () => {
      const old = target(await snap(), 'Save');
      await command('navigate', { tab_id: tab.id, url: url + '/changed' });
      await assert.rejects(rpc('browser_click', old), { code: 'STALE_SNAPSHOT' });
      await rpc('browser_click', target(await snap(), 'Save'));
      assert((await snap()).elements.some(e => e.name === '1'));
    });
    await check('Human pause blocks control and the Resume button restores automatic operation', async () => {
      await command('pause');
      await assert.rejects(rpc('browser_click', target(await snap(), 'Save')), { code: 'PAUSED' });
      assert.equal(await js("document.getElementById('resume').hidden"), false);
      await js("document.getElementById('resume').click()");
      await until(async () => !(await rpc('browser_status')).paused, 'resume button');
      await rpc('browser_click', target(await snap(), 'Save'));
    });
    await check('Manual mode requires a claim and explicit legacy tokens still work', async () => {
      await command('set-agent-control', { automatic: false });
      await assert.rejects(rpc('browser_scroll', { tab_id: tab.id, request_id: randomUUID(), y: 0 }), { code: 'LEASE_REQUIRED' });
      const lease = await rpc('browser_claim', { tab_id: tab.id });
      await rpc('browser_scroll', { tab_id: tab.id, lease_token: lease.lease_token, request_id: randomUUID(), y: 0 });
      await rpc('browser_release', { tab_id: tab.id, lease_token: lease.lease_token });
      await assert.rejects(command('set-agent-control', { automatic: 'true' }), /boolean/);
      assert.equal((await rpc('browser_status')).agent_control_automatic, false);
      await js("document.getElementById('agent-control-auto').click()");
      await until(async () => (await rpc('browser_status')).agent_control_automatic, 'auto checkbox');
    });

    // Exercise the production lease methods with deterministic clocks/identities,
    // rather than making the integration suite wait three minutes per boundary.
    const { BrowserEngine } = await import('../src/engine.js');
    const unit = Object.assign(Object.create(BrowserEngine.prototype), {
      paused: false, agentControlAutomatic: true, pauseGeneration: 0, tabs: new Map(),
      emit() {}, describe: t => ({ id: t.id, owner: t.lease?.client }),
      watches: { endAll() {} }, plugins: { onPause() {}, onResume() {} },
    });
    const row = { id: 'unit-tab', epoch: 0, lease: null }; unit.tabs.set(row.id, row);
    await check('Idle and expired same-client leases automatically acquire/renew; old tokens remain compatible', () => {
      const token = unit.requireLease(row, {}, 'alpha');
      row.lease.expires = Date.now() - 1;
      assert.equal(unit.requireLease(row, { lease_token: token }, 'alpha'), token);
      row.lease.expires = Date.now() - 1;
      assert.equal(unit.requireLease(row, {}, 'alpha'), token);
      assert(row.lease.expires > Date.now());
      assert.throws(() => unit.requireLease(row, { lease_token: 'wrong' }, 'alpha'), { code: 'LEASE_REQUIRED' });
      assert.throws(() => unit.requireLease(row, {}, 'beta'), { code: 'TAB_BUSY' });
      row.lease.expires = Date.now() - 1;
      assert.notEqual(unit.requireLease(row, {}, 'beta'), token);
    });
    await check('In-flight actions cannot reacquire after pause/resume, navigation, or revocation', () => {
      const pausedGuard = unit.leaseGuard(row, {}, 'beta');
      unit.pause(); unit.resume();
      assert.throws(pausedGuard, { code: 'PAUSED' });
      const navigatedGuard = unit.leaseGuard(row, {}, 'beta');
      row.epoch++;
      assert.throws(navigatedGuard, { code: 'STALE_SNAPSHOT' });
      const revokedGuard = unit.leaseGuard(row, {}, 'beta');
      row.lease = null;
      assert.throws(revokedGuard, { code: 'LEASE_REQUIRED' });
      unit.requireLease(row, {}, 'beta');
    });
    await check('Actions already queued before a pause stay cancelled after Resume', async () => {
      unit.queues = new Map(); unit.plugins.isUnscoped = () => false;
      unit.toolDefinitions = () => [['browser_scroll', '', {}, true]];
      let unblock, dispatched = 0;
      unit.dispatch = () => { dispatched++; };
      const pending = unit.enqueue(row.id, () => new Promise(resolve => { unblock = resolve; }));
      await until(() => unblock, 'queued blocker');
      const queued = unit.execute('browser_scroll', { tab_id: row.id, request_id: randomUUID(), y: 0 }, 'beta');
      unit.pause(); unit.resume(); unblock();
      await pending;
      await assert.rejects(queued, { code: 'PAUSED' });
      assert.equal(dispatched, 0);
    });
    await check('Unknown receipts still pause writes and never replay the uncertain action', async () => {
      const { ReceiptStore } = await import('../src/receipt-store.js');
      const dir = path.join(directory, 'unit-receipts'); fs.mkdirSync(dir);
      unit.receiptStore = new ReceiptStore(dir);
      let called = 0;
      const args = { request_id: randomUUID(), tab_id: row.id };
      const action = () => { called++; throw Error('Fixture outcome lost'); };
      await assert.rejects(unit.mutate('browser_click', args, 'beta', action), /Fixture outcome lost/);
      assert.equal(unit.paused, true);
      await assert.rejects(unit.mutate('browser_click', args, 'beta', action), { code: 'OUTCOME_UNCERTAIN' });
      assert.throws(() => unit.requireLease(row, {}, 'beta'), { code: 'PAUSED' });
      assert.equal(called, 1);
    });
    await check('Both languages and themes show a visible default-control checkbox without overflow', async () => {
      win.setSize(1360, 900);
      win.showInactive();
      win.moveTop();
      await command('set-panel-width', { width: 430 });
      await js("document.getElementById('settings-toggle').click()");
      for (const locale of ['zh-CN', 'en']) for (const theme of ['light', 'dark']) {
        await command('set-locale', { locale }); await command('set-theme', { theme }); await wait(300);
        const ui = await js(`(() => { const c=document.getElementById('agent-control-auto'), r=c.getBoundingClientRect(), l=c.closest('label');return {checked:c.checked,visible:r.width>0&&r.height>0,label:l.textContent.trim(),overflow:l.scrollWidth>l.clientWidth+1};})()`);
        assert.equal(ui.checked, true); assert.equal(ui.visible, true); assert.equal(ui.overflow, false);
        assert.match(ui.label, locale === 'zh-CN' ? /默认允许 Agent 控制/ : /Allow agent control by default/);
        await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
        const image = await win.webContents.capturePage(undefined, { stayHidden: true });
        assert(!image.isEmpty(), 'Rendered screenshot must contain pixels');
        fs.writeFileSync(path.join(evidence, `${mode}-${locale}-${theme}.png`), image.toPNG());
      }
    });
    // No signed-in business pages or installed browser profile are used here.
    await command('set-agent-control', { automatic: false });
    const saved = JSON.parse(fs.readFileSync(path.join(directory, 'agent-control.json'), 'utf8'));
    assert.equal(saved.automatic, false);
    assert.deepEqual(errors.filter(e => !e.includes('Automatic control must be a boolean')), []);
  } catch (error) {
    console.error(error.stack); process.exitCode = 1;
    if (win && !win.isDestroyed()) {
      const shot = await win.webContents.capturePage(undefined, { stayHidden: true }).catch(() => null);
      if (shot) fs.writeFileSync(path.join(evidence, `${mode}-${phase}-failure.png`), shot.toPNG());
    }
  } finally {
    clearTimeout(deadline);
    fs.writeFileSync(path.join(evidence, `${mode}-${phase}.json`), JSON.stringify({ results, errors, passed: !process.exitCode, profile: directory }, null, 2));
    fixture?.close(); app.exit(process.exitCode || 0);
  }
}

if (process.versions.electron) void verify();
else {
  const { spawn } = require('node:child_process');
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const evidence = process.env.VAMOON_CONTROL_EVIDENCE || path.join(root, 'evidence', 'agent-control-default-20261202');
  fs.mkdirSync(evidence, { recursive: true });
  (async () => {
    for (const mode of ['internal', 'oss']) {
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vamoon-agent-control-'));
      for (const phase of ['full', 'restored-manual', 'restored-auto']) {
        await new Promise((resolve, reject) => {
          const child = spawn(require('electron'), [__filename, '--no-onboarding', '--disable-gpu', '--data-dir', directory, '--port', '0', '--mode', mode, '--phase', phase, '--evidence', evidence], { env, stdio: 'inherit', windowsHide: true });
          child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(Error(`Control test ${mode}/${phase}: ${code}`)));
        });
        fs.rmSync(path.join(directory, 'runtime.json'), { force: true });
      }
    }
  })().catch(error => { console.error(error); process.exitCode = 1; });
}
