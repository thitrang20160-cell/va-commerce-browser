const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const arg = name => { const n = process.argv.indexOf(name); return n < 0 ? null : process.argv[n + 1]; };
async function until(check, label) { for (let i = 0; i < 240; i++) { const value = await check(); if (value) return value; await delay(50); } throw Error('Timed out: ' + label); }
async function verify() {
  const { app, BrowserWindow, session } = require('electron');
  const dataDir = arg('--data-dir'), evidence = path.resolve(arg('--evidence') || path.join(__dirname, '../evidence/step-16-connectors')); fs.mkdirSync(evidence, { recursive: true });
  const errors = [];
  app.on('web-contents-created', (_event, contents) => contents.on('console-message', event => { if (event.level === 'error' && /\/command-deck\.html$/.test(contents.getURL())) errors.push(event.message); }));
  const main = await import('../src/main.js'); await until(() => fs.existsSync(path.join(dataDir, 'runtime.json')), 'isolated runtime');
  const { engine, profiles, commandDeckDesktop: desktop } = main.desktopTestRuntime(), win = engine.window;
  await until(() => [...engine.tabs.values()].some(t => t.ready), 'initial tab');
  const js = (w, code) => w.webContents.executeJavaScript(code), ui = (w, name, args = {}) => js(w, `browserUI.command(${JSON.stringify(name)},${JSON.stringify(args)})`);
  const defaultBefore = profiles.require('default'); assert.equal(profiles.list().length, 1); assert.equal(engine.projectionIndex.query().total, 0);
  await ui(win, 'set-locale', { locale: 'zh-CN' }); await ui(win, 'set-theme', { theme: 'light' });
  await until(() => js(win, 'Boolean(document.getElementById("deck-open"))'), 'rail entry');
  await js(win, 'document.getElementById("deck-open").click()');
  const deck = await until(() => BrowserWindow.getAllWindows().find(w => /\/command-deck\.html$/.test(w.webContents.getURL())), 'Deck window');
  await until(() => js(deck, 'document.body.dataset.busy==="false"'), 'bootstrap');
  assert.equal(deck.webContents.getLastWebPreferences().sandbox, true); assert.equal(deck.webContents.getLastWebPreferences().contextIsolation, true); assert.equal(deck.webContents.getLastWebPreferences().nodeIntegration, false);
  assert.equal(await js(deck, 'typeof require'), 'undefined'); assert.equal(desktop.isSender({ sender: deck.webContents, senderFrame: {} }), false);
  await assert.rejects(desktop.command('deck-connector-check-auth', { profile_id: 'default', connector_id: 'commerce-amazon-sp' }, { sender: deck.webContents, senderFrame: {} }), /Invalid UI sender/);
  await assert.rejects(desktop.command('deck-connector-check-auth', {}, { sender: win.webContents, senderFrame: win.webContents.mainFrame }), /Invalid UI sender/);
  const cmd = (name, args = {}) => ui(deck, name, args);
  const click = async selector => { await js(deck, `document.querySelector(${JSON.stringify(selector)}).click()`); await delay(70); await until(() => js(deck, 'document.body.dataset.busy!=="true"'), 'click ' + selector); };
  const input = (id, value) => js(deck, `document.getElementById(${JSON.stringify(id)}).value=${JSON.stringify(String(value))}`);
  const screenshot = async file => { deck.show(); deck.focus(); await delay(180); fs.writeFileSync(path.join(evidence, file), (await deck.webContents.capturePage()).toPNG()); };
  const noOverflow = async () => {
    assert.equal(await js(deck, 'document.documentElement.scrollWidth>innerWidth'), false);
    assert.equal(await js(deck, '[...document.querySelectorAll(".topbar,.kpis,.workspace,main,.detail,.record-row,.diff-group,.batch-bar")].filter(n=>n.getClientRects().length).some(n=>n.getBoundingClientRect().right>innerWidth+1)'), false);
  };
  await click('#seed-demo'); await until(() => js(deck, 'document.querySelectorAll(".record-row").length===13'), '13 demo rows');
  assert.deepEqual(profiles.require('default'), defaultBefore);
  assert.deepEqual(await js(deck, '[...document.querySelectorAll(".kpi[data-currency]")].map(n=>n.dataset.currency).sort()'), ['EUR', 'JPY', 'USD']);
  assert.equal(await js(deck, '[...document.querySelectorAll(".record-row")].every(n=>getComputedStyle(n).borderLeftWidth==="4px")'), true);
  assert.deepEqual(engine.projectionIndex.summarize().by_priority, { P0: 4, P1: 3, P2: 6, done: 0 });
  for (const [priority, count] of [['P0', 4], ['P1', 3], ['P2', 6]]) { await click(`[data-mode="${priority}"]`); assert.equal(await js(deck, 'document.querySelectorAll(".record-row").length'), count); }
  await click('[data-mode="all"]'); await click('[data-profile="demo_us"]');
  await until(() => js(deck, 'document.querySelectorAll(".record-row").length===5'), 'one Profile filter');
  await click('[data-profile="demo_de"]'); await until(() => js(deck, 'document.querySelectorAll(".record-row").length===9'), 'multi Profile filter');
  await click('[data-profile="all"]'); await until(() => js(deck, 'document.querySelectorAll(".record-row").length===13'), 'all Profile reset');
  await noOverflow();
  assert.equal(await js(deck, 'document.querySelectorAll("script:not([src]),[onclick],[onchange],[onerror],style").length'), 0);
  assert.equal(await js(deck, 'document.querySelectorAll("[data-text]").length>20&&[...document.querySelectorAll("[data-text]")].every(n=>n.textContent&&n.textContent!==n.dataset.text)'), true);
  deck.setContentSize(1024, 720); await delay(180); await noOverflow(); deck.setContentSize(1360, 880); await delay(180);
  await screenshot('command-deck-inbox-zh-CN-light.png');
  console.log('PASS 1: opt-in demo, three native-currency KPI buckets, identity stripes, urgency triage, multi-select filters, strict CSP and responsive Chinese/light inbox');

  let seq = 0;
  const gateway = (tool, args = {}, remote = false) => engine.execute('browser_module_call', { request_id: 'deck-ui-' + (++seq), module_id: 'mod-command-deck', tool, args }, 'deck-test', { remote });
  const priceItem = (profile_id, external_id, before_value, after_value, currency, more = {}) => ({ profile_id, external_id, connector_id: 'commerce-demo', field: 'price', unit_kind: 'price', before_value, after_value, currency, expected_version: 1, ...more });
  const price = await gateway('deck_propose_batch', { title: '三店调价复核', actionType: 'update_price', reason: '仿真演示 · 逐身份审查', items: [
    priceItem('demo_us', 'US-SKU-001', 24.9, 25.9, 'USD'), priceItem('demo_de', 'DE-SKU-429', 32, 33, 'EUR'), priceItem('demo_jp', 'JP-SKU-001', 3800, 3990, 'JPY'),
    priceItem('demo_us', 'US-SKU-002', 40, 26, 'USD'), priceItem('demo_jp', 'JP-HEALTH', 0, 0, 'JPY', { transport: 'browser_only', deep_link_url: 'https://sellercentral.amazon.co.jp/vamoon-demo/appeal' }),
  ] });
  await until(() => js(deck, `document.querySelector('#plan-detail')?.dataset.planId===${JSON.stringify(price.id)}&&document.querySelectorAll('.diff-group').length===3`), 'gateway auto-open grouped diff');
  assert.equal(await js(deck, 'document.querySelector(".diff-row[data-external-id=US-SKU-002]").classList.contains("flagged")'), true);
  assert.equal(await js(deck, 'document.querySelector(".diff-row[data-external-id=US-SKU-002] input").checked'), false);
  assert.equal(await js(deck, 'document.querySelector(".diff-row[data-external-id=JP-HEALTH] input").disabled'), true);
  assert.deepEqual(await js(deck, '[...document.querySelectorAll(".delta")].map(n=>n.dataset.currency).sort()'), ['EUR', 'JPY', 'USD']);
  await noOverflow();
  await js(deck, 'document.querySelector(".diff-row[data-external-id=US-SKU-002]").scrollIntoView({block:"center"})');
  await screenshot('command-deck-diff-zh-CN-light.png');
  const gate = engine.batchPlanner.getPlan(price.id).gate_hash;
  await click('.diff-row[data-external-id="US-SKU-002"] input'); assert.equal(await js(deck, 'document.getElementById("override-dialog").open'), true);
  await input('override-reason', 'Reviewed markdown for demo only'); await js(deck, 'document.getElementById("override-form").requestSubmit()');
  await until(() => engine.batchPlanner.getPlan(price.id).items.find(i => i.external_id === 'US-SKU-002').selected, 'explicit flag override');
  assert.notEqual(engine.batchPlanner.getPlan(price.id).gate_hash, gate);
  await until(() => js(deck, '!document.getElementById("override-dialog").open&&document.body.dataset.busy==="false"'), 'override render');
  await click('.diff-row[data-external-id="US-SKU-002"] input');
  console.log('PASS 2: gateway auto-focuses grouped native-currency diff, 35% decrease defaults off, browser-only locked, reason-required override rotates gate hash');

  for (const name of ['deck-plan-approve', 'deck-plan-toggle', 'deck-plan-cancel', 'deck-plan-retry']) await assert.rejects(ui(win, name, { plan_id: price.id }), /Invalid UI sender/);
  const wrong = await cmd('deck-plan-approve', { plan_id: price.id, gate_hash: engine.batchPlanner.getPlan(price.id).gate_hash, confirmed_profile_count: 99, actor: 'remote-agent', remote: true });
  assert.equal(wrong.code, 'BATCH_PROFILE_COUNT_MISMATCH');
  await assert.rejects(gateway('deck_approve_batch', {}, true), e => ['MODULE_TOOL_NOT_FOUND', 'BATCH_HUMAN_APPROVAL_REQUIRED'].includes(e.code));
  await assert.rejects(engine.batchPlanner.approveAndExecute({ planId: price.id, gateHash: gate, confirmedProfileCount: 3, remote: true }), { code: 'BATCH_HUMAN_APPROVAL_REQUIRED' });
  assert.equal((await cmd('deck-deep-link', { profile_id: 'demo_de', url: 'https://example.com/?api_key=invalid' })).code, 'DECK_LINK_INVALID');
  assert.equal((await cmd('deck-deep-link', { profile_id: 'missing', url: 'https://example.com/' })).code, 'PROFILE_NOT_FOUND');
  await cmd('deck-plan-cancel', { plan_id: price.id });
  console.log('PASS 3: wrong-window mutations, wrong identity count, remote approval, unsafe deep links and nonexistent identities denied');

  // Use the actual batch action form to stage the partial-failure scenario.
  await click('[data-mode="all"]');
  for (const id of ['US-SKU-001', 'DE-SKU-429']) await click(`.record-row[data-external-id="${id}"] input`);
  assert.equal(await js(deck, 'document.getElementById("batch-bar").hidden'), false);
  assert.equal(await js(deck, 'document.querySelector("[data-action=ship_order]").disabled'), true);
  await click('[data-action="update_inventory"]'); await input('adjust-value', 50); await input('action-reason', 'Reviewed demo replenishment');
  await js(deck, 'document.getElementById("action-form").requestSubmit()');
  const stock = await until(() => engine.batchPlanner.listPlans().find(p => p.status === 'staged' && p.action_type === 'update_inventory'), 'stock UI draft');
  await until(() => js(deck, `document.querySelector('#plan-detail').dataset.planId===${JSON.stringify(stock.id)}&&document.body.dataset.busy==='false'`), 'stock diff render');
  await input('confirmed-profile-count', 2); await click('#approve-plan');
  await until(() => engine.batchPlanner.getPlan(stock.id).status === 'partial_failed', 'partial failure');
  assert.equal(engine.batchPlanner.getPlan(stock.id).receipts.find(r => r.profile_id === 'demo_de').error_code, 'CONNECTOR_RATE_LIMITED');
  assert.equal(engine.projectionIndex.query({ profileIds: ['demo_us'], search: 'US-SKU-001' }).items[0].quantity, 50);
  await until(() => js(deck, 'Boolean(document.getElementById("retry-plan"))&&document.body.dataset.busy==="false"'), 'retry button'); await click('#retry-plan');
  const retry = engine.batchPlanner.listPlans()[0]; assert.equal(retry.kind, 'retry'); assert.equal(retry.items.length, 1); assert.equal(retry.status, 'staged');
  await until(() => js(deck, `document.querySelector('#plan-detail').dataset.planId===${JSON.stringify(retry.id)}`), 'retry diff');
  await input('confirmed-profile-count', 1); await click('#approve-plan'); await until(() => engine.batchPlanner.getPlan(retry.id).status === 'completed', 'retry success');
  assert.equal(engine.projectionIndex.query({ profileIds: ['demo_de'], search: 'DE-SKU-429' }).items[0].quantity, 50);
  await until(() => js(deck, 'Boolean(document.getElementById("rollback-plan"))&&document.body.dataset.busy==="false"'), 'rollback button'); await click('#rollback-plan');
  const rollback = engine.batchPlanner.listPlans()[0]; assert.equal(rollback.kind, 'rollback'); assert.equal(rollback.status, 'staged'); assert.equal(rollback.items[0].before_value, 50); assert.equal(rollback.items[0].after_value, 12);
  console.log('PASS 4: real stock form, cross-identity partial failure, success projection readback, failed-only retry succeeds, rollback swaps values and awaits a second approval');

  // Exercise the other three forms, including the terminal status readback.
  async function formAction(id, action, values, execute = false) {
    await click('[data-mode="all"]'); await click(`.record-row[data-external-id="${id}"] input`); await click(`[data-action="${action}"]`);
    for (const [key, value] of Object.entries(values)) await input(key, value); await input('action-reason', 'Isolated demo action');
    await js(deck, 'document.getElementById("action-form").requestSubmit()');
    const plan = await until(() => engine.batchPlanner.listPlans().find(p => p.action_type === action && p.status === 'staged'), 'form ' + action);
    await until(() => js(deck, `document.querySelector('#plan-detail').dataset.planId===${JSON.stringify(plan.id)}&&document.body.dataset.busy==='false'`), 'diff ' + action);
    if (execute) { await input('confirmed-profile-count', 1); await click('#approve-plan'); await until(() => engine.batchPlanner.getPlan(plan.id).status === 'completed', 'execution ' + action); }
    return plan;
  }
  const priceForm = await formAction('JP-SKU-001', 'update_price', { 'adjust-mode': 'relative', 'adjust-value': 5 }); assert.equal(priceForm.items[0].after_value, 3990); await cmd('deck-plan-cancel', { plan_id: priceForm.id });
  await formAction('US-ORDER-1001', 'ship_order', { 'action-carrier': 'Demo carrier', 'action-tracking': 'DEMO-TRACK-ONLY' }, true);
  assert.equal(engine.projectionIndex.query({ search: 'US-ORDER-1001' }).items[0].status, 'done');
  await formAction('US-MSG-01', 'reply_message', { 'action-reply': 'Demo reply reviewed locally.' }, true); assert.equal(engine.projectionIndex.query({ search: 'US-MSG-01' }).items[0].priority, 'done');
  console.log('PASS 5: price percentage, carrier/tracking and buyer reply forms stage correct diffs; successful terminal actions update status and triage');

  await click('[data-mode="all"]');
  await engine.envRuntime.ensureSession(profiles.require('demo_de'));
  const targetSession = session.fromPartition(profiles.require('demo_de').partition);
  let requestedUrl;
  targetSession.webRequest.onBeforeRequest({ urls: ['https://sellercentral.amazon.de/*'] }, (details, callback) => { requestedUrl = details.url; callback({ cancel: true }); });
  const existingIds = new Set(engine.tabs.keys()); await click('.record-row[data-external-id="DE-ORDER-1001"] .open-link');
  const tab = await until(() => [...engine.tabs.values()].find(t => !existingIds.has(t.id)), 'deep-linked tab');
  assert.equal(tab.profileId, 'demo_de'); assert.equal(tab.partition, 'persist:profile_demo_de'); assert.equal(tab.view.webContents.session, targetSession);
  await until(() => requestedUrl, 'isolated navigation request');
  assert.equal(requestedUrl, 'https://sellercentral.amazon.de/vamoon-demo/DE-ORDER-1001');
  targetSession.webRequest.onBeforeRequest(null);
  console.log('PASS 6: actual deep-link button creates demo_de tab in its canonical persist:profile_demo_de physical Session; external navigation cancelled only in isolated test');

  engine.apiConnectors.register({ id: 'deck-key-fixture', name: 'Encrypted key fixture', auth_type: 'api_key', actions: {}, sync: async () => ({ records: [] }), checkAuth: async () => ({ ok: true }) });
  desktop.notify(); await delay(150); await click('#connectors');
  await input('credential-profile', 'demo_de'); await input('credential-connector', 'deck-key-fixture'); await js(deck, 'document.getElementById("credential-connector").dispatchEvent(new Event("change"))');
  const secret = randomBytes(24).toString('hex'); await input('credential-value', JSON.stringify({ api_key: secret }));
  await js(deck, 'document.getElementById("credential-form").requestSubmit()');
  await until(() => engine.apiConnectors.listBindings().some(b => b.connector_id === 'deck-key-fixture' && b.has_credentials), 'encrypted key save');
  assert.equal(await js(deck, 'document.getElementById("credential-value").type'), 'password');
  await until(() => js(deck, 'document.getElementById("credential-value").value===""&&document.body.dataset.busy==="false"'), 'cleared credential input');
  assert(!fs.readFileSync(path.join(dataDir, 'secrets.vault')).includes(Buffer.from(secret))); assert(!JSON.stringify(await cmd('deck-bootstrap')).includes(secret));
  await click('#credential-clear'); assert.equal(await engine.apiConnectors.hasCredentials('demo_de', 'deck-key-fixture'), false);
  const known = await js(deck, '[...document.getElementById("credential-connector").options].map(o=>o.value)');
  assert(known.includes('commerce-amazon-sp') && known.includes('commerce-walmart'));
  await input('credential-connector', 'commerce-amazon-sp'); await js(deck, 'document.getElementById("credential-connector").dispatchEvent(new Event("change"))');
  assert.equal(await js(deck, 'document.querySelectorAll("#credential-fields dt").length'), 7);
  assert.equal(await js(deck, 'document.getElementById("credential-template").hidden'), false);
  await click('#credential-template');
  assert.equal(await js(deck, 'JSON.parse(document.getElementById("credential-value").value).sandbox'), false);
  const localCredentials = { region: 'EU', marketplace_id: 'A1PA6795UKMFR9', seller_id: 'FIXTURESELLER', client_id: 'ui-fixture-client', client_secret: randomBytes(24).toString('hex'), refresh_token: randomBytes(24).toString('hex') };
  let oauthCalls = 0, oauthStatus = 200; const issued = randomBytes(24).toString('hex');
  engine.apiConnectors.fetchImpl = async (url, options) => {
    oauthCalls++; assert.equal(url, 'https://api.amazon.com/auth/o2/token'); assert.equal(options.method, 'POST');
    return new Response(JSON.stringify(oauthStatus === 200 ? { access_token: issued, expires_in: 3600 } : { error: 'fixture-denied' }), { status: oauthStatus });
  };
  await input('credential-value', JSON.stringify(localCredentials)); await js(deck, 'document.getElementById("credential-form").requestSubmit()');
  await until(() => js(deck, 'document.body.dataset.busy==="false"&&document.getElementById("credential-value").value===""'), 'official credential save');
  await click('#credential-check-auth'); assert.equal(oauthCalls, 1);
  assert.equal(await js(deck, 'document.getElementById("credential-auth-result").textContent'), 'ok');
  assert.equal(engine.apiConnectors.binding('demo_de', 'commerce-amazon-sp').auth_status, 'ok');
  oauthStatus = 401; await click('#credential-check-auth');
  assert.equal(await js(deck, 'document.getElementById("credential-status").dataset.authStatus'), 'expired');
  assert.equal(await js(deck, 'document.getElementById("credential-auth-result").textContent'), 'CONNECTOR_AUTH_EXPIRED');
  assert.match(await js(deck, 'document.getElementById("credential-status").textContent'), /授权已过期/);
  for (const value of [issued, localCredentials.client_secret, localCredentials.refresh_token]) {
    assert(!JSON.stringify(await cmd('deck-bootstrap')).includes(value)); assert(!(await js(deck, 'document.body.innerText')).includes(value));
    assert(!fs.readFileSync(path.join(dataDir, 'secrets.vault')).includes(Buffer.from(value))); assert(!fs.readFileSync(path.join(dataDir, 'connector-state.json')).includes(Buffer.from(value)));
  }
  await screenshot('command-deck-auth-expired-zh-CN-light.png');
  await click('#credential-clear'); engine.apiConnectors.fetchImpl = undefined;
  await click('#credential-dialog .dialog-close');
  console.log('PASS 7: registered official connectors, dynamic masked metadata/template, real Vault encryption, mocked auth success/expired UI, sender/subframe denial and zero token reflection');

  // Untrusted titles render as text; unknown generic record types remain inspectable.
  engine.projectionIndex.upsertRecords('demo_de', [{ type: 'core.note.v1', connector_id: 'commerce-demo', external_id: 'xss-fixture', title: '<img src=x onerror=alert(1)>', data: {} }]); desktop.notify();
  await until(() => js(deck, 'Boolean(document.querySelector(".record-row[data-external-id=xss-fixture]"))'), 'generic untrusted row');
  assert.equal(await js(deck, 'document.querySelectorAll(".record-row img").length'), 0);
  assert(await js(deck, 'Boolean(document.querySelector("#types [data-type=\\"core.note.v1\\"]"))'));
  engine.projectionIndex.clearConnector('demo_de', 'commerce-demo');
  const restored = await engine.apiConnectors.syncProfileConnector({ profileId: 'demo_de', connectorId: 'commerce-demo' }); engine.projectionIndex.upsertRecords('demo_de', restored.records, { connectorId: 'commerce-demo' }); desktop.notify();
  await ui(win, 'set-locale', { locale: 'en' }); await ui(win, 'set-theme', { theme: 'dark' });
  await until(() => js(deck, 'document.documentElement.lang==="en"&&document.documentElement.dataset.theme==="dark"&&document.querySelector("h1").textContent==="Command Deck"'), 'English dark theme');
  assert.equal(await js(deck, '[...document.querySelectorAll("[data-text]")].every(n=>n.textContent&&n.textContent!==n.dataset.text)'), true);
  assert.equal(await js(deck, '/[\u4e00-\u9fff]/.test(document.querySelector(".workspace").innerText+document.querySelector(".topbar").innerText)'), false);
  assert.equal(await js(deck, '/[\u4e00-\u9fff]/.test(document.getElementById("status").innerText)'), false);
  await js(deck, 'document.querySelector("main").scrollTop=0;document.querySelector("#detail").scrollTop=0;true');
  deck.setContentSize(1024, 720); await delay(180); await noOverflow(); deck.setContentSize(1360, 880); await delay(180); await screenshot('command-deck-inbox-en-US-dark.png');
  assert.equal(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../antigravity-plugin/scripts/oss-tools.json'))).length, 49);
  assert.equal(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'))).version, '1.2.1');
  assert.deepEqual(errors, [], 'No renderer console or CSP errors');
  fs.writeFileSync(path.join(evidence, 'electron-verification.json'), JSON.stringify({ passed: 8, failed: 0, screenshots: 4, auth_http_mocked: true, live_seller_tested: false, tools: 49, version: '1.2.1', partition: tab.partition, console_errors: errors }, null, 2));
  console.log('PASS 8: XSS-safe generic types, complete English/dark UI, 1024/1360 layouts, four screenshots, zero console/CSP errors, 49 tools and version 1.2.1');
}
if (process.versions.electron) verify().then(() => require('electron').app.exit(0), error => { console.error(error.stack); require('electron').app.exit(1); });
else {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'va-deck-electron-')), env = { ...process.env, VA_SKIP_ONBOARDING: '1', VA_SKIP_UPDATER: '1', VA_SKIP_MONITOR: '1' }; delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(require('electron'), [__filename, ...(arg('--evidence') ? ['--evidence', path.resolve(arg('--evidence'))] : []), '--mode', 'oss', '--disable-gpu', '--user-data-dir=' + dataDir, '--data-dir', dataDir, '--port', '0'], { env, stdio: 'inherit', windowsHide: true });
  const timer = setTimeout(() => { console.error('Command Deck integration exceeded 120 seconds'); child.kill(); }, 120000);
  child.on('error', error => { clearTimeout(timer); console.error(error.message); process.exitCode = 1; });
  child.on('exit', code => { clearTimeout(timer); process.exitCode = code ?? 1;
    if (code === 0) { assert.equal(path.dirname(dataDir), os.tmpdir()); assert(path.basename(dataDir).startsWith('va-deck-electron-')); fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
    else console.error('Preserved isolated failure data:', dataDir);
  });
}
