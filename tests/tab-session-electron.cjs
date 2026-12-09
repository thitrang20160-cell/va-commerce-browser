const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const arg = name => { const at = process.argv.indexOf(name); return at < 0 ? null : process.argv[at + 1]; };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, label) {
  for (let i = 0; i < 200; i++) { const result = await fn(); if (result) return result; await wait(50); }
  throw Error('Timeout: ' + label);
}

async function childMain() {
  const { app, BrowserWindow } = require('electron');
  const directory = arg('--data-dir'), phase = arg('--phase'), mode = arg('--mode');
  const fixture = arg('--fixture'), evidence = arg('--evidence');
  assert(path.basename(directory).startsWith('va-tab-session-electron-'));
  const deadline = setTimeout(() => { console.error('Tab session test timed out'); app.exit(1); }, 30000);
  process.on('uncaughtException', error => { console.error(error.stack); app.exit(1); });
  app.on('web-contents-created', (_event, contents) => {
    contents.setBackgroundThrottling(false);
    contents.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
      if (isMainFrame) console.error('Fixture load failure:', code, description, url);
    });
  });
  app.on('browser-window-created', (_event, win) => {
    win.setFocusable(false); win.on('show', () => win.hide());
  });
  const main = await import('../src/main.js');
  const runtime = await until(() => main.desktopTestRuntime().engine && main.desktopTestRuntime(), 'engine');
  const { engine } = runtime;
  const win = await until(() => BrowserWindow.getAllWindows().find(w => /index(?:\.oss)?\.html/.test(w.webContents.getURL()) && !w.webContents.isLoading()), 'main window');
  await until(() => [...engine.tabs.values()].some(t => t.ready), 'initial/restored tabs');
  const expectedUrls = [fixture + '/first', fixture + '/second'];
  let expected = { urls: expectedUrls, active_index: 1 }, beforeTeardownChecked = false, restoredCount = 0;
  const v2 = value => ({ version: 2, tabs: value.urls.map(url => ({ url, profile_id: 'default' })), ...value });
  if (phase === 'close') {
    assert.equal(engine.get(engine.active).view.webContents.getURL(), fixture + '/legacy');
    const initial = [...engine.tabs.keys()];
    await engine.newTab(expectedUrls[0]);
    const detached = await engine.newTab(fixture + '/detached');
    await engine.newTab(expectedUrls[1]);
    for (const id of initial) engine.closeTab(id);
    const contents = detached.view.webContents;
    const destroyed = new Promise(resolve => contents.once('destroyed', resolve));
    contents.close(); await destroyed; await wait(0);
    assert.equal(detached.view.webContents, undefined, 'Exercise the native disposed-view case');
    // Recreate a stale map row at shutdown, without weakening engine cleanup.
    engine.tabs.set(detached.id, detached);
  } else {
    const count = phase === 'restore-quit' ? 2 : 3;
    await until(() => [...engine.tabs.values()].filter(t => t.ready).length === count, 'restored page count');
    const restored = [...engine.tabs.values()];
    restoredCount = restored.length;
    const expectedRestored = count === 2 ? expectedUrls : [...expectedUrls, fixture + '/third'];
    assert.deepEqual(restored.map(t => t.view.webContents.getURL()), expectedRestored);
    assert.equal(engine.get(engine.active).view.webContents.getURL(), expectedRestored[count === 2 ? 1 : 0]);
    if (phase === 'restore-quit') {
      await engine.newTab(fixture + '/third'); engine.activate(restored[0].id);
      expected = { urls: [...expectedUrls, fixture + '/third'], active_index: 0 };
      const onBeforeQuit = engine.plugins.onBeforeQuit.bind(engine.plugins);
      engine.plugins.onBeforeQuit = currentEngine => {
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, 'tabs.json'), 'utf8')), v2(expected),
          'Save current tabs before plugin teardown begins');
        beforeTeardownChecked = true;
        for (const id of [...engine.tabs.keys()]) engine.closeTab(id);
        onBeforeQuit(currentEngine);
      };
    } else expected = { urls: expectedRestored, active_index: 0 };
  }
  assert.equal(engine.agentControlAutomatic, true);
  assert.equal(engine.locale, arg('--lang'));
  assert.equal(engine.theme, arg('--theme'));
  app.on('will-quit', () => {
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, 'tabs.json'), 'utf8')), v2(expected));
    if (phase === 'restore-quit') assert(beforeTeardownChecked);
    fs.writeFileSync(path.join(evidence, mode + '-' + phase + '.json'), JSON.stringify({
      pass: true, mode, phase, profile_isolated: true, normal_shutdown: true,
      restored_count: restoredCount,
      saved_count: expected.urls.length, active_index: expected.active_index,
      saved_before_plugin_teardown: beforeTeardownChecked, locale: engine.locale, theme: engine.theme,
    }, null, 2));
    console.log('PASS ' + mode + ' ' + phase + ': actual main.js saved/restored ' + expected.urls.length + ' tabs');
    clearTimeout(deadline);
  });
  if (phase === 'close') win.close(); else app.quit();
}

async function parentMain() {
  const http = require('node:http');
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<!doctype html><title>Local session fixture</title><p>' + req.url + '</p>');
  });
  const evidence = path.resolve(arg('--evidence') || path.join(os.tmpdir(), 'va-tab-session-evidence-' + Date.now()));
  fs.mkdirSync(evidence, { recursive: true });
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const modes = arg('--mode') ? [arg('--mode')] : pkg.private ? ['internal', 'oss'] : ['oss'];
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const env = { ...process.env, VA_SKIP_UPDATER: '1', VA_SKIP_ONBOARDING: '1', VA_SKIP_MONITOR: '1' };
    delete env.ELECTRON_RUN_AS_NODE;
    for (const mode of modes) {
      const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'va-tab-session-electron-'));
      fs.writeFileSync(path.join(profile, 'tabs.json'), JSON.stringify({ urls: ['http://127.0.0.1:' + server.address().port + '/legacy'], active_index: 0 }));
      for (const phase of ['close', 'restore-quit', 'restore-final']) {
        const logPath = path.join(evidence, mode + '-' + phase + '.log');
        const log = fs.openSync(logPath, 'w');
        try {
          await new Promise((resolve, reject) => {
            const child = spawn(require('electron'), [__filename, '--user-data-dir=' + profile, '--data-dir', profile,
              '--download-dir', path.join(profile, 'downloads'), '--port', '0', '--mode', mode,
              '--lang', mode === 'oss' ? 'en' : 'zh-CN', '--theme', mode === 'oss' ? 'light' : 'dark',
              '--phase', phase, '--evidence', evidence, '--fixture', 'http://127.0.0.1:' + server.address().port],
            { env, windowsHide: true, stdio: ['ignore', log, log] });
            child.on('error', reject);
            child.on('exit', code => code === 0 ? resolve() : reject(Error(mode + ' ' + phase + ' failed (' + code + '): ' + fs.readFileSync(logPath, 'utf8'))));
          });
        } finally { fs.closeSync(log); }
        assert.equal(JSON.parse(fs.readFileSync(path.join(evidence, mode + '-' + phase + '.json'), 'utf8')).pass, true);
        console.log('PASS ' + mode + ' ' + phase);
      }
    }
    console.log('Evidence: ' + evidence);
  } finally { server.close(); }
}

if (process.versions.electron) childMain().catch(error => { console.error(error.stack); require('electron').app.exit(1); });
else parentMain().catch(error => { console.error(error.stack); process.exitCode = 1; });
