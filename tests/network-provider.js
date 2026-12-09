import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ByoProxyProvider, NetworkProviderRegistry, createMcpNetworkProvider, parseFormattedProxyLine, expiryStatus, detectProxyCollisions } from '../src/network-provider.js';
import { ProfileStore } from '../src/profiles.js';
const fixture = t => { const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'va-proxy-pool-')); t.after(() => fs.rmSync(directory, { recursive: true, force: true })); const secrets = new Map();
  return { directory, secrets, vault: { get: async key => structuredClone(secrets.get(key)), set: async (key, value) => secrets.set(key, structuredClone(value)), delete: async key => secrets.delete(key) } }; };

test('Proxy pool CRUD and atomic metadata persistence never contain credentials', async t => {
  const { directory, secrets, vault } = fixture(t), pool = new ByoProxyProvider(directory, { secretVault: vault });
  const row = await pool.add({ proxy_rules: 'socks5://127.0.0.1:1080', label: 'Local', username: 'private-user', password: 'private-password', fail_closed: true });
  assert.equal(row.has_credential, true); assert.equal(secrets.get('proxy-pool/' + row.id).password, 'private-password');
  const data = fs.readFileSync(pool.file, 'utf8'); assert(!/private-user|private-password/.test(data)); assert(!JSON.stringify(pool.listEndpoints()).includes('password'));
  await pool.update(row.id, { country: 'US', tags: ['office'] }); assert.equal(new ByoProxyProvider(directory).resolveEndpoint(row.id).country, 'US');
  const registry = new NetworkProviderRegistry(); registry.register(pool); assert.equal(registry.list()[0].id, 'byo-proxy'); assert.equal(registry.resolveEndpoint('byo-proxy', row.id).id, row.id);
  await pool.remove(row.id); assert.equal(pool.listEndpoints().length, 0); assert.equal(secrets.size, 0);
});

test('Batch import rejects embedded credentials, control characters and unsafe protocols without partial writes', async t => {
  const { directory } = fixture(t), pool = new ByoProxyProvider(directory);
  for (const value of ['http://user:pass@host:80', 'ftp://host:21', 'http://host:80\x00', 'http://host:80\t']) await assert.rejects(() => pool.importBatch(['http://127.0.0.1:8080', value]));
  assert.equal(pool.listEndpoints().length, 0);
  const rows = await pool.importBatch('http://127.0.0.1:8080\r\nhttps://127.0.0.1:8443\nsocks5://127.0.0.1:1080'); assert.equal(rows.length, 3);
  await pool.importBatch(Array.from({ length: 497 }, (_, i) => 'http://127.0.0.1:' + (10000 + i))); assert.equal(pool.listEndpoints().length, 500);
  await assert.rejects(() => pool.add({ proxy_rules: 'http://127.0.0.1:8081' }), { code: 'PROXY_POOL_LIMIT' });
});

test('Binding safely copies the credential to the exact Profile scope and resets runtime authentication', async t => {
  const { directory, secrets, vault } = fixture(t), store = new ProfileStore(directory), pool = new ByoProxyProvider(directory, { secretVault: vault });
  store.create({ id: 'other-profile', name: 'Other' }); const calls = [];
  const endpoint = await pool.add({ proxy_rules: 'http://127.0.0.1:8080', username: 'user', password: 'secret', fail_closed: true });
  await pool.bindToProfile({ endpointId: endpoint.id, profileId: 'other-profile', profileStore: store, envRuntime: { resetProxyAuth: async id => calls.push(id), applyProxy: async p => calls.push(p.id) } });
  assert.deepEqual(secrets.get('proxy/other-profile'), { username: 'user', password: 'secret' }); assert(!secrets.has('proxy/default'));
  const profile = store.require('other-profile'); assert.equal(profile.network.endpoint_ref, endpoint.id); assert.equal(profile.network.credential_ref, 'vault://proxy/other-profile'); assert.equal(profile.network.fail_closed, true); assert.deepEqual(calls, ['other-profile', 'other-profile']);
});

test('Health data is sanitized and external MCP providers validate endpoints before exposing them', async t => {
  const { directory } = fixture(t), pool = new ByoProxyProvider(directory, { probeFn: async () => ({ ok: true, country: 'US', latency_ms: 4, password: 'never-return' }) });
  const row = await pool.add({ proxy_rules: 'https://127.0.0.1:8443' }); assert.equal((await pool.checkHealth(row.id)).ok, true); assert(!JSON.stringify(pool.listEndpoints()).includes('never-return'));
  const calls = [], adapter = createMcpNetworkProvider({ moduleId: 'generic-provider', profileId: 'other-profile', moduleHost: {
    getModule: () => ({ name: 'External' }), callModuleTool: async args => { calls.push(args); return { structuredContent: args.toolName === 'list_endpoints' ? { endpoints: [{ id: 'endpoint-one', proxy_rules: 'socks5://127.0.0.1:1080', password: 'hidden' }] } : { id: 'endpoint-one', proxy_rules: 'http://u:p@host:80' } }; },
  } });
  assert.equal((await adapter.listEndpoints()).length, 1); assert.equal(calls[0].profileId, 'other-profile');
  assert(!JSON.stringify(await adapter.listEndpoints()).includes('hidden')); await assert.rejects(() => adapter.resolveEndpoint('endpoint-one'));
});


test('Formatted import accepts five endpoint forms, IPv6 and percent encoded credentials without persistence or response reflection', async t => {
  const {directory,secrets,vault}=fixture(t),pool=new ByoProxyProvider(directory,{secretVault:vault});
  const password='private-'+crypto.randomUUID();
  const result=await pool.importFormattedBatch(`# comment\n\nhost.example:8080\nhttps://secure.example:443\nhost.example:8081:operator:${password}\nsocks5h://operator:${password}@proxy.example:1080\noperator:${password}@[::1]:8082\n[2001:db8::1]:8083`);
  assert.equal(result.imported_count,6);assert.equal(result.with_credentials_count,3);assert.equal(secrets.size,3);
  assert(!JSON.stringify(result).includes(password));assert(!JSON.stringify(result).includes('operator'));assert(!fs.readFileSync(pool.file,'utf8').includes(password));
  assert.equal(parseFormattedProxyLine('http://u%3A1:p%40ss@host.example:80').credential.username,'u:1');
  assert.equal(parseFormattedProxyLine('[::1]:8080:u:p').proxy_rules,'http://[::1]:8080');
  const loaded=new ByoProxyProvider(directory);assert.equal(loaded.listEndpoints()[0].ip_type,'unknown');
});
test('Formatted batch validates all rows before writes and rolls back vault failures with sanitized errors', async t => {
  const {directory,secrets,vault}=fixture(t),pool=new ByoProxyProvider(directory,{secretVault:vault});
  for(const bad of ['host:0:u:private','host:65536:u:private','http://u:%00private@host:80','ftp://u:private@host:21','[::1:80:u:private','[host]:80:u:private','bad_host:80:u:private']) {
    await assert.rejects(()=>pool.importFormattedBatch('good.example:80:u:private\n'+bad),e=>e.code==='PROXY_POOL_FORMAT_INVALID'&&!e.message.includes('private')); assert.equal(secrets.size,0);
  }
  let count=0;vault.set=async(key,value)=>{secrets.set(key,value);if(++count===2)throw Error('private raw input must never escape');};
  await assert.rejects(()=>pool.importFormattedBatch('one.example:80:u:private\ntwo.example:80:u:private'),{code:'PROXY_POOL_IMPORT_FAILED'});assert.equal(secrets.size,0);assert.equal(pool.listEndpoints().length,0);
  await assert.rejects(()=>new ByoProxyProvider(directory).importFormattedBatch('host:80:u:private'),{code:'PROXY_POOL_CREDENTIAL_UNAVAILABLE'});
  await assert.rejects(()=>pool.importFormattedBatch(Array.from({length:501},()=> 'host:80').join('\n')),{code:'PROXY_POOL_LIMIT'});
});

test('Formatted imports serialize concurrent commits and roll back every new secret on failed metadata replacement', async t => {
  const {directory,vault,secrets}=fixture(t),pool=new ByoProxyProvider(directory,{secretVault:vault});
  const [first,second]=await Promise.all([pool.importFormattedBatch('first.example:80:u:private'),pool.importFormattedBatch('second.example:80:u:private')]);
  assert.equal(pool.listEndpoints().length,2);assert.notEqual(first.endpoints[0].id,second.endpoints[0].id);
  const before=fs.readFileSync(pool.file,'utf8'),save=pool.save;
  pool.save=()=>{throw Error('private input must not be reflected');};
  await assert.rejects(()=>pool.importFormattedBatch('third.example:80:u:private'),{code:'PROXY_POOL_IMPORT_FAILED'});
  assert.equal(secrets.size,2);assert.equal(fs.readFileSync(pool.file,'utf8'),before);assert.equal(pool.listEndpoints().length,2);pool.save=save;
});
test('Metadata expiry, sanitization and successful health IP persist across reloads', async t => {
  const {directory}=fixture(t),pool=new ByoProxyProvider(directory,{probeFn:async()=>({ok:true,ip:'203.0.113.1'})});
  const now=Date.parse('2030-01-01T00:00:00Z');
  for(const [date,status] of [[null,'none'],['2029-12-31T00:00:00Z','expired'],['2030-01-08T00:00:00Z','expiring_soon'],['2030-01-09T00:00:00Z','ok']])assert.equal(expiryStatus(date,now).status,status);
  const r=await pool.add({proxy_rules:'host:80',expires_at:'2030-01-09T00:00:00Z',ip_type:'isp',notes:'note\x00'+'.'.repeat(250)});
  assert.equal(r.notes.length,200);assert(!r.notes.includes('\x00'));await pool.checkHealth(r.id);assert.equal(new ByoProxyProvider(directory).resolveEndpoint(r.id).last_ip,'203.0.113.1');
});
test('All three collision dimensions are detected and default binding rejects shared endpoints before copying secrets', async t => {
  const {directory,vault,secrets}=fixture(t),store=new ProfileStore(directory),pool=new ByoProxyProvider(directory,{secretVault:vault});
  store.create({id:'alpha',name:'Alpha'});store.create({id:'beta',name:'Beta'});
  const r=await pool.add({proxy_rules:'HTTP://HOST.example:8080',username:'u',password:'private'});
  await pool.bindToProfile({endpointId:r.id,profileId:'alpha',profileStore:store});
  await assert.rejects(()=>pool.bindToProfile({endpointId:r.id,profileId:'beta',profileStore:store}),e=>e.code==='PROXY_COLLISION_DETECTED'&&e.conflicts.length===2);
  assert(!secrets.has('proxy/beta'));await pool.bindToProfile({endpointId:r.id,profileId:'beta',profileStore:store,allowCollision:true});
  const ps=store.list();for(const p of ps.filter(p=>p.id!=='default'))p.egress_last_check={ip:'2001:db8::1'};
  const c=detectProxyCollisions(ps,pool.listEndpoints());assert.equal(c.groups.length,3);assert.equal(c.by_profile.alpha.length,3);
  ps[2].network.endpoint_ref='different';ps[2].network.proxy_rules='http://host.EXAMPLE:8080';assert(detectProxyCollisions(ps).by_profile.alpha.some(c=>c.kind==='proxy_endpoint'));
  ps[2].id='constructor';assert(detectProxyCollisions(ps).by_profile.constructor.some(c=>c.kind==='proxy_endpoint'));
});
