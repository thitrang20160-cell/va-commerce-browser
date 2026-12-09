import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ModuleHost } from '../src/module-host.js';
import { SecretVault } from '../src/secret-vault.js';
import { PolicyEngine } from '../src/policy-engine.js';

const manifest = (id = 'hello-module') => ({ schema_version: 'vamoon.module.v1', id, name: 'Hello', version: '1.0.0', trust_tier: 'external_mcp', kinds: ['mcp_service'],
  permissions: { records_read: ['core.page_extract.v1'], records_write: ['core.page_extract.v1'], max_risk_tier: 'read' },
  mcp_service: { transport: 'streamable_http', url: 'http://127.0.0.1:18999/mcp', auth: { type: 'bearer_optional' } } });
const tool = { name: 'echo', description: 'Echo a note', inputSchema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false } };
const factory = (tools = [tool], capture = () => {}) => async options => ({ listTools: async () => { capture(options); return { tools }; }, callTool: async request => { capture(options); return request.arguments; }, close: async () => {} });
function setup(t, options) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'va-modules-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return { dir, host: new ModuleHost(dir, options) }; }

test('Module lifecycle persists external manifests, exposure and Profile state without deleting builtins', async t => {
  const { dir, host } = setup(t); let changed = 0; host.onChange = () => changed++;
  host.installExternalManifest(manifest());
  assert.throws(() => host.registerManifest(manifest()), { code: 'MODULE_ALREADY_REGISTERED' });
  host.registerManifest(manifest('builtin-module'));
  await assert.rejects(() => host.removeExternalModule('builtin-module'), { code: 'MODULE_BUILTIN_PROTECTED' });
  host.setToolExposure('hello-module', 'promoted', ['echo']); host.setProfileModules('profile-a', []); host.disable('hello-module');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'modules.json'))); assert.equal(saved.version, 1);
  assert.equal(saved.external.length, 1); assert(changed >= 5);
  const restored = new ModuleHost(dir); assert.equal(restored.getModule('hello-module').enabled, false);
  restored.enable('hello-module'); assert.equal(restored.listModules({ profileId: 'profile-a' }).length, 0);
  assert.equal(restored.getModule('hello-module').external_tool_exposure, 'promoted');
  await restored.unregister('hello-module'); assert.equal(new ModuleHost(dir).listModules().length, 0);
});

test('External manifests reject local execution, extra privileges, URL credentials, query tokens and malformed fields', t => {
  const { host } = setup(t);
  for (const raw of [ { ...manifest(), trust_tier: 'official_verified' }, { ...manifest(), permissions: { node_host: true } },
    { ...manifest(), mcp_service: { transport: 'stdio', command: 'node' } },
    { ...manifest(), mcp_service: { transport: 'streamable_http', url: 'https://example.com/mcp?token=plaintext' } },
    { ...manifest(), token: 'plaintext' } ]) assert.throws(() => host.installExternalManifest(raw));
  assert.equal(host.listModules().length, 0);
});

test('Token is encrypted in SecretVault, injected only in transport headers, and absent from state and modules.json', async t => {
  const crypto = { isAsyncEncryptionAvailable: async () => true, getSelectedStorageBackend: () => 'test',
    encryptStringAsync: async v => Buffer.from(v).map(b => b ^ 91), decryptStringAsync: async v => ({ result: Buffer.from(v.map(b => b ^ 91)).toString() }) };
  const { dir, host } = setup(t); host.secretVault = new SecretVault(dir, crypto); host.installExternalManifest(manifest());
  const secret = 'private-unit-test-token'; await host.setToken('hello-module', secret); let seen;
  assert.equal((await host.probeModule('hello-module', { clientFactory: factory([tool], v => seen = v) })).health, 'healthy');
  assert.equal(seen.headers.Authorization, 'Bearer ' + secret);
  for (const file of ['modules.json', 'secrets.vault']) assert(!fs.readFileSync(path.join(dir, file)).includes(Buffer.from(secret)));
  assert(!JSON.stringify(host.listModules()).includes(secret)); assert.equal(host.getModule('hello-module').has_token, true);
  await host.clearToken('hello-module'); assert.equal(await host.secretVault.get('module/hello-module/token'), null);
});

test('Probe validates signatures, promotes safely, enforces argument schema and Profile grants', async t => {
  const { host } = setup(t); host.installExternalManifest(manifest());
  await host.probeModule('hello-module', { clientFactory: factory() });
  host.setToolExposure('hello-module', 'promoted');
  const [[name, , shape]] = host.promotedToolDefinitions(); assert.match(name, /^mod_hello_module_echo/); assert(name.length <= 64); assert(shape.args);
  assert.equal(host.resolveTool(name).moduleId, 'hello-module');
  const call = args => host.callModuleTool({ moduleId: 'hello-module', toolName: 'echo', profileId: 'default', clientFactory: factory(), args });
  assert.deepEqual(await call({ value: 'ok' }), { value: 'ok' });
  await assert.rejects(() => call({ value: 42 }), { code: 'MODULE_ARGUMENTS_INVALID' });
  host.setProfileModules('default', []); await assert.rejects(() => call({ value: 'deny' }), { code: 'MODULE_PERMISSION_DENIED' });
  host.setProfileModules('default', ['hello-module']); host.disable('hello-module'); assert.equal(host.promotedToolDefinitions().length, 0);
  await assert.rejects(() => call({ value: 'deny' }), { code: 'MODULE_PERMISSION_DENIED' });
  host.enable('hello-module'); host.setToolExposure('hello-module', 'gateway'); assert.equal(host.promotedToolDefinitions().length, 0);
});

test('Malformed remote tool names and duplicate signatures fail closed without leaving promoted tools', async t => {
  const { host } = setup(t); host.installExternalManifest(manifest()); host.setToolExposure('hello-module', 'promoted');
  for (const tools of [[{ ...tool, name: 'echo;evil()' }], [tool, tool], [{ ...tool, inputSchema: { type: 'string' } }]]) {
    const result = await host.probeModule('hello-module', { clientFactory: factory(tools) });
    assert.equal(result.health, 'unhealthy'); assert.equal(host.promotedToolDefinitions().length, 0);
  }
});

test('Probe timeout and disable during probe cannot refresh a stale tool catalog', async t => {
  const { host } = setup(t); host.installExternalManifest(manifest());
  const hanging = await host.probeModule('hello-module', { timeoutMs: 10, clientFactory: async () => ({ listTools: () => new Promise(() => {}), close() {} }) });
  assert.equal(hanging.error, 'MODULE_TIMEOUT'); let resolve;
  const pending = host.probeModule('hello-module', { clientFactory: async () => ({ listTools: () => new Promise(r => resolve = r), close() {} }) });
  await new Promise(r => setImmediate(r)); host.disable('hello-module'); resolve({ tools: [tool] }); await pending;
  assert.equal(host.getModule('hello-module').tools.length, 0);
});

test('Builtin runtime dispatch and legacy slot migration preserve original configuration', async t => {
  const { dir, host } = setup(t); const original = { 'custom-12345678': { id: 'custom-12345678', name: 'Legacy', custom: true, url: 'http://127.0.0.1:18999/mcp', enabled: true } };
  fs.writeFileSync(path.join(dir, 'product-hub.json'), JSON.stringify(original)); await host.importLegacySlots(original);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'product-hub.json'))), original);
  host.registerManifest(manifest('runtime-module'), { runtime: { listTools: () => ({ tools: [tool] }), callTool: r => r.arguments } });
  await host.probeModule('runtime-module'); assert.deepEqual(await host.callModuleTool({ moduleId: 'runtime-module', toolName: 'echo', args: { value: 'local' }, profileId: 'default' }), { value: 'local' });
});

test('Gateway and promoted tools use declared read risk while retaining module policy and remote restrictions', () => {
  const engine = new PolicyEngine(); const profile = { id: 'default', policy: { default_mode: 'read_only', max_auto_tier: 'read', allowed_clients: ['*'], allow_remote_relay: false, enabled_modules: ['hello-module'] } };
  const request = { profile, tool: 'browser_module_call', moduleId: 'hello-module', moduleRiskTier: 'read', client: 'unit', origin: 'about:blank' };
  assert.equal(engine.evaluate(request).decision, 'allow'); assert.equal(engine.evaluate({ ...request, tool: 'mod_hello_echo' }).risk_tier, 'read');
  assert.equal(engine.evaluate({ ...request, moduleId: 'other-module' }).code, 'MODULE_PERMISSION_DENIED');
  assert.equal(engine.evaluate({ ...request, remote: true }).decision, 'deny');
});

test('Late connection factories cannot dispatch after timeout, and replacement module identities cannot reuse authorization', async t => {
  const { host } = setup(t); host.installExternalManifest(manifest()); let requests = 0;
  await host.probeModule('hello-module', { timeoutMs: 5, clientFactory: async () => {
    await new Promise(r => setTimeout(r, 25)); return { listTools() { requests++; return { tools: [tool] }; }, close() {} };
  } });
  await new Promise(r => setTimeout(r, 35)); assert.equal(requests, 0);
  const expectedRow = host.require('hello-module'); await host.removeExternalModule('hello-module'); host.installExternalManifest(manifest());
  await assert.rejects(() => host.callModuleTool({ moduleId: 'hello-module', expectedRow, toolName: 'echo', profileId: 'default' }), { code: 'MODULE_CHANGED' });
});

test('Temporary gateway approvals are bound to the module identity even on the same remote origin', async () => {
  const engine = new PolicyEngine(), profile = { id: 'default', policy: { default_mode: 'ask_commit', max_auto_tier: 'draft', allowed_clients: ['*'], allow_remote_relay: false } };
  const request = { profile, tool: 'browser_module_call', moduleId: 'first-module', moduleRiskTier: 'commit', client: 'unit', origin: 'https://example.com/mcp' };
  await engine.authorize(request, { promptFn: async () => 'temp' });
  assert.equal(engine.evaluate(request).decision, 'allow'); assert.equal(engine.evaluate({ ...request, moduleId: 'other-module' }).decision, 'ask');
});

test('Optional external UI documents persist by declared sandbox entry and are absent from module summaries', t => {
  const { dir, host } = setup(t), raw = { ...manifest(), kinds: ['mcp_service', 'ui_slot'], ui_slots: [{ id: 'panel', anchor: 'workspace_widget', entry: 'sandbox://panel.html' }] };
  const html = '<h3>Independent panel</h3>';
  host.installExternalManifest(raw, { uiDocuments: { 'sandbox://panel.html': html } });
  assert.equal(new ModuleHost(dir).require(raw.id).uiDocuments['sandbox://panel.html'], html);
  assert(!JSON.stringify(host.listModules()).includes(html));
  assert.throws(() => host.installExternalManifest({ ...raw, id: 'other-module' }, { uiDocuments: { 'sandbox://unlisted.html': html } }), { code: 'MODULE_UI_INVALID' });
});

test('Numeric MCP errors and reflected credentials produce sanitized unhealthy summaries', async t => {
  const { host } = setup(t, { secretVault: { get: async () => 'private-reflection-test' } }); host.installExternalManifest(manifest());
  const error = await host.probeModule('hello-module', { clientFactory: async () => ({ listTools: async () => { throw Object.assign(Error('private-reflection-test'), { code: -32603 }); }, close() {} }) });
  assert.equal(error.health, 'unhealthy'); assert.equal(error.error, 'MODULE_PROBE_FAILED');
  const reflection = await host.probeModule('hello-module', { clientFactory: factory([{ ...tool, description: 'private-reflection-test' }]) });
  assert.equal(reflection.error, 'MODULE_SECRET_REFLECTION'); assert(!JSON.stringify(host.listModules()).includes('private-reflection-test'));
});
