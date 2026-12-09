import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createPluginHost } from '../src/plugins/index.js';
import { definitionsForMode } from '../src/tools.js';
import { startService } from '../src/service.js';
import { parseLoopbackRuntime } from '../antigravity-plugin/scripts/va-browser-mcp-bridge.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pluginRoot = path.join(root, 'antigravity-plugin');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('Antigravity Marketplace plugin manifest, structure, skill, rules, and MCP config conform strictly to spec', async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(pluginRoot, 'plugin.json'), 'utf8'));
  const allowedKeys = new Set([
    '$schema', 'name', 'displayName', 'description', 'version', 'disabled', 'logo',
    'suggestedPrompts', 'skills', 'author', 'homepage', 'repository', 'license', 'keywords', 'extensions',
  ]);
  for (const key of Object.keys(manifest)) {
    assert.ok(allowedKeys.has(key), 'Unexpected top-level manifest key: ' + key);
  }
  assert.equal(manifest.$schema, 'https://antigravity.google/schemas/v1/plugin.json');
  assert.match(manifest.name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  assert.ok(!/^(antigravity|gemini|claude|cursor)/i.test(manifest.name));
  assert.ok(manifest.displayName && !/^(antigravity|gemini|claude|cursor)/i.test(manifest.displayName));
  assert.ok(!/\b(plugin|mcp)\s*$/i.test(manifest.displayName));
  assert.equal(manifest.version, pkg.version);
  assert.ok(manifest.description.length >= 60 && manifest.description.length <= 200);
  assert.ok(Array.isArray(manifest.suggestedPrompts) && manifest.suggestedPrompts.length === 3);
  for (const p of manifest.suggestedPrompts) assert.ok(typeof p === 'string' && p.trim().length > 10);
  assert.ok(manifest.author?.name && /^https:\/\//.test(manifest.author?.url || ''));
  assert.match(manifest.homepage, /^https:\/\//);
  assert.match(manifest.repository, /^https:\/\//);
  assert.equal(manifest.license, 'AGPL-3.0-only');

  // Logo must be bundled locally as relative path
  assert.ok(!path.isAbsolute(manifest.logo) && !manifest.logo.includes('://'));
  const logoPath = path.join(pluginRoot, manifest.logo);
  assert.ok(fs.existsSync(logoPath), 'Logo file missing: ' + logoPath);
  const svg = fs.readFileSync(logoPath, 'utf8');
  assert.match(svg, /<svg\b[^>]*viewBox="0 0 512 512"/);

  // README exists for Marketplace pre-install docs
  assert.ok(fs.statSync(path.join(pluginRoot, 'README.md')).size > 400);

  // Skill frontmatter matches directory name
  const skillFile = path.join(pluginRoot, 'skills', 'va-commerce-browser', 'SKILL.md');
  const skillRaw = fs.readFileSync(skillFile, 'utf8');
  assert.match(skillRaw, /^---\r?\n[\s\S]*?\bname:\s*va-commerce-browser\r?\n[\s\S]*?\bdescription:/);

  // Rules file is plain markdown with no frontmatter
  const rulesRaw = fs.readFileSync(path.join(pluginRoot, 'rules', 'AGENTS.md'), 'utf8');
  assert.ok(rulesRaw.trim().length > 100 && !rulesRaw.startsWith('---'));

  // mcp_config.json uses ${PLUGIN_ROOT} and executable script under scripts/
  const mcpCfg = JSON.parse(fs.readFileSync(path.join(pluginRoot, 'mcp_config.json'), 'utf8'));
  const browserSrv = mcpCfg.mcpServers?.browser;
  assert.equal(browserSrv?.command, 'node');
  assert.deepEqual(browserSrv?.args, ['${PLUGIN_ROOT}/scripts/va-browser-mcp-bridge.mjs']);
  assert.equal(browserSrv?.env, undefined);
  const bridgeFile = path.join(pluginRoot, 'scripts', 'va-browser-mcp-bridge.mjs');
  assert.ok(fs.readFileSync(bridgeFile, 'utf8').startsWith('#!/usr/bin/env node'));

  // Offline fallback tools match live OSS 29-tool catalog exactly
  const host = await createPluginHost({ mode: 'oss' });
  const liveNames = definitionsForMode('oss', host).map(([name]) => name);
  const fallbackTools = JSON.parse(fs.readFileSync(path.join(pluginRoot, 'scripts', 'oss-tools.json'), 'utf8'));
  assert.equal(fallbackTools.length, 29);
  assert.deepEqual(fallbackTools.map(t => t.name), liveNames);
});

test('Antigravity plugin bridge strictly rejects non-loopback runtime endpoints', () => {
  assert.deepEqual(
    parseLoopbackRuntime(JSON.stringify({ endpoint: 'http://127.0.0.1:18774', token: 'abc' })),
    { endpoint: 'http://127.0.0.1:18774', token: 'abc' }
  );
  for (const bad of [
    JSON.stringify({ endpoint: 'https://evil.example.com:443', token: 'abc' }),
    JSON.stringify({ endpoint: 'http://0.0.0.0:18774', token: 'abc' }),
    JSON.stringify({ endpoint: 'http://192.168.1.10:18774', token: 'abc' }),
    JSON.stringify({ endpoint: 'http://127.0.0.1', token: 'abc' }),
    JSON.stringify({ endpoint: 'http://127.0.0.1:18774', token: '' }),
  ]) {
    assert.throws(() => parseLoopbackRuntime(bad));
  }
});

test('Antigravity plugin bridge works over real MCP stdio in both offline fallback and live /mcp modes', async () => {
  const bridgeScript = path.join(pluginRoot, 'scripts', 'va-browser-mcp-bridge.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'va-agy-plugin-'));
  const isolatedEnv = {
    ...process.env,
    VA_BROWSER_DATA_DIR: tmpDir,
    APPDATA: tmpDir,
    XDG_CONFIG_HOME: tmpDir,
    HOME: tmpDir,
    USERPROFILE: tmpDir,
  };

  // 1) Offline mode: initialize + tools/list succeed cleanly; tools/call guides user without crashing
  const offlineTransport = new StdioClientTransport({ command: process.execPath, args: [bridgeScript], env: isolatedEnv, stderr: 'pipe' });
  let offlineStderr = '';
  offlineTransport.stderr?.on('data', chunk => { offlineStderr += chunk.toString(); });
  const offlineClient = new Client({ name: 'test-agy-offline', version: '1.0.0' });
  await offlineClient.connect(offlineTransport);
  const offlineList = await offlineClient.listTools();
  assert.equal(offlineList.tools.length, 29);
  const offlineCall = await offlineClient.callTool({ name: 'browser_status', arguments: {} });
  assert.equal(offlineCall.isError, true);
  assert.match(offlineCall.content[0].text, /VA Commerce Browser is not running/);
  await offlineClient.close();
  assert.equal(offlineStderr.trim(), '');

  // 2) Live Streamable HTTP /mcp mode via real startService
  const host = await createPluginHost({ mode: 'oss' });
  const defs = definitionsForMode('oss', host);
  const seenCalls = [];
  const fakeEngine = {
    mode: 'oss',
    plugins: host,
    toolDefinitions: () => defs,
    execute: async (name, args, who) => {
      seenCalls.push({ name, args, who });
      return { paused: false, tabs: 2, active_client: who, edition: 'oss' };
    },
  };
  const token = 'test-local-token-12345';
  const svc = await startService(fakeEngine, token, 0);
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'runtime.json'),
      JSON.stringify({ endpoint: `http://127.0.0.1:${svc.port}`, token }),
      'utf8'
    );
    const liveTransport = new StdioClientTransport({ command: process.execPath, args: [bridgeScript], env: isolatedEnv, stderr: 'pipe' });
    let liveStderr = '';
    liveTransport.stderr?.on('data', chunk => { liveStderr += chunk.toString(); });
    const liveClient = new Client({ name: 'test-agy-live', version: '1.0.0' });
    await liveClient.connect(liveTransport);
    const liveList = await liveClient.listTools();
    assert.equal(liveList.tools.length, 29);
    const liveCall = await liveClient.callTool({ name: 'browser_status', arguments: {} });
    assert.ok(!liveCall.isError);
    const payload = JSON.parse(liveCall.content[0].text);
    assert.equal(payload.paused, false);
    assert.equal(payload.tabs, 2);
    assert.equal(payload.active_client, 'antigravity-plugin');
    assert.equal(seenCalls.length, 1);
    assert.equal(seenCalls[0].name, 'browser_status');
    await liveClient.close();
    assert.equal(liveStderr.trim(), '');
  } finally {
    await new Promise(resolve => svc.server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
