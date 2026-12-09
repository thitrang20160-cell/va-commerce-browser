import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once, EventEmitter } from 'node:events';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { z } from 'zod';
import { WebSocketServer } from 'ws';
import { PluginHost } from '../src/plugin-host.js';
import { createPluginHost } from '../src/plugins/index.js';
import { startService } from '../src/service.js';
import { createDesktopCloudRelay } from '../src/public-cloud-relay.js';

// Import the production engine while replacing only native Electron bindings.
// No Electron process/window, real profile or existing browser port is touched.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'electron' ? { url: 'vamoon-test:electron', shortCircuit: true } : next(specifier, context);
  },
  load(url, context, next) {
    if (url !== 'vamoon-test:electron') return next(url, context);
    return { format: 'module', shortCircuit: true,
      source: 'export const Menu={}, WebContentsView=class {}, clipboard={}, dialog={}, nativeImage={}, desktopCapturer={};' };
  },
});
let BrowserEngine;
try { ({ BrowserEngine } = await import('../src/engine.js')); } finally { hooks.deregister(); }

async function fixture(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vamoon-dynamic-unit-'));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(dataDir)), path.resolve(os.tmpdir()));
    assert(path.basename(dataDir).startsWith('vamoon-dynamic-unit-'));
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const plugins = await createPluginHost({ mode: 'oss' });
  const window = { getContentSize: () => [1440, 900], webContents: new EventEmitter() };
  return { dataDir, engine: new BrowserEngine(window, dataDir, undefined, { mode: 'oss', plugins }) };
}
const addTool = engine => engine.plugins.register({ id: 'unit-module', tools: [
  ['mod_unit_echo', 'Echo a value', { value: z.string().min(1) }, false,
    async (_engine, args, client) => ({ value: args.value, client }), { unscoped: true }],
] });

async function httpService(t, engine) {
  const service = await startService(engine, 'unit-dynamic-token', 0);
  t.after(async () => {
    service.server.closeAllConnections();
    await new Promise(resolve => service.server.close(resolve));
  });
  let id = 0;
  const post = async (route, body) => {
    const response = await fetch(`http://127.0.0.1:${service.port}${route}`, {
      method: 'POST', headers: { Authorization: 'Bearer unit-dynamic-token',
        'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  return { post, mcp: (method, params = {}) => post('/mcp', { jsonrpc: '2.0', id: ++id, method, params }) };
}

test('Registry caches immutable snapshots, increments versions and isolates/unsubscribes listeners', async t => {
  const { engine } = await fixture(t);
  const first = engine.getToolRegistry();
  assert.strictEqual(first, engine.getToolRegistry());
  assert.equal(first.version, 0);
  const hasCommerce = fs.existsSync(new URL('../src/plugins/oss-discovery.js', import.meta.url));
  const catalog = JSON.parse(fs.readFileSync(new URL('../antigravity-plugin/scripts/oss-tools.json', import.meta.url), 'utf8'));
  const expectedNames = catalog.map(row => row.name).filter(name => hasCommerce || name !== 'browser_product_discover').sort();
  assert.deepEqual(first.definitions.map(([name]) => name).sort(), expectedNames);
  assert.equal(first.definitions.length, hasCommerce ? 49 : 48);
  assert(Object.isFrozen(first));
  assert.throws(() => first.definitions.push([]), TypeError);
  assert.throws(() => { first.definitions[0][0] = 'changed'; }, TypeError);
  assert.throws(() => first.schemas.clear(), TypeError);
  assert.throws(() => first.schemas.set('changed', z.object({})), TypeError);
  assert.throws(() => engine.onToolsChanged(null), TypeError);
  const events = [];
  const stopThrowing = engine.onToolsChanged(() => { throw Error('Listener failure'); });
  const unsubscribe = engine.onToolsChanged((snapshot, reason) => events.push([snapshot.version, reason]));
  addTool(engine);
  assert.strictEqual(engine.getToolRegistry(), first);
  const second = engine.invalidateToolRegistry('module_added');
  assert.equal(second.version, 1);
  assert.notStrictEqual(second, first);
  assert.strictEqual(second, engine.getToolRegistry());
  assert.equal(first.schemas.has('mod_unit_echo'), false);
  assert.equal(second.schemas.has('mod_unit_echo'), true);
  assert.deepEqual(events, [[1, 'module_added']]);
  unsubscribe(); stopThrowing();
  engine.invalidateToolRegistry();
  assert.equal(engine.getToolRegistry().version, 2);
  assert.equal(events.length, 1);
});

test('Live HTTP MCP and RPC see runtime additions/removals without restarting', async t => {
  const { engine } = await fixture(t);
  const { post, mcp } = await httpService(t, engine);
  assert(!(await mcp('tools/list')).body.result.tools.some(row => row.name === 'mod_unit_echo'));
  addTool(engine); engine.invalidateToolRegistry('module_added');
  const list = await mcp('tools/list');
  assert.equal(list.status, 200);
  assert(list.body.result.tools.some(row => row.name === 'mod_unit_echo'));
  const call = await mcp('tools/call', { name: 'mod_unit_echo', arguments: { value: 'mcp' } });
  assert.equal(call.body.result.structuredContent.value, 'mcp');
  assert.equal((await post('/rpc', { tool: 'mod_unit_echo', args: { value: 'rpc' } })).body.result.value, 'rpc');
  assert.equal((await post('/rpc', { tool: 'mod_unit_echo', args: { value: 42 } })).status, 400);
  assert.equal((await post('/rpc', { tool: 'mod_unit_echo', args: { value: 'x', extra: true } })).status, 400);
  assert((await mcp('tools/call', { name: 'mod_unit_echo', arguments: { value: 42 } })).body.result.isError);
  assert.equal(engine.plugins.unregister('unit-module'), true);
  assert.equal(engine.plugins.unregister('unit-module'), false);
  engine.invalidateToolRegistry('module_removed');
  assert(!(await mcp('tools/list')).body.result.tools.some(row => row.name === 'mod_unit_echo'));
  assert.equal((await post('/rpc', { tool: 'mod_unit_echo', args: { value: 'gone' } })).body.error, 'UNKNOWN_TOOL');
  assert.match((await mcp('tools/call', { name: 'mod_unit_echo', arguments: {} })).body.error.message, /UNKNOWN_TOOL/);
});

test('Legacy engines without a registry retain dynamic HTTP compatibility', async t => {
  const host = new PluginHost();
  const engine = { mode: 'oss', plugins: host, toolDefinitions: () => host.toolDefinitions(),
    execute: async (name, args, client) => (await host.dispatchTool(engine, name, args, client)).result };
  const { post, mcp } = await httpService(t, engine);
  addTool(engine);
  assert.equal((await mcp('tools/list')).body.result.tools[0].name, 'mod_unit_echo');
  assert.equal((await post('/rpc', { tool: 'mod_unit_echo', args: { value: 'legacy' } })).body.result.value, 'legacy');
  host.unregister('unit-module');
  assert.equal((await post('/rpc', { tool: 'mod_unit_echo', args: {} })).body.error, 'UNKNOWN_TOOL');
});

test('Plugin unload removes only its tools, unscoped grants, IPC and providers', () => {
  const host = new PluginHost();
  host.register({ id: 'keep', tools: [['keep', '', {}, false, () => ({})]], ipcHandlers: { keep: () => ({}) } });
  host.register({ id: 'remove', tools: [['remove', '', {}, false, () => ({}), { unscoped: true }]],
    ipcHandlers: { remove: () => ({}) }, discoveryProviders: [{ id: 'unit_provider', hosts: ['example.com'],
      worldName: 'unit', extractExpression: '[]', buildSearchUrl() {}, matchUrl() {}, normalizeRows() {} }] });
  host.unregister('remove');
  assert.deepEqual(host.ids(), ['keep']);
  assert(host.hasTool('keep')); assert(host.hasIpc('keep'));
  assert(!host.hasTool('remove')); assert(!host.hasIpc('remove')); assert(!host.isUnscoped('remove'));
  assert.equal(host.getDiscoveryProvider('unit_provider'), null);
});

function mailbox(socket) {
  const queue = [], waiters = new Set();
  socket.on('message', raw => {
    const value = JSON.parse(raw.toString());
    for (const waiter of waiters) {
      if (waiter.predicate(value)) { waiter.resolve(value); return; }
    }
    queue.push(value);
  });
  return predicate => {
    const index = queue.findIndex(predicate);
    if (index >= 0) return Promise.resolve(queue.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve: value => { clearTimeout(timer); waiters.delete(waiter); resolve(value); } };
      const timer = setTimeout(() => { waiters.delete(waiter); reject(Error('Timed out waiting for relay message')); }, 4000);
      waiters.add(waiter);
    });
  };
}

async function wsService(t) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  t.after(async () => {
    for (const client of server.clients) client.terminate();
    await new Promise(resolve => server.close(resolve));
  });
  const connection = new Promise(resolve => server.once('connection', (socket, request) =>
    resolve({ socket, request, next: mailbox(socket) })));
  return { url: `ws://127.0.0.1:${server.address().port}`, connection };
}

test('Desktop cloud relay resends authenticated hello catalogs, validates latest tools and releases subscriptions', async t => {
  const { engine, dataDir } = await fixture(t);
  const { url, connection } = await wsService(t);
  fs.writeFileSync(path.join(dataDir, 'vamoon-cloud-relay.json'), JSON.stringify({
    device_id: 'unit-device', device_secret: 'unit-secret', ws_url: url,
  }));
  const relay = createDesktopCloudRelay({ dataDir, engine, allowLoopback: true });
  t.after(() => relay.close());
  const { socket, request, next } = await connection;
  const hasCommerce = fs.existsSync(new URL('../src/plugins/oss-discovery.js', import.meta.url));
  assert.equal(request.headers.authorization, 'Bearer unit-device.unit-secret');
  assert.equal((await next(row => row.type === 'hello')).tools.length, hasCommerce ? 49 : 48);
  assert.equal(engine._toolListeners.size, 1);
  addTool(engine); engine.invalidateToolRegistry('module_added');
  const updated = await next(row => row.type === 'hello');
  assert(updated.tools.some(row => row.name === 'mod_unit_echo'));
  const call = async (id, args) => {
    socket.send(JSON.stringify({ type: 'request', kind: 'rpc', id,
      payload: { tool: 'mod_unit_echo', args }, client: 'relay-unit' }));
    return next(row => row.type === 'result' && row.id === id);
  };
  assert.equal((await call('ok', { value: 'remote' })).result.value, 'remote');
  assert((await call('invalid', { value: 1 })).error);
  engine.plugins.unregister('unit-module'); engine.invalidateToolRegistry('module_removed');
  assert(!(await next(row => row.type === 'hello')).tools.some(row => row.name === 'mod_unit_echo'));
  assert.equal((await call('removed', {})).error.code, 'UNKNOWN_TOOL');
  relay.close();
  assert.equal(engine._toolListeners.size, 0);
  assert.equal(relay.status().connected, false);
  engine.invalidateToolRegistry('closed');
});

test('Desktop cloud relay releases its listener when the socket closes', async t => {
  const { engine, dataDir } = await fixture(t);
  const { url, connection } = await wsService(t);
  fs.writeFileSync(path.join(dataDir, 'vamoon-cloud-relay.json'), JSON.stringify({ device_id: 'unit', device_secret: 'secret', ws_url: url }));
  let disconnected;
  const closed = new Promise(resolve => { disconnected = resolve; });
  const relay = createDesktopCloudRelay({ dataDir, engine, allowLoopback: true,
    onState: state => { if (!state.connected) disconnected(); } });
  t.after(() => relay.close());
  const { socket, next } = await connection;
  await next(row => row.type === 'hello');
  socket.close(); await closed;
  assert.equal(engine._toolListeners.size, 0);
  relay.close();
});

const internalUrl = new URL('../src/internal-bootstrap.js', import.meta.url);
test('Internal relay reads live registry with both modern and legacy engines', { skip: !fs.existsSync(internalUrl) }, async t => {
  const { maybeStartCloudRelay } = await import(internalUrl.href);
  for (const legacy of [false, true]) {
    const { engine, dataDir } = await fixture(t);
    if (legacy) engine.getToolRegistry = undefined;
    const { url, connection } = await wsService(t);
    fs.writeFileSync(path.join(dataDir, 'cloud-connection.json'), JSON.stringify({ url, device_key: 'unit-key' }));
    const relay = maybeStartCloudRelay({ engine, dataDir, testLocalRelay: true });
    t.after(() => relay.close());
    const { socket, next } = await connection;
    addTool(engine);
    if (!legacy) engine.invalidateToolRegistry('module_added');
    socket.send(JSON.stringify({ type: 'request', id: 'added', kind: 'rpc', payload: { tool: 'mod_unit_echo', args: { value: 'internal' } }, client: 'unit' }));
    assert.equal((await next(row => row.id === 'added')).result.value, 'internal');
    engine.plugins.unregister('unit-module');
    if (!legacy) engine.invalidateToolRegistry('module_removed');
    socket.send(JSON.stringify({ type: 'request', id: 'removed', kind: 'rpc', payload: { tool: 'mod_unit_echo', args: {} }, client: 'unit' }));
    assert.equal((await next(row => row.id === 'removed')).error.code, 'UNKNOWN_TOOL');
    relay.close();
  }
});


test('Implicit active video tools enforce the actual target origin policy before dispatch', async t => {
  const { engine } = await fixture(t);
  engine.profiles.update('default', { policy: { allowed_origins: ['https://allowed.example'] } });
  engine.tabs.set('policy-target', { id: 'policy-target', profileId: 'default', epoch: 0,
    view: { webContents: { getURL: () => 'https://denied.example/video', isDestroyed: () => false } } });
  engine.active = 'policy-target';
  await assert.rejects(() => engine.execute('browser_video_seek_frames', { request_id: 'policy-video-check' }, 'unit'), { code: 'POLICY_DENIED' });
});
