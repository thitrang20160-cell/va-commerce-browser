import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MODULE_SCHEMA_VERSION, PACK_SCHEMA_VERSION, RECORD_ENVELOPE_VERSION,
  EXTENSION_KINDS, TRUST_TIERS, RISK_TIERS, UI_SLOT_ANCHORS, TOOL_EXPOSURE_MODES,
  CORE_RECORD_TYPES, SURFACE_TYPES, ERROR_CODES, isValidSafeHttpUrl,
  parseModuleManifest, validateModuleManifest, parsePackManifest, validatePackManifest,
  parseRecordEnvelope, validateRecordEnvelope,
} from '../src/module-schema.js';

const configurations = {
  mcp_service: { mcp_service: { transport: 'streamable_http', url: 'https://example.com/mcp' } },
  page_adapter: { page_adapter: { hosts: ['example.com'], entry: 'sandbox://extract/page.json' } },
  surface_renderer: { surface_renderer: { types: ['viewer'], entry: 'sandbox://ui/viewer.html' } },
  ui_slot: { ui_slots: [{ anchor: 'rail_panel', entry: 'sandbox://ui/panel.html' }] },
  workflow_pack: { workflow_pack: { workflows: [{ id: 'review', entry: 'sandbox://flows/review.json' }] } },
  schema_pack: { schema_pack: { schemas: [{ type: 'notes.entry.v1', schema: { type: 'object' } }] } },
  network_provider: { network_provider: { endpoint: 'https://example.com/network' } },
  env_runtime: { env_runtime: { entry: 'sandbox://runtime/config.json' } },
};
const manifest = (kind = 'mcp_service') => ({ schema_version: MODULE_SCHEMA_VERSION,
  id: 'mod-notes', name: 'Notes', version: '1.2.3', trust_tier: 'external_mcp',
  kinds: [kind], permissions: {}, ...structuredClone(configurations[kind]) });
const record = () => ({ envelope: RECORD_ENVELOPE_VERSION, id: 'record-1', type: 'core.message.v1',
  profile_id: 'default', source_module: 'mod-notes', created_at: '2026-12-07T12:00:00Z',
  updated_at: '2026-12-07T12:01:00+00:00', refs: ['record-0'], data: { text: 'Hello' } });

test('Protocol enums are frozen with the exact v1 vocabulary', () => {
  for (const value of [EXTENSION_KINDS, TRUST_TIERS, RISK_TIERS, UI_SLOT_ANCHORS,
    TOOL_EXPOSURE_MODES, CORE_RECORD_TYPES, SURFACE_TYPES, ERROR_CODES]) assert(Object.isFrozen(value));
  assert.equal(EXTENSION_KINDS.length, 8);
  assert.equal(UI_SLOT_ANCHORS.length, 6);
  assert.equal(Object.keys(ERROR_CODES).length, 9);
});

for (const kind of EXTENSION_KINDS) {
  test(`Module validates ${kind} configuration and rejects absent/empty/wrong sections`, () => {
    const raw = manifest(kind), key = kind === 'ui_slot' ? 'ui_slots' : kind;
    const parsed = parseModuleManifest(raw);
    assert.equal(parsed.permissions.node_host, false);
    assert.equal(parsed.permissions.external_tool_exposure, 'gateway');
    assert.equal(parsed.permissions.profile_scope, 'explicit');
    assert.deepEqual(raw.permissions, {}, 'Defaults must not mutate input');
    assert.equal(validateModuleManifest({ ...raw, [key]: undefined }).ok, false);
    assert.equal(validateModuleManifest({ ...raw, [key]: {} }).ok, false);
    assert.equal(validateModuleManifest({ ...raw, [key]: { invalid: true } }).ok, false);
    assert.equal(validateModuleManifest({ ...raw, kinds: [] }).ok, false);
    assert.equal(validateModuleManifest({ ...raw, kinds: [kind, kind] }).ok, false);
  });
}

test('All kinds may coexist; all anchors, trust, risk and exposure values validate', () => {
  const raw = { ...manifest(), kinds: [...EXTENSION_KINDS], ...Object.assign({}, ...Object.values(configurations)) };
  assert.equal(validateModuleManifest(raw).ok, true);
  for (const anchor of UI_SLOT_ANCHORS) assert.equal(validateModuleManifest({ ...manifest('ui_slot'), ui_slots: [{ anchor, entry: 'sandbox://ui/panel.html' }] }).ok, true);
  for (const trust_tier of TRUST_TIERS) assert.equal(validateModuleManifest({ ...manifest(), trust_tier }).ok, true);
  for (const max_risk_tier of RISK_TIERS) assert.equal(validateModuleManifest({ ...manifest(), permissions: { max_risk_tier } }).ok, true);
  for (const external_tool_exposure of TOOL_EXPOSURE_MODES) assert.equal(validateModuleManifest({ ...manifest(), permissions: { external_tool_exposure } }).ok, true);
});

test('URL gate rejects credentials, unsafe protocols, controls and noncanonical loopback', () => {
  for (const value of ['https://example.com/mcp', 'http://localhost:8080/mcp', 'http://127.0.0.1', 'http://[::1]:8080/mcp']) assert.equal(isValidSafeHttpUrl(value), true, value);
  for (const value of [null, {}, '', 'http://example.com', 'ftp://example.com', 'javascript:alert(1)',
    'https://user:pass@example.com', 'https://@example.com', 'https://user%40name@example.com',
    'http://user@localhost', 'https://example.com/\nsecret', 'https://example.com/%00',
    'https://example.com/\u007f', 'https://example.com/\\x', ' https://example.com',
    'http://127.1', 'http://2130706433', 'http://0x7f000001', 'http://localhost.evil.com']) {
    assert.equal(isValidSafeHttpUrl(value), false, String(value));
    assert.equal(validateModuleManifest({ ...manifest(), mcp_service: { transport: 'streamable_http', url: value } }).ok, false);
  }
});

test('Local execution is limited by trust; transport configuration remains strict', () => {
  const stdio = { transport: 'stdio', command: 'trusted-server', args: ['--stdio'] };
  for (const trust_tier of ['external_mcp', 'community_local']) {
    assert.equal(validateModuleManifest({ ...manifest(), trust_tier, mcp_service: stdio }).ok, false);
    assert.equal(validateModuleManifest({ ...manifest(), trust_tier, permissions: { node_host: true } }).ok, false);
  }
  assert.equal(validateModuleManifest({ ...manifest(), trust_tier: 'official_verified', mcp_service: stdio, permissions: { node_host: true } }).ok, true);
  for (const mcp_service of [{ transport: 'stdio' }, { ...stdio, url: 'https://example.com' },
    { transport: 'streamable_http' }, { ...configurations.mcp_service.mcp_service, command: 'run' }]) {
    assert.equal(validateModuleManifest({ ...manifest(), trust_tier: 'core_builtin', mcp_service }).ok, false);
  }
});

test('Module rejects invalid identity, SemVer, permissions, undeclared sections and unknown fields', () => {
  for (const version of ['1.0.0', '0.1.0-rc.1+build.23', '1.2.3-0', '1.2.3-01alpha']) assert.equal(validateModuleManifest({ ...manifest(), version }).ok, true);
  for (const version of ['1.0', 'v1.0.0', '01.2.3', '1.2.3-01', '1.2.3-', '^1.2.3']) assert.equal(validateModuleManifest({ ...manifest(), version }).ok, false);
  for (const patch of [{ schema_version: 'v2' }, { id: 'A' }, { id: 'x' }, { id: '../mod' }, { name: '' },
    { trust_tier: 'trusted' }, { kinds: ['unknown'] }, { permissions: { max_risk_tier: 'write' } },
    { permissions: { profile_scope: 'other' } }, { permissions: { hosts: ['https://example.com'] } },
    { permissions: { secrets: ['../secret'] } }, { permissions: { records_read: ['invalid'] } },
    { permissions: { external_tool_exposure: 'all' } }, { permissions: { node_host: 'true' } },
    { ...configurations.page_adapter }, { unexpected: true }]) {
    const result = validateModuleManifest({ ...manifest(), ...patch });
    assert.equal(result.ok, false, JSON.stringify(patch));
    assert.equal(result.error, 'MODULE_MANIFEST_INVALID');
    assert(result.issues.length);
  }
  assert.throws(() => parseModuleManifest({}), error => error.code === 'MODULE_MANIFEST_INVALID' && error.issues.length > 0);
});

test('Sandbox entries reject traversal, encoded escape, controls, absolute paths and external schemes', () => {
  for (const entry of ['sandbox://../x', 'sandbox://ui/../x', 'sandbox://ui/%2e%2e/x', 'sandbox://ui/%252e%252e/x',
    'sandbox:///x', 'sandbox://ui//x', 'sandbox://C:/x', 'sandbox://ui\\x', 'sandbox://ui/\nx',
    'sandbox://ui/x?query', 'https://example.com/x', 'javascript:alert(1)']) {
    assert.equal(validateModuleManifest({ ...manifest('ui_slot'), ui_slots: [{ anchor: 'rail_panel', entry }] }).ok, false, entry);
  }
  assert.equal(validateModuleManifest({ ...manifest('ui_slot'), ui_slots: [{ anchor: 'unknown', entry: 'sandbox://ui/x.html' }] }).ok, false);
});

test('Pack validates bundles/templates/layout/workflows with strict module references', () => {
  const raw = { schema_version: PACK_SCHEMA_VERSION, id: 'notes-pack', name: 'Notes', version: '1.0.0',
    modules: [{ id: 'mod-notes', version: '1.0.0' }],
    profile_templates: [{ id: 'default', name: 'Workspace', kind: 'personal', meta: {} }],
    default_layout: { mode: 'single', surfaces: [{ id: 'notes', type: 'app', profile_id: 'default', source_module: 'mod-notes' }] },
    default_workflows: [{ module_id: 'mod-notes', workflow_id: 'review' }] };
  assert.deepEqual(parsePackManifest(raw), raw);
  assert.equal(validatePackManifest({ ...raw, modules: ['mod-notes'] }).ok, true);
  for (const patch of [{ schema_version: MODULE_SCHEMA_VERSION }, { version: '1' }, { modules: [] },
    { modules: ['mod-notes', { id: 'mod-notes' }] }, { modules: ['missing-module'] },
    { default_layout: { mode: 'unknown' } }, { profile_templates: [{}] }, { default_workflows: [{}] }, { extra: true }]) {
    assert.equal(validatePackManifest({ ...raw, ...patch }).ok, false, JSON.stringify(patch));
  }
  assert.throws(() => parsePackManifest({}), error => error.code === 'PACK_MANIFEST_INVALID' && error.issues.length > 0);
});

test('Record envelope validates core and custom types, identity, ISO timestamps and plain data', () => {
  assert.deepEqual(parseRecordEnvelope(record()), record());
  for (const type of [...CORE_RECORD_TYPES, 'notes.entry.v12']) assert.equal(validateRecordEnvelope({ ...record(), type }).ok, true);
  for (const patch of [{ envelope: 'v2' }, { id: '' }, { profile_id: '' }, { source_module: '../x' },
    { type: 'core.message.v0' }, { type: 'core.message.v01' }, { type: 'Core.message.v1' },
    { type: 'a.b.v1' }, { created_at: '2026-02-30T12:00:00Z' }, { created_at: '2026-12-07' },
    { updated_at: '2026-12-06T12:00:00Z' }, { refs: ['same', 'same'] }, { data: [] },
    { data: null }, { data: new Date() }, { data: new (class Data {})() }, { extra: true }]) {
    assert.equal(validateRecordEnvelope({ ...record(), ...patch }).ok, false, JSON.stringify(patch));
  }
  assert.throws(() => parseRecordEnvelope({}), error => error.code === 'RECORD_SCHEMA_INVALID' && error.issues.length > 0);
});
