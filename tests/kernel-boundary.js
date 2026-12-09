import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { parseHTML } from 'linkedom';

// Add only after each file is domain-independent:
// Phase 1: profiles.js, secret-vault.js, policy-engine.js, fail-closed-proxy.js
// Phase 2: surface-registry.js, window-stage.js, action-hud.js, overlay-host.js
// Phase 3: module-host.js, context-bus.js; Phase 4: workflow-kernel.js, network-provider.js
const KERNEL_V2_FILES = ['modules/ip-providers/cloud-bootstrap.js','modules/ip-providers/cloud-common.js','modules/ip-providers/tencent-lighthouse/vamoon-module.json','modules/ip-providers/tencent-lighthouse/provider.js','modules/ip-providers/aliyun-swas/vamoon-module.json','modules/ip-providers/aliyun-swas/provider.js','src/ui/window-frame.js','src/ui/ui-icons.js','src/ui/design-tokens.css','src/ui/profile-dock.js','src/ui/detached-header.js','src/ui/profile-form-utils.js',"src/command-deck-desktop.js","src/ui/command-deck-entry.js","src/api-connector.js","src/projection-index.js","src/batch-planner.js","src/kernel-store.js","modules/command-deck/vamoon-module.json","modules/command-deck/runtime.js",'src/ip-provider-runtime.js', 'modules/ip-providers/generic-http/vamoon-module.json', 'modules/ip-providers/ipfoxy/vamoon-module.json', 'modules/ip-providers/kookeey/vamoon-module.json', 'modules/ip-providers/generic-http/provider.js', 'modules/ip-providers/ipfoxy/provider.js', 'modules/ip-providers/kookeey/provider.js', 'src/profile-preflight.js', 'src/workflow-kernel.js', 'src/network-provider.js', 'src/web-monitor.js', 'modules/web-monitor/vamoon-module.json', 'modules/web-monitor/panel.html', 'src/module-host.js', 'src/context-bus.js', 'src/ui/slot-host.js', 'src/module-schema.js', 'src/tool-registry.js', 'src/secret-vault.js', 'src/profiles.js', 'src/policy-engine.js', 'src/env-runtime.js', 'src/proxy-auth-bridge.js', 'src/chrome-layout.js', 'src/window-stage.js', 'src/surface-registry.js', 'src/surface-preload.cjs', 'src/action-hud.js', 'src/overlay-host.js'];
const forbidden = /amazon|walmart|tiktok|\btemu\b|1688|aliexpress|sellerstar|safesell|sellerlens|asin|scoin|boutique|cad-draft|电商|沃尔玛|选品|铺货/i;

const OPTIONAL_LEGACY_PROVIDER_FILES = new Set([
  'modules/ip-providers/ipfoxy/vamoon-module.json',
  'modules/ip-providers/kookeey/vamoon-module.json',
  'modules/ip-providers/ipfoxy/provider.js',
  'modules/ip-providers/kookeey/provider.js',
]);
const ACTIVE_KERNEL_FILES = KERNEL_V2_FILES.filter(
  file => !OPTIONAL_LEGACY_PROVIDER_FILES.has(file) || fs.existsSync(new URL('../' + file, import.meta.url)),
);

for (const file of ACTIVE_KERNEL_FILES) {
  const source = fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  test(`${file} has no domain-specific vocabulary`, () => assert.doesNotMatch(source, forbidden));
  test(`${file} imports only approved platform and core dependencies`, () => {
    const imports = [...source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/g)].map(m => m[1]);
    const allowed = new Set(['../cloud-bootstrap.js','../cloud-common.js','../modules/ip-providers/cloud-bootstrap.js','../modules/ip-providers/tencent-lighthouse/provider.js','../modules/ip-providers/aliyun-swas/provider.js','@modelcontextprotocol/sdk/client/index.js', '@modelcontextprotocol/sdk/client/streamableHttp.js', 'zod', 'electron', './module-schema.js', './network-proxy.js', './paths.js', './proxy-auth-bridge.js', './chrome-layout.js', './export-actions.js', './profile-preflight.js', './network-provider.js', './ip-provider-runtime.js', '../generic-http/provider.js', './kernel-store.js', './workflow-kernel.js', './api-connector.js', '../../src/kernel-store.js']);
    for (const dependency of imports) assert(dependency.startsWith('node:') || allowed.has(dependency), dependency);
    assert(!imports.some(value => /plugins|adapters|product-|sop-|mail-|internal-/i.test(value)));
    if (file === 'src/module-schema.js') assert.deepEqual(imports, ['zod']);
  });
}

test('Shared icons isolate unknown names, clamp dimensions and create inert SVG nodes', () => {
  const { window, document } = parseHTML('<!doctype html><html><body></body></html>');
  vm.runInNewContext(fs.readFileSync(new URL('../src/ui/ui-icons.js', import.meta.url), 'utf8'), { window, document });
  for (const name of ['win-min','win-max','win-close','spaces','deck','mail','plus','popout','reclaim','shield-check','settings','chevrons-left','close','hand','clock','record','lock','refresh','key','sparkles','search','globe','layers','layout-grid']) {
    const icon = window.vaIcon(name);
    assert.equal(icon.namespaceURI, 'http://www.w3.org/2000/svg');
    assert.equal(icon.getAttribute('aria-hidden'), 'true');
    assert.equal(icon.getAttribute('stroke'), 'currentColor');
    assert(icon.children.length > 0);
    assert([...icon.children].every(node => node.localName === 'path' && node.attributes.length === 1));
    assert.equal(icon.querySelector('script,image,use,foreignObject'), null);
  }
  for (const name of ['__proto__','constructor','<script>alert(1)</script>']) assert.equal(window.vaIcon(name).children.length, 0);
  assert.equal(window.vaIcon('plus', 999).getAttribute('width'), '64');
  assert.equal(window.vaIcon('plus', -1).getAttribute('width'), '8');
  assert.equal(window.vaIcon('plus', Infinity).getAttribute('width'), '15');
});

test('Desktop entry pages load shared local assets under their existing CSP and initial themes', () => {
  for (const [page, theme] of [['index','dark'],['index.oss','dark'],['profile-modal','dark'],['command-deck','light'],['detached-header','light'],['mailbox','light'],['mcp-modal',null]]) {
    const fileUrl = new URL('../src/ui/' + page + '.html', import.meta.url);
    if (page === 'index.oss' && !fs.existsSync(fileUrl)) continue;
    const source = fs.readFileSync(fileUrl, 'utf8');
    const { document } = parseHTML(source);
    assert.equal(document.documentElement.getAttribute('data-theme'), theme);
    assert(document.querySelector('meta[http-equiv="Content-Security-Policy"]').content.includes("script-src 'self'"));
    assert(document.querySelector('link[href="design-tokens.css"]'));
    for (const asset of document.querySelectorAll('script[src],link[rel=stylesheet]')) assert(!/^(?:https?:|\/\/)/.test(asset.getAttribute('src') || asset.getAttribute('href')));
    if (!['mailbox','mcp-modal'].includes(page)) {
      const scripts = [...document.querySelectorAll('script[src]')].map(node => node.getAttribute('src'));
      assert(scripts.indexOf('ui-icons.js') < scripts.indexOf(page === 'index.oss' || page === 'index' ? 'profile-dock.js' : page + '.js'));
    }
  }
});
