import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { inspect } from 'node:util';
import { SecretVault } from '../src/secret-vault.js';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'va-vault-unit-'));
  t.after(() => { assert.equal(path.dirname(dir), os.tmpdir()); fs.rmSync(dir, { recursive: true, force: true }); });
  const key = crypto.randomBytes(32);
  const secure = { isAsyncEncryptionAvailable: async () => true, getSelectedStorageBackend: () => 'secure',
    encryptStringAsync: async text => { const iv = crypto.randomBytes(12); const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const bytes = Buffer.concat([cipher.update(text), cipher.final()]); return Buffer.concat([iv, cipher.getAuthTag(), bytes]); },
    decryptStringAsync: async bytes => { const decipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0,12));
      decipher.setAuthTag(bytes.subarray(12,28)); return { result: Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString() }; } };
  return { dir, secure, vault: new SecretVault(dir, secure) };
}
test('Vault encrypts, reloads, deletes and lists names only; concurrent writes retain both values', async t => {
  const {dir,secure,vault} = fixture(t);
  await Promise.all([vault.set('proxy/alpha',{username:'user-alpha',password:'private-alpha-password'}),vault.set('module/notes/token','private-token')]);
  assert.deepEqual(await vault.listKeys('proxy/'), ['proxy/alpha']);
  assert(await vault.has('module/notes/token'));
  assert.equal((await new SecretVault(dir,secure).get('proxy/alpha')).password,'private-alpha-password');
  assert(!fs.readFileSync(path.join(dir,'secrets.vault')).includes(Buffer.from('private-alpha')));
  assert(!JSON.stringify(vault).includes('private')); assert(!inspect(vault).includes('private'));
  assert(await vault.delete('proxy/alpha')); assert.equal(await vault.get('proxy/alpha'),null);
  assert.equal(await vault.delete('proxy/alpha'),false);
  assert.deepEqual(fs.readdirSync(dir),['secrets.vault']);
  if(process.platform!=='win32')assert.equal(fs.statSync(path.join(dir,'secrets.vault')).mode & 0o777,0o600);
});
test('Vault rejects unsafe namespaces and never falls back to plaintext storage', async t => {
  const {dir,secure,vault} = fixture(t);
  for(const key of ['x/a','proxy/../x','proxy/a/../../x','proxy/a\n','/proxy/alpha','proxy/a/b/c/d'])assert.throws(()=>vault.get(key));
  for(const replacement of [{isAsyncEncryptionAvailable:async()=>false},{getSelectedStorageBackend:()=> 'basic_text'}]) {
    await assert.rejects(()=>new SecretVault(dir,{...secure,...replacement}).set('proxy/alpha','private'),{code:'SECURE_STORAGE_UNAVAILABLE'});
  }
  assert.equal(fs.existsSync(path.join(dir,'secrets.vault')),false);
});
test('Corrupt vault and failed atomic replacement preserve the original file and clean temporary files', async t => {
  const {dir,vault} = fixture(t); await vault.set('proxy/alpha','original');
  const file=path.join(dir,'secrets.vault'), original=fs.readFileSync(file), rename=fs.renameSync;
  try { fs.renameSync=()=>{throw Error('injected atomic failure');}; await assert.rejects(()=>vault.set('proxy/alpha','changed')); }
  finally {fs.renameSync=rename;}
  assert.deepEqual(fs.readFileSync(file),original);assert.deepEqual(fs.readdirSync(dir),['secrets.vault']);
  fs.writeFileSync(file,'corrupt');await assert.rejects(()=>vault.set('proxy/alpha','changed'),{code:'VAULT_CORRUPT'});
  assert.equal(fs.readFileSync(file,'utf8'),'corrupt');
});
