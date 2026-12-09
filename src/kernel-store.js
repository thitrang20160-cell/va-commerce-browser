import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const fault = code => Object.assign(new Error(code), { code });
const unsafeKeys = new Set(['__proto__', 'prototype', 'constructor']);
const sensitive = /^(?:.*[_-])?(?:token|secret|password|credential|credentials|authorization|api[_-]?key|access[_-]?key|refresh[_-]?token)$/i;
export function cloneData(value, { code = 'KERNEL_DATA_INVALID', maxBytes = 32 * 1024 ** 2, noSecrets = false } = {}) {
  const visit = (v, depth = 0) => {
    if (depth > 40) throw fault(code);
    if (v === null || ['string', 'boolean'].includes(typeof v)) return;
    if (typeof v === 'number' && Number.isFinite(v)) return;
    if (!v || typeof v !== 'object' || (!Array.isArray(v) && ![Object.prototype, null].includes(Object.getPrototypeOf(v)))) throw fault(code);
    for (const [k, x] of Object.entries(v)) {
      const presenceFlag = ['has_credentials', 'requires_credentials'].includes(k) && typeof x === 'boolean';
      if (unsafeKeys.has(k) || (noSecrets && !presenceFlag && (sensitive.test(k) || /^(?:apiKey|apiSecret|accessToken|refreshToken|clientSecret)$/i.test(k)))) throw fault(code);
      visit(x, depth + 1);
    }
  };
  try {
    visit(value);
    const encoded = JSON.stringify(value);
    if (Buffer.byteLength(encoded) > maxBytes) throw fault(code);
    return JSON.parse(encoded);
  } catch { throw fault(code); }
}
export function loadStore(file, empty, validate, code, maxBytes = 32 * 1024 ** 2) {
  if (!fs.existsSync(file)) return empty;
  try {
    if (fs.statSync(file).size > maxBytes) throw Error();
    const raw = cloneData(JSON.parse(fs.readFileSync(file, 'utf8')), { code, maxBytes, noSecrets: true });
    if (raw.version !== 1 || !validate(raw)) throw Error();
    return raw;
  } catch { throw fault(code); }
}
export function writeStore(file, value, code, maxBytes = 32 * 1024 ** 2) {
  const encoded = JSON.stringify(cloneData(value, { code, maxBytes, noSecrets: true }));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    const fd = fs.openSync(temporary, 'wx', 0o600);
    try { fs.writeFileSync(fd, encoded); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(temporary, file);
  } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}
export const validProfile = id => typeof id === 'string' && /^[a-z][a-z0-9_-]{1,39}$/.test(id);
export const validConnector = id => typeof id === 'string' && /^[a-z][a-z0-9_-]{1,63}$/.test(id);
export function safeLink(value, code) {
  if (value == null) return null;
  try {
    if (typeof value !== 'string' || value.length > 2048 || /[\u0000-\u0020\u007f\\]/.test(value)) throw Error();
    const u = new URL(value);
    if (u.protocol !== 'https:' || !u.hostname || u.username || u.password) throw Error();
    for (const key of u.searchParams.keys()) if (/token|secret|password|api.?key|credential|authorization/i.test(key)) throw Error();
    return u.href;
  } catch { throw fault(code); }
}
export const roundMoney = n => Math.round((n + Math.sign(n) * Number.EPSILON) * 100) / 100;
