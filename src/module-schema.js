import { z } from 'zod';

export const MODULE_SCHEMA_VERSION = 'vamoon.module.v1';
export const PACK_SCHEMA_VERSION = 'vamoon.pack.v1';
export const RECORD_ENVELOPE_VERSION = 'va.record.v1';
export const EXTENSION_KINDS = Object.freeze(['mcp_service', 'page_adapter', 'surface_renderer', 'ui_slot', 'workflow_pack', 'schema_pack', 'network_provider', 'env_runtime']);
export const TRUST_TIERS = Object.freeze(['core_builtin', 'official_verified', 'external_mcp', 'community_local']);
export const RISK_TIERS = Object.freeze(['read', 'draft', 'commit', 'irreversible']);
export const UI_SLOT_ANCHORS = Object.freeze(['rail_panel', 'toolbar_badge', 'context_menu', 'record_action', 'workspace_widget', 'detached_window']);
export const TOOL_EXPOSURE_MODES = Object.freeze(['gateway', 'promoted']);
export const CORE_RECORD_TYPES = Object.freeze(['core.page_extract.v1', 'core.message.v1', 'core.file.v1', 'core.monitor_event.v1']);
export const SURFACE_TYPES = Object.freeze(['web', 'app', 'viewer', 'workflow', 'remote']);
export const ERROR_CODES = Object.freeze({
  PROXY_FAIL_CLOSED: 'PROXY_FAIL_CLOSED',
  PROFILE_NOT_FOUND: 'PROFILE_NOT_FOUND',
  POLICY_APPROVAL_REQUIRED: 'POLICY_APPROVAL_REQUIRED',
  POLICY_DENIED: 'POLICY_DENIED',
  HUMAN_VERIFICATION_REQUIRED: 'HUMAN_VERIFICATION_REQUIRED',
  MODULE_PERMISSION_DENIED: 'MODULE_PERMISSION_DENIED',
  RECORD_SCHEMA_INVALID: 'RECORD_SCHEMA_INVALID',
  SURFACE_NOT_FOUND: 'SURFACE_NOT_FOUND',
  SURFACE_TYPE_UNSUPPORTED: 'SURFACE_TYPE_UNSUPPORTED',
});

const controls = /[\u0000-\u001f\u007f-\u009f]/;
const encodedControls = /%(?:0[0-9a-f]|1[0-9a-f]|7f)/i;
const moduleId = z.string().regex(/^[a-z][a-z0-9-]{1,49}$/);
const referenceId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/);
const text = z.string().min(1).max(200).refine(v => v.trim().length > 0 && !controls.test(v));
const semver = z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/);
const recordType = z.string().regex(/^[a-z][a-z0-9_-]{1,31}\.[a-z][a-z0-9_-]{1,47}\.v[1-9]\d*$/);
const plainObject = z.custom(value => value !== null && typeof value === 'object' &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value)), 'Expected a plain object')
  .pipe(z.record(z.string(), z.unknown()));
const unique = schema => z.array(schema).refine(values => new Set(values).size === values.length, 'Duplicate values');
const nonemptyUnique = schema => unique(schema).refine(values => values.length > 0, 'Expected at least one value');

export function isValidSafeHttpUrl(raw) {
  if (typeof raw !== 'string' || raw !== raw.trim() || controls.test(raw) || encodedControls.test(raw) || raw.includes('\\')) return false;
  const match = /^(https?):\/\/([^/?#]+)/i.exec(raw);
  if (!match || match[2].includes('@')) return false;
  try {
    const url = new URL(raw);
    if (url.username || url.password || !url.hostname) return false;
    if (url.protocol === 'https:') return true;
    return url.protocol === 'http:' && /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i.test(match[2]);
  } catch { return false; }
}

const safeUrl = z.string().refine(isValidSafeHttpUrl, 'Expected HTTPS or loopback HTTP without credentials');
const sandboxEntry = z.string().refine(raw => {
  if (!raw.startsWith('sandbox://') || controls.test(raw)) return false;
  const relative = raw.slice('sandbox://'.length);
  // Entries are literal bundle-relative paths; percent escapes are not interpreted.
  return relative.length > 0 && !relative.includes('..') &&
    relative.split('/').every(part => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part));
}, 'Expected a safe sandbox:// relative path');
const host = z.string().refine(value => /^(?:\*\.)?(?:localhost|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)$/.test(value) || value === '[::1]', 'Invalid host grant');
const recordGrant = z.union([recordType, z.literal('*')]);
const permissions = z.object({
  profile_scope: z.enum(['explicit', 'active', 'all']).default('explicit'),
  hosts: unique(host).default([]),
  records_read: unique(recordGrant).default([]),
  records_write: unique(recordGrant).default([]),
  max_risk_tier: z.enum(RISK_TIERS).default('read'),
  secrets: unique(referenceId).default([]),
  external_tool_exposure: z.enum(TOOL_EXPOSURE_MODES).default('gateway'),
  node_host: z.boolean().default(false),
}).strict();
const mcpService = z.object({
  transport: z.enum(['streamable_http', 'stdio']),
  url: safeUrl.optional(),
  command: text.optional(),
  args: z.array(z.string().refine(v => !controls.test(v))).default([]),
  auth: z.object({ type: z.enum(['none', 'bearer_optional', 'bearer']),
    secret_key: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/).refine(v => !v.includes('..')).optional() }).strict().optional(),
}).strict().superRefine((value, ctx) => {
  if (value.transport === 'streamable_http' && (!value.url || value.command || value.args.length)) {
    ctx.addIssue({ code: 'custom', message: 'HTTP transport requires url and forbids command/args' });
  }
  if (value.transport === 'stdio' && (!value.command || value.url)) {
    ctx.addIssue({ code: 'custom', message: 'stdio transport requires command and forbids url' });
  }
});
const workflow = z.object({ id: referenceId, entry: sandboxEntry }).strict();
const endpointOrEntry = z.object({ endpoint: safeUrl.optional(), entry: sandboxEntry.optional() }).strict()
  .refine(v => Boolean(v.endpoint) !== Boolean(v.entry), 'Provide exactly one endpoint or sandbox entry');

const moduleManifest = z.object({
  schema_version: z.literal(MODULE_SCHEMA_VERSION),
  id: moduleId,
  name: text,
  name_en: text.optional(),
  description: text.optional(),
  description_en: text.optional(),
  compatibility: plainObject.optional(),
  version: semver,
  trust_tier: z.enum(TRUST_TIERS),
  kinds: nonemptyUnique(z.enum(EXTENSION_KINDS)),
  permissions,
  mcp_service: mcpService.optional(),
  page_adapter: z.object({ hosts: nonemptyUnique(host), entry: sandboxEntry }).strict().optional(),
  surface_renderer: z.object({ types: nonemptyUnique(z.enum(SURFACE_TYPES)), entry: sandboxEntry,
    renderers: unique(referenceId).optional() }).strict().optional(),
  ui_slots: z.array(z.object({ anchor: z.enum(UI_SLOT_ANCHORS), entry: sandboxEntry,
    id: referenceId.optional(), label: text.optional(), label_en: text.optional(), record_type: recordType.optional() }).strict()).min(1).optional(),
  workflow_pack: z.object({ workflows: z.array(workflow).min(1)
    .refine(rows => new Set(rows.map(r => r.id)).size === rows.length, 'Duplicate workflow ids') }).strict().optional(),
  schema_pack: z.object({ schemas: z.array(z.object({ type: recordType, schema: plainObject }).strict()).min(1)
    .refine(rows => new Set(rows.map(r => r.type)).size === rows.length, 'Duplicate record types') }).strict().optional(),
  network_provider: endpointOrEntry.optional(),
  env_runtime: endpointOrEntry.optional(),
}).strict().superRefine((value, ctx) => {
  for (const kind of EXTENSION_KINDS) {
    const key = kind === 'ui_slot' ? 'ui_slots' : kind;
    if (value.kinds.includes(kind) !== (value[key] !== undefined)) {
      ctx.addIssue({ code: 'custom', path: [key], message: 'Each kind must match its configuration section' });
    }
  }
  const untrusted = ['external_mcp', 'community_local'].includes(value.trust_tier);
  if (untrusted && value.permissions.node_host) {
    ctx.addIssue({ code: 'custom', path: ['permissions', 'node_host'], message: 'Trust tier forbids local host execution' });
  }
  if (untrusted && value.mcp_service?.transport === 'stdio') {
    ctx.addIssue({ code: 'custom', path: ['mcp_service', 'transport'], message: 'Trust tier requires HTTP transport' });
  }
});

const moduleRef = z.union([moduleId, z.object({ id: moduleId, version: semver.optional() }).strict()]);
const packManifest = z.object({
  schema_version: z.literal(PACK_SCHEMA_VERSION),
  id: moduleId,
  name: text,
  version: semver,
  modules: z.array(moduleRef).min(1).refine(rows =>
    new Set(rows.map(r => typeof r === 'string' ? r : r.id)).size === rows.length, 'Duplicate module ids'),
  profile_templates: z.array(z.object({ id: referenceId, name: text, kind: referenceId,
    meta: plainObject.optional() }).strict()).refine(rows =>
    new Set(rows.map(r => r.id)).size === rows.length, 'Duplicate profile template ids').optional(),
  default_layout: z.object({
    mode: z.enum(['single', 'split-h', 'split-v', 'grid', 'overview']),
    surfaces: z.array(z.object({ id: referenceId, type: z.enum(SURFACE_TYPES), profile_id: referenceId,
      source_module: moduleId }).strict()).refine(rows =>
      new Set(rows.map(r => r.id)).size === rows.length, 'Duplicate surface ids').optional(),
  }).strict().optional(),
  default_workflows: z.array(z.object({ module_id: moduleId, workflow_id: referenceId }).strict()).optional(),
}).strict().superRefine((value, ctx) => {
  const ids = new Set(value.modules.map(r => typeof r === 'string' ? r : r.id));
  for (const [i, row] of (value.default_workflows ?? []).entries()) {
    if (!ids.has(row.module_id)) ctx.addIssue({ code: 'custom', path: ['default_workflows', i, 'module_id'], message: 'Module must be bundled' });
  }
  for (const [i, row] of (value.default_layout?.surfaces ?? []).entries()) {
    if (!ids.has(row.source_module)) ctx.addIssue({ code: 'custom', path: ['default_layout', 'surfaces', i, 'source_module'], message: 'Module must be bundled' });
  }
});
const recordEnvelope = z.object({
  envelope: z.literal(RECORD_ENVELOPE_VERSION),
  id: referenceId,
  type: recordType,
  profile_id: referenceId,
  source_module: moduleId,
  created_at: z.iso.datetime({ offset: true }),
  updated_at: z.iso.datetime({ offset: true }),
  refs: unique(referenceId).optional(),
  data: plainObject,
}).strict().refine(value => Date.parse(value.updated_at) >= Date.parse(value.created_at),
  { path: ['updated_at'], message: 'Update timestamp precedes creation' });

function validate(schema, raw, code) {
  const result = schema.safeParse(raw);
  return result.success ? { ok: true, value: result.data } : { ok: false, error: code, issues: result.error.issues };
}

function parse(schema, raw, code) {
  const result = validate(schema, raw, code);
  if (!result.ok) throw Object.assign(new Error(code), { code, issues: result.issues });
  return result.value;
}

export const validateModuleManifest = raw => validate(moduleManifest, raw, 'MODULE_MANIFEST_INVALID');
export const parseModuleManifest = raw => parse(moduleManifest, raw, 'MODULE_MANIFEST_INVALID');
export const validatePackManifest = raw => validate(packManifest, raw, 'PACK_MANIFEST_INVALID');
export const parsePackManifest = raw => parse(packManifest, raw, 'PACK_MANIFEST_INVALID');
export const validateRecordEnvelope = raw => validate(recordEnvelope, raw, ERROR_CODES.RECORD_SCHEMA_INVALID);
export const parseRecordEnvelope = raw => parse(recordEnvelope, raw, ERROR_CODES.RECORD_SCHEMA_INVALID);
