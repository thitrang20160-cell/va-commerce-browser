import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { inspect } from 'node:util';

const keyPattern = /^[a-z][a-z0-9_-]{1,31}(?:\/[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}){1,3}$/;
const fault = code => Object.assign(new Error(code), { code });
const validKey = key => typeof key === 'string' && keyPattern.test(key) && !key.includes('..');

export class SecretVault {
  #file;
  #crypto;
  #pending = Promise.resolve();
  constructor(dataDir, crypto) {
    this.#file = path.join(dataDir, 'secrets.vault');
    this.#crypto = crypto;
  }
  async ready() {
    if (!this.#crypto?.isAsyncEncryptionAvailable || !(await this.#crypto.isAsyncEncryptionAvailable()) ||
        this.#crypto.getSelectedStorageBackend?.() === 'basic_text') throw fault('SECURE_STORAGE_UNAVAILABLE');
  }
  #run(operation) {
    const next = this.#pending.then(operation);
    this.#pending = next.catch(() => {});
    return next;
  }
  async #read() {
    await this.ready();
    if (!fs.existsSync(this.#file)) return {};
    try {
      const { result } = await this.#crypto.decryptStringAsync(fs.readFileSync(this.#file));
      const value = JSON.parse(result);
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !validKey(k))) throw Error();
      return value;
    } catch { throw fault('VAULT_CORRUPT'); }
  }
  async #write(value) {
    await this.ready();
    const bytes = await this.#crypto.encryptStringAsync(JSON.stringify(value));
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    const temporary = this.#file + '.' + randomUUID() + '.tmp';
    try {
      const fd = fs.openSync(temporary, 'wx', 0o600);
      try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(temporary, this.#file);
    } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  }
  #check(key) { if (!validKey(key)) throw fault('VAULT_KEY_INVALID'); }
  get(key) {
    this.#check(key);
    return this.#run(async () => { const rows = await this.#read(); return Object.hasOwn(rows, key) ? rows[key] : null; });
  }
  set(key, value) {
    this.#check(key);
    const encoded = JSON.stringify(value);
    if (encoded === undefined) throw fault('VAULT_VALUE_INVALID');
    const copy = JSON.parse(encoded);
    return this.#run(async () => { const rows = await this.#read(); rows[key] = copy; await this.#write(rows); return { ok: true }; });
  }
  delete(key) {
    this.#check(key);
    return this.#run(async () => { const rows = await this.#read(); const found = Object.hasOwn(rows, key);
      if (found) { delete rows[key]; await this.#write(rows); } return found; });
  }
  has(key) { this.#check(key); return this.#run(async () => Object.hasOwn(await this.#read(), key)); }
  listKeys(prefix = '') {
    if (typeof prefix !== 'string' || prefix.includes('..') || /[^a-zA-Z0-9_./-]/.test(prefix)) throw fault('VAULT_KEY_INVALID');
    return this.#run(async () => Object.keys(await this.#read()).filter(k => k.startsWith(prefix)).sort());
  }
  toJSON() { return { secure_storage: 'redacted' }; }
  [inspect.custom]() { return this.toJSON(); }
}
