const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os'), http = require('node:http');
const { spawn } = require('node:child_process');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const arg = name => { const index = process.argv.indexOf(name); return index < 0 ? null : process.argv[index + 1]; };
async function until(check, label) { for (let n = 0; n < 160; n++) { const value = await check(); if (value) return value; await delay(50); } throw Error('Timed out: ' + label); }
async function verify() {
  const { app, BrowserWindow } = require('electron'), directory = arg('--data-dir'), evidence = arg('--evidence');
  if (evidence) fs.mkdirSync(evidence, { recursive: true });
  const errors = [], mockHeaders = []; let calls = 0, watchValue = 10;
  app.on('web-contents-created', (_event, contents) => contents.on('console-message', event => { if (event.level === 'error' && !/Autofill|GPU/.test(event.message)) errors.push(event.message); }));
  const mock = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/watch-page') { res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Watch fixture</title><div id="metric">' + watchValue + '</div>'); return; }
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    let body = ''; for await (const chunk of req) body += chunk;
    const request = JSON.parse(body || '{}'); mockHeaders.push(req.headers.authorization || null);
    if (request.id == null) { res.writeHead(202).end(); return; }
    let result = {};
    if (request.method === 'initialize') result = { protocolVersion: request.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'hello-fixture', version: '1.0.0' } };
    if (request.method === 'tools/list') result = { tools: [{ name: 'echo', description: 'Echo a generic note', inputSchema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false } }] };
    if (request.method === 'tools/call') { calls++; result = { content: [{ type: 'text', text: request.params.arguments.value }], structuredContent: { value: request.params.arguments.value } }; }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }));
  });
  await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
  try {
    const main = await import('../src/main.js'); await until(() => fs.existsSync(path.join(directory, 'runtime.json')), 'runtime');
    const { engine } = main.desktopTestRuntime(), win = engine.window;
    await until(() => [...engine.tabs.values()].some(t => t.ready), 'initial tab');
    const js = async (contents, code) => { try { return await contents.executeJavaScript(code); } catch (error) { console.error('Renderer diagnostics:', JSON.stringify(errors)); throw error; } }, ui = (name, payload = {}) => js(win.webContents, `browserUI.command(${JSON.stringify(name)},${JSON.stringify(payload)})`);
    const runtime = JSON.parse(fs.readFileSync(path.join(directory, 'runtime.json'))); let sequence = 0;
    const mcp = async (method, params = {}) => {
      const res = await fetch(runtime.endpoint + '/mcp', { method: 'POST', headers: { Authorization: 'Bearer ' + runtime.token, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'X-Agent-Client': 'phase3-test' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++sequence, method, params }) });
      return res.json();
    };
    const initial = await engine.execute('browser_module_list', {}, 'phase3');
    assert(initial.modules.some(m => m.id === 'mod-mailbox')); assert(initial.packs.some(p => p.id === 'commerce-pack'));
    assert.equal(initial.modules.some(m => m.id === 'commerce-sellerstar'), engine.mode === 'internal');
    const baselineTools = (await mcp('tools/list')).result.tools.length;
    if (engine.mode === 'oss') assert.equal(baselineTools, 49);
    else assert(baselineTools > 49);
    console.log('PASS automatic mailbox and Commerce Pack assembly, edition boundary and base tool catalog');

    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../examples/hello-module/vamoon-module.json')));
    const panel = fs.readFileSync(path.join(__dirname, '../examples/hello-module/panel.html'), 'utf8');
    manifest.mcp_service.url = 'http://127.0.0.1:' + mock.address().port + '/mcp';
    await ui('module-install-external', { manifest, ui_documents: { 'sandbox://panel.html': panel } }); assert((await engine.execute('browser_module_list', {}, 'phase3')).modules.some(m => m.id === 'hello-module'));
    const health = await ui('module-probe', { module_id: 'hello-module' }); assert.equal(health.health, 'healthy', JSON.stringify(health));
    const request = { request_id: 'module-gateway-one', module_id: 'hello-module', tool: 'echo', args: { value: 'hello' } };
    const answer = await engine.execute('browser_module_call', request, 'phase3'); assert.equal(answer.structuredContent.value, 'hello');
    assert.equal((await engine.execute('browser_module_call', request, 'phase3')).replayed, true); assert.equal(calls, 1);
    const receipt = engine.receiptStore.get('phase3:' + request.request_id); assert.equal(receipt.module_id, 'hello-module'); assert.equal(receipt.profile_id, 'default'); assert.equal(receipt.risk_tier, 'read');
    assert.equal(engine.receiptStore.timeline.at(-1).module_id, 'hello-module');
    engine.profiles.update('default', { policy: { default_mode: 'read_only' } });
    await engine.execute('browser_module_call', { ...request, request_id: 'module-readonly-ok' }, 'phase3');
    engine.profiles.update('default', { policy: { allow_remote_relay: false } });
    await assert.rejects(() => engine.execute('browser_module_call', { ...request, request_id: 'module-remote-denied' }, 'phase3', { remote: true }), { code: 'POLICY_DENIED' });
    engine.profiles.update('default', { policy: { enabled_modules: [] } });
    await assert.rejects(() => engine.execute('browser_module_call', { ...request, request_id: 'module-policy-denied' }, 'phase3'), { code: 'MODULE_PERMISSION_DENIED' });
    engine.profiles.update('default', { policy: { default_mode: 'allow_auto', enabled_modules: null, allow_remote_relay: true } });
    await ui('module-set-profile-enabled', { module_id: 'hello-module', enabled: false });
    await assert.rejects(() => engine.execute('browser_module_call', { ...request, request_id: 'module-profile-denied' }, 'phase3'), { code: 'MODULE_PERMISSION_DENIED' });
    await ui('module-set-profile-enabled', { module_id: 'hello-module', enabled: true });
    console.log('PASS live HTTP MCP probe and gateway call, deduplicated module receipts, read-risk policy and Profile grants');

    await ui('module-set-exposure', { module_id: 'hello-module', mode: 'promoted' });
    const promoted = (await mcp('tools/list')).result.tools.find(t => t.name.startsWith('mod_hello_module_echo')); assert(promoted);
    const promotedCall = await mcp('tools/call', { name: promoted.name, arguments: { request_id: 'module-promoted-call', args: { value: 'promoted' } } });
    assert(!promotedCall.error && !promotedCall.result.isError, JSON.stringify(promotedCall));
    const countBeforeInvalid = calls;
    const invalid = await mcp('tools/call', { name: promoted.name, arguments: { request_id: 'module-promoted-invalid', args: { value: 4 } } });
    assert(invalid.error || invalid.result.isError); assert.equal(calls, countBeforeInvalid);
    await ui('module-set-exposure', { module_id: 'hello-module', mode: 'gateway' }); assert(!(await mcp('tools/list')).result.tools.some(t => t.name === promoted.name));
    console.log('PASS runtime promoted tools/list and tools/call, schema validation and immediate gateway removal');

    const bus = engine.contextBus, discovery = engine.moduleHost.getModule('commerce-discovery'), audit = engine.moduleHost.getModule('commerce-safesellai');
    const base = { envelope: 'va.record.v1', id: 'item-one', profile_id: 'default', source_module: discovery.id, type: 'commerce.product_candidate.v1',
      created_at: '2026-12-07T00:00:00Z', updated_at: '2026-12-07T00:00:00Z', data: { title: 'Example item' } };
    bus.publish(base, { callerModuleId: discovery.id, callerPermissions: discovery.permissions });
    assert.equal(bus.query({ profileId: 'default', callerPermissions: audit.permissions }).length, 1);
    assert.equal(bus.query({ profileId: 'another-profile', callerPermissions: audit.permissions }).length, 0);
    const report = { ...base, id: 'report-one', type: 'commerce.compliance_report.v1', source_module: audit.id, refs: ['item-one'], data: { status: 'review' } };
    bus.publish(report, { callerModuleId: audit.id, callerPermissions: audit.permissions });
    assert.throws(() => bus.publish(report, { callerModuleId: discovery.id, callerPermissions: discovery.permissions }), { code: 'MODULE_PERMISSION_DENIED' }); engine.emit();
    console.log('PASS typed candidate-to-report flow, Profile isolation and unauthorized publisher rejection');

    const stl = Buffer.from('solid sample\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid sample').toString('base64');
    for (const [renderer, data] of [['cad_3d', { base64: stl }], ['cad_blueprint', { svg: '<svg viewBox="0 0 20 20"><rect width="10" height="10"/></svg>' }], ['monitor_trend', { history: [{ at: 'today', price: 10 }, { at: 'tomorrow', price: 12 }] }]]) {
      const result = await engine.execute('surface_open', { request_id: 'module-renderer-' + renderer, type: 'viewer', renderer, data }, 'phase3');
      const contents = engine.surfaceRegistry.require(result.id).view.webContents;
      assert(await js(contents, renderer === 'cad_3d' ? 'Boolean(document.getElementById("model"))&&typeof VaStl.Viewer==="function"' : 'Boolean(document.querySelector("svg"))'));
      await ui('surface-close', { surface_id: result.id });
    }
    console.log('PASS Commerce Pack native offline CAD, blueprint and trend renderer bridges');

    // Execute the real non-domain panel in the shell, with the production CSP and IPC bridge.
    assert.equal((await ui('module-slot-content', { module_id: 'hello-module', slot_id: 'hello' })).html, panel);
    assert.equal(await js(win.webContents, 'VaMoonSlotHost.anchors.length'), 6);
    await until(() => js(win.webContents, 'Boolean(document.querySelector("#module-widgets button[data-module-id=hello-module]"))'), 'dynamic external widget');
    await js(win.webContents, 'document.querySelector("#module-widgets button[data-module-id=hello-module]").click()');
    await until(() => js(win.webContents, 'Boolean(document.querySelector("#module-widgets iframe"))'), 'production widget sandbox');
    assert.equal(await js(win.webContents, 'document.querySelector("#module-widgets iframe").getAttribute("sandbox")'), 'allow-scripts');
    await js(win.webContents, 'document.querySelector("#module-widgets button[data-module-id=hello-module]").click()');
    assert.equal(await js(win.webContents, 'document.querySelectorAll("#module-widgets iframe").length'), 0);
    await js(win.webContents, `window.slotEvents=[];window.slotContainer=document.createElement('div');document.body.append(slotContainer);window.testSlot=VaMoonSlotHost.mountSandboxedSlot(slotContainer,{moduleId:'hello-module',slotId:'hello',html:${JSON.stringify(panel)},context:{profile_id:'default'},onMessage:m=>slotEvents.push(m.type)});void 0;`);
    await until(() => js(win.webContents, `slotEvents.includes('va.slot.ready')`), 'real srcdoc script readiness');
    assert.equal(await js(win.webContents, 'testSlot.iframe.getAttribute("sandbox")'), 'allow-scripts');
    const frame = await until(() => win.webContents.mainFrame.frames.find(f => f.url === 'about:srcdoc'), 'sandbox frame');
    assert.equal(await frame.executeJavaScript('typeof browserUI'), 'undefined'); assert.equal(await frame.executeJavaScript('typeof require'), 'undefined');
    assert.equal(await frame.executeJavaScript('(()=>{try{return typeof parent.browserUI}catch{return "blocked"}})()'), 'blocked');
    await js(win.webContents, `window.dispatchEvent(new MessageEvent('message',{source:window,data:{type:'va.slot.action',action:'spoof'}}))`); assert.equal(await js(win.webContents, 'slotEvents.length'), 1);
    await frame.executeJavaScript(`parent.postMessage({type:'forbidden.type'},'*');parent.postMessage({type:'va.slot.action',text:'x'.repeat(40000)},'*');document.getElementById('hello').click()`);
    await until(() => js(win.webContents, 'slotEvents.length===2'), 'allowed action');
    assert.equal(await js(win.webContents, `(()=>{try{VaMoonSlotHost.mountSandboxedSlot(slotContainer,{moduleId:'hello-module',slotId:'bad',html:'<a href="javascript:alert(1)">bad</a>'});return false}catch{return true}})()`), true);
    await js(win.webContents, 'testSlot.dispose();slotContainer.remove()');
    console.log('PASS opaque iframe, nonce-compatible strict srcdoc CSP, denied host IPC/DOM, source/size/type checks and unsafe URL rejection');

    if (engine.workflowKernel && engine.webMonitor && engine.proxyPool) {
      let request = 0;
      const gateway = (module_id, tool, args = {}) => engine.execute('browser_module_call', { request_id: 'phase4-integration-' + (++request), module_id, tool, args }, 'phase4-test');
      let monitorClock = Date.now(); engine.webMonitor.now = () => monitorClock;
      const target = await gateway('mod-web-monitor', 'add_target', { url: 'http://127.0.0.1:' + mock.address().port + '/watch-page', selector: '#metric', type: 'number', interval_minutes: 60, abs_delta: 2 });
      await gateway('mod-web-monitor', 'run_checks', { id: target.id }); assert.equal(engine.webMonitor.state.targets[0].snapshots.at(-1).value, 10);
      monitorClock += 3600000; watchValue = 15; await gateway('mod-web-monitor', 'run_checks', { id: target.id });
      assert.equal((await gateway('mod-web-monitor', 'list_alerts')).alerts.length, 1);
      assert(engine.contextBus.query({ profileId: 'default', type: 'core.monitor_event.v1', callerPermissions: { records_read: ['*'] } }).length > 0);
      await gateway('mod-web-monitor', 'remove_target', { id: target.id });
      console.log('PASS real generic page monitoring through module gateway, numeric delta, ContextBus event and background-tab cleanup');

      const endpoint = await ui('proxy-pool-add', { proxy_rules: 'http://127.0.0.1:9', label: 'Phase 4 local fixture', fail_closed: true, username: 'phase4-test-user', password: 'phase4-test-password' });
      assert(!fs.readFileSync(path.join(directory, 'proxy-pool.json'), 'utf8').includes('phase4-test-password'));
      assert(!JSON.stringify(await ui('proxy-pool-list')).includes('phase4-test-user'));
      await ui('profile-create', { id: 'pool-fixture', name: 'Pool fixture' }); await ui('proxy-pool-bind', { endpoint_id: endpoint.id, profile_id: 'pool-fixture' });
      assert.equal(engine.profiles.require('pool-fixture').network.credential_ref, 'vault://proxy/pool-fixture');
      const { SecretVault } = await import('../src/secret-vault.js'); const vault = new SecretVault(directory, require('electron').safeStorage);
      assert.equal((await vault.get('proxy/pool-fixture')).password, 'phase4-test-password');
      await ui('profile-modal-open'); const manager = main.desktopTestRuntime().profileWindow;
      for (const locale of ['en', 'zh-CN']) for (const theme of ['light', 'dark']) {
        await ui('set-locale', { locale }); await ui('set-theme', { theme });
        await until(() => js(manager.webContents, `document.documentElement.lang===${JSON.stringify(locale)}&&document.documentElement.dataset.theme===${JSON.stringify(theme)}&&document.querySelector('#pool-endpoints option')?.value===${JSON.stringify(endpoint.id)}`), 'translated proxy pool');
        await js(manager.webContents, `document.getElementById('proxy-pool').scrollIntoView();true`); await delay(120);
        assert.equal(await js(manager.webContents, 'document.getElementById("pool-password").value'), '');
        if (evidence) fs.writeFileSync(path.join(evidence, `proxy-pool-${locale}-${theme}.png`), (await manager.webContents.capturePage()).toPNG());
      }
      manager.close(); await ui('profile-delete', { profile_id: 'pool-fixture' }); await ui('proxy-pool-remove', { endpoint_id: endpoint.id });
      console.log('PASS encrypted proxy pool CRUD, per-Profile credential binding and bilingual light/dark pool manager');

      assert.equal(engine.moduleHost.getModule('mod-command-deck').health, 'healthy');
      assert.equal(engine.moduleHost.getModule('mod-command-deck').external_tool_exposure, 'gateway');
      engine.apiConnectors.register({ id: 'deck-fixture', name: 'Deck fixture', auth_type: 'api_key',
        actions: { update: { risk_tier: 'commit', reversible: true, transport: 'api' } },
        sync: async () => ({ records: [{ type: 'core.message.v1', external_id: 'same-id', title: 'Fixture', currency: 'EUR', amount: 2 }], replace_existing: true }),
        execute: async () => ({ ok: true, version: 2 }) });
      await ui('profile-create', { id: 'deck-fixture', name: 'Deck fixture' });
      await engine.apiConnectors.saveCredentials('deck-fixture', 'deck-fixture', { token: 'isolated-deck-fixture-value' });
      assert.equal((await gateway('mod-command-deck', 'deck_sync', { profile_id: 'deck-fixture', connector_id: 'deck-fixture' })).synced.length, 1);
      assert.equal((await gateway('mod-command-deck', 'deck_query', { profileIds: ['deck-fixture'] })).total, 1);
      assert.equal((await gateway('mod-command-deck', 'deck_summary', { profileIds: ['deck-fixture'] })).by_currency.EUR.total_amount, 2);
      const draft = await gateway('mod-command-deck', 'deck_propose_batch', { title: 'Review fixture', actionType: 'update', items: [{
        profile_id: 'deck-fixture', connector_id: 'deck-fixture', external_id: 'same-id', field: 'quantity', unit_kind: 'quantity', before_value: 2, after_value: 3,
      }] });
      assert(draft.requires_local_approval); assert.equal((await gateway('mod-command-deck', 'deck_plan_status', { plan_id: draft.id })).status, 'staged');
      await assert.rejects(engine.batchPlanner.approveAndExecute({ planId: draft.id, gateHash: draft.gate_hash, confirmedProfileCount: 1, remote: true }), { code: 'BATCH_HUMAN_APPROVAL_REQUIRED' });
      assert.equal((await engine.batchPlanner.approveAndExecute({ planId: draft.id, gateHash: draft.gate_hash, confirmedProfileCount: 1 })).status, 'completed');
      assert.equal((await gateway('mod-command-deck', 'deck_rollback_draft', { plan_id: draft.id })).status, 'staged');
      await ui('profile-delete', { profile_id: 'deck-fixture' });
      assert.equal(await vault.has('connector/deck-fixture/deck-fixture'), false);
      assert.equal(engine.apiConnectors.listBindings({ profileId: 'deck-fixture' }).length, 0);
      assert.equal(engine.projectionIndex.query({ profileIds: ['deck-fixture'] }).total, 0);
      engine.apiConnectors.unregister('deck-fixture');
      console.log('PASS Command Deck six-tool gateway, native currency projection, local-only batch gate and Profile deletion cleanup');

      const patrol = await gateway('commerce-patrol', 'start_patrol', { request_id: 'phase4-daily-patrol', approved: true });
      const gate = await engine.workflowKernel.settled(patrol.id); assert.equal(gate.state, 'paused_gate'); assert.equal(gate.gate.code, 'human_approval');
      const surface = await until(() => [...engine.surfaceRegistry.rows.values()].find(row => row.created_by === 'workflow-kernel' && row.profile_id === gate.profile_id), 'workflow surface');
      await until(() => js(surface.view.webContents, 'document.body.innerText.includes("human_approval")'), 'workflow gate rendering');
      if (evidence) fs.writeFileSync(path.join(evidence, 'workflow-human-gate.png'), (await surface.view.webContents.capturePage()).toPNG());
      const approval = gateway('commerce-patrol', 'control_patrol', { job_id: patrol.id, action: 'approve_gate', gate_hash: gate.gate_hash });
      await until(() => engine.overlayHost.current, 'actual patrol human approval');
      await until(() => js(engine.overlayHost.view.webContents, 'Boolean(document.querySelector("button[data-choice=once]"))'), 'approval button');
      await js(engine.overlayHost.view.webContents, 'document.querySelector("button[data-choice=once]").click()'); await approval;
      assert.equal((await engine.workflowKernel.settled(patrol.id)).state, 'completed');
      await until(() => js(surface.view.webContents, 'document.querySelector("body > p")?.textContent==="completed"'), 'workflow completion rendering');
      if (evidence) fs.writeFileSync(path.join(evidence, 'workflow-completed.png'), (await surface.view.webContents.capturePage()).toPNG());
      await ui('surface-close', { surface_id: surface.id });
      assert.equal(engine.toolDefinitions().length, baselineTools);
      console.log('PASS daily patrol gateway, durable human gate, actual native approval click and live workflow Surface');
    }

    for (const locale of ['en', 'zh-CN']) for (const theme of ['light', 'dark']) {
      await ui('set-locale', { locale }); await ui('set-theme', { theme }); await ui('mcp-connector-open', { tab: 'modules' });
      const modal = await until(() => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('mcp-modal.html')), 'module center');
      await until(() => js(modal.webContents, `!document.getElementById('view-modules').hidden&&document.querySelectorAll('.module-card').length===${initial.modules.length + 1}&&document.getElementById('modules-title').textContent===${JSON.stringify(locale === 'en' ? 'Modules' : '\u914d\u4ef6\u4e2d\u5fc3')}`), 'translated module center');
      assert.equal(await js(modal.webContents, 'document.documentElement.scrollWidth>innerWidth'), false);
      assert.equal(await js(modal.webContents, 'document.documentElement.dataset.theme'), theme);
      await js(modal.webContents, 'new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
      await delay(150);
      assert(await js(modal.webContents, 'document.querySelector(".module-pack").getBoundingClientRect().height>40'));
      const filter = await js(win.webContents, `(()=>{const b=document.querySelector('#profile-switcher button:last-child');return {text:b.textContent,whiteSpace:getComputedStyle(b).whiteSpace,shrink:getComputedStyle(b).flexShrink}})()`); assert.equal(filter.whiteSpace, 'nowrap'); assert.equal(filter.shrink, '0'); assert.equal(filter.text, locale === 'en' ? 'All' : '\u5168\u90e8');
      if (evidence) { fs.writeFileSync(path.join(evidence, `modules-${locale}-${theme}.png`), (await modal.webContents.capturePage()).toPNG()); fs.writeFileSync(path.join(evidence, `toolbar-${locale}-${theme}.png`), (await win.webContents.capturePage()).toPNG()); }
      await js(modal.webContents, `void browserUI.command('mcp-connector-close');true`);
      await until(() => modal.isDestroyed(), 'module center closed');
    }
    await ui('module-remove-external', { module_id: 'hello-module' });
    assert(!(await engine.execute('browser_module_list', {}, 'phase3')).modules.some(m => m.id === 'hello-module'));
    assert.equal((await mcp('tools/list')).result.tools.length, baselineTools);
    assert.deepEqual(errors, [], 'No renderer console/CSP errors');
    console.log('PASS bilingual light/dark Modules UI, unwrapped All filter, hot uninstall and zero console/CSP errors');
  } finally { mock.closeAllConnections(); await new Promise(resolve => mock.close(resolve)); }
}
if (process.versions.electron) verify().then(() => require('electron').app.exit(0), error => { console.error(error.stack); require('electron').app.exit(1); });
else {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'va-modules-electron-'));
  const env = { ...process.env, VA_SKIP_ONBOARDING: '1', VA_SKIP_UPDATER: '1', VA_SKIP_MONITOR: '1' }; delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(require('electron'), [__filename, '--mode', arg('--mode') || 'oss', ...(arg('--evidence') ? ['--evidence', path.resolve(arg('--evidence'))] : []), '--disable-gpu', '--user-data-dir=' + directory, '--data-dir', directory, '--port', '0'], { env, stdio: 'inherit', windowsHide: true });
  const timer = setTimeout(() => { console.error('Module integration exceeded 90 seconds'); child.kill(); }, 90000);
  child.on('error', error => { clearTimeout(timer); console.error(error.message); process.exitCode = 1; });
  child.on('exit', code => { clearTimeout(timer); process.exitCode = code ?? 1;
    if (code === 0) { assert.equal(path.dirname(directory), os.tmpdir()); assert(path.basename(directory).startsWith('va-modules-electron-')); fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
    else console.error('Preserved isolated failure data:', directory);
  });
}
