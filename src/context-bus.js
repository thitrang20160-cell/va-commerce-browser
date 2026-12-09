import { CORE_RECORD_TYPES, parseRecordEnvelope } from './module-schema.js';

const fault = code => Object.assign(new Error(code), { code });
const clone = value => JSON.parse(JSON.stringify(value));
const grants = (permissions, key, type) => Array.isArray(permissions?.[key]) && permissions[key].some(v => v === '*' || v === type);
const validType = type => /^[a-z][a-z0-9_-]{1,31}\.[a-z][a-z0-9_-]{1,47}\.v[1-9]\d*$/.test(type);

// Deliberately small JSON Schema subset. Unsupported constraints fail closed.
export function validateRecordData(schema, value, depth = 0) {
  if (depth > 24 || !schema || typeof schema !== 'object') return false;
  const supported = new Set(['type', 'properties', 'required', 'items', 'enum', 'additionalProperties', 'description', 'title', 'minLength', 'maxLength', 'minimum', 'maximum']);
  if (Object.keys(schema).some(k => !supported.has(k))) return false;
  if (schema.enum && !schema.enum.some(v => JSON.stringify(v) === JSON.stringify(value))) return false;
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    if ((schema.required || []).some(k => !Object.hasOwn(value, k))) return false;
    if (schema.additionalProperties === false && Object.keys(value).some(k => !Object.hasOwn(schema.properties || {}, k))) return false;
    return Object.entries(schema.properties || {}).every(([k, rule]) => !Object.hasOwn(value, k) || validateRecordData(rule, value[k], depth + 1));
  }
  if (schema.type === 'array') return Array.isArray(value) && (!schema.items || value.every(v => validateRecordData(schema.items, v, depth + 1)));
  if (schema.type === 'string') return typeof value === 'string' && value.length >= (schema.minLength || 0) && value.length <= (schema.maxLength ?? Infinity);
  if (schema.type === 'number' || schema.type === 'integer') return typeof value === 'number' && Number.isFinite(value) &&
    (schema.type !== 'integer' || Number.isInteger(value)) && value >= (schema.minimum ?? -Infinity) && value <= (schema.maximum ?? Infinity);
  if (schema.type === 'boolean') return typeof value === 'boolean';
  if (schema.type === 'null') return value === null;
  return !schema.type;
}

export class ContextBus {
  constructor({ maxPerProfile = 500, maxProfiles = 100 } = {}) {
    this.maxPerProfile = Math.max(1, Math.min(5000, Math.floor(Number(maxPerProfile)) || 500));
    this.maxProfiles = Math.max(1, Math.min(1000, Math.floor(Number(maxProfiles)) || 100));
    this.schemas = new Map(); this.buckets = new Map(); this.listeners = new Set(); this.allListeners = new Set();
    for (const type of CORE_RECORD_TYPES) this.registerSchema(type, { type: 'object' }, { moduleId: 'core-builtin' });
  }
  registerSchema(type, validatorOrJsonSchema, { moduleId, label, label_en } = {}) {
    if (!validType(type) || this.schemas.has(type)) throw fault('RECORD_SCHEMA_INVALID');
    const rule = typeof validatorOrJsonSchema === 'function' ? validatorOrJsonSchema : clone(validatorOrJsonSchema);
    this.schemas.set(type, { rule, moduleId, label, label_en });
  }
  subscribe({ profileId, type } = {}, listener) {
    if (!profileId || (type && !this.schemas.has(type)) || typeof listener !== 'function') throw fault('RECORD_SCHEMA_INVALID');
    const row = { profileId, type, listener }; this.listeners.add(row);
    return () => this.listeners.delete(row);
  }
  subscribeAll(listener) {
    if (typeof listener !== 'function') throw fault('RECORD_SCHEMA_INVALID');
    this.allListeners.add(listener); return () => this.allListeners.delete(listener);
  }
  publish(rawEnvelope, { callerModuleId, callerPermissions } = {}) {
    let envelope;
    try {
      const encoded = JSON.stringify(rawEnvelope);
      if (encoded.length > 262144 || /"(?:__proto__|prototype|constructor)"\s*:/.test(encoded)) throw Error();
      envelope = parseRecordEnvelope(JSON.parse(encoded));
    } catch { throw fault('RECORD_SCHEMA_INVALID'); }
    if (callerModuleId !== envelope.source_module || !grants(callerPermissions, 'records_write', envelope.type)) throw fault('MODULE_PERMISSION_DENIED');
    const schema = this.schemas.get(envelope.type);
    try {
      if (!schema || (typeof schema.rule === 'function' ? schema.rule(clone(envelope.data)) !== true : !validateRecordData(schema.rule, envelope.data))) throw Error();
    } catch { throw fault('RECORD_SCHEMA_INVALID'); }
    if (!this.buckets.has(envelope.profile_id)) {
      if (this.buckets.size >= this.maxProfiles) throw fault('RECORD_PROFILE_LIMIT');
      this.buckets.set(envelope.profile_id, []);
    }
    const bucket = this.buckets.get(envelope.profile_id);
    const index = bucket.findIndex(v => v.id === envelope.id);
    if (index >= 0) {
      if (bucket[index].source_module !== callerModuleId || bucket[index].type !== envelope.type) throw fault('MODULE_PERMISSION_DENIED');
      bucket.splice(index, 1);
    }
    bucket.push(envelope); if (bucket.length > this.maxPerProfile) bucket.shift();
    for (const row of this.listeners) if (row.profileId === envelope.profile_id && (!row.type || row.type === envelope.type)) {
      try { const result = row.listener(clone(envelope)); result?.catch?.(() => {}); } catch {}
    }
    for (const listener of this.allListeners) { try { const result = listener(clone(envelope)); result?.catch?.(() => {}); } catch {} }
    return clone(envelope);
  }
  query({ profileId, type, limit = 50, callerPermissions } = {}) {
    if (!profileId || !Array.isArray(callerPermissions?.records_read) || (type && !grants(callerPermissions, 'records_read', type))) throw fault('MODULE_PERMISSION_DENIED');
    const count = Math.max(0, Math.min(this.maxPerProfile, Math.floor(Number(limit) || 0)));
    if (!count) return [];
    return clone((this.buckets.get(profileId) || []).filter(v => (!type || v.type === type) && grants(callerPermissions, 'records_read', v.type)).slice(-count).reverse());
  }
  clearProfile(profileId) { this.buckets.delete(profileId); }
}
