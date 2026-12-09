import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ProfileStore,DEFAULT_PARTITION} from '../src/profiles.js';
import {AgentSecretPermissions} from '../src/agent-permissions.js';
function fixture(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'va-profile-unit-'));t.after(()=>{assert.equal(path.dirname(dir),os.tmpdir());fs.rmSync(dir,{recursive:true,force:true});});return dir;}
test('Profile default imports legacy proxy once and preserves original file and partition',t=>{
  const dir=fixture(t),file=path.join(dir,'network-proxy.json'), legacy=JSON.stringify({mode:'fixed_servers',proxy_rules:'socks5h://127.0.0.1:1080'});fs.writeFileSync(file,legacy);
  const store=new ProfileStore(dir);assert.equal(store.require('default').partition,DEFAULT_PARTITION);
  assert.equal(store.require('default').network.proxy_rules,'socks5://127.0.0.1:1080');assert.equal(fs.readFileSync(file,'utf8'),legacy);
  assert.equal(store.require('default').policy.max_auto_tier,'commit');assert.equal(store.require('default').policy.allow_remote_relay,true);
  store.update('default',{network:{mode:'direct'}});assert.equal(new ProfileStore(dir).require('default').network.mode,'direct');
  assert.throws(()=>store.remove('default'),{code:'PROFILE_DEFAULT_PROTECTED'});
});
test('Profile CRUD validates identity/environment, isolates cloned state and merges nested updates',t=>{
  const dir=fixture(t),store=new ProfileStore(dir);
  const p=store.create({id:'alpha',name:'Alpha',kind:'notes.workspace',meta:{context:'local'}});
  assert.equal(p.partition,'persist:profile_alpha');assert.equal(p.policy.max_auto_tier,'draft');
  store.update('alpha',{env:{locale:'en-US'},policy:{allow_remote_relay:true}});
  assert.equal(store.require('alpha').env.timezone,'auto');assert.equal(store.require('alpha').policy.default_mode,'ask_commit');
  assert.equal(store.require('alpha').policy.max_auto_tier,'draft');
  const copy=store.list();copy[1].name='changed';assert.equal(store.get('alpha').name,'Alpha');assert.equal(store.describe('alpha').meta,undefined);
  for(const input of [{id:'../bad'},{id:'a'},{id:'default'},{id:'bad',partition:'persist:other'},{id:'bad',env:{timezone:'bad/timezone'}},{id:'bad',network:{mode:'fixed_servers',proxy_rules:'http://user:pass@proxy:80'}}])assert.throws(()=>store.create(input));
  assert.throws(()=>store.update('alpha',{partition:'elsewhere'}));assert.throws(()=>store.require('missing'),{code:'PROFILE_NOT_FOUND'});
  assert(store.remove('alpha'));assert.equal(new ProfileStore(dir).list().length,1);
});
test('Profile drift is detected and corrupt stores are never silently overwritten',t=>{
  const dir=fixture(t),store=new ProfileStore(dir),base={checked_at:new Date().toISOString(),ok:true,ip:'203.0.113.1',country:'US',timezone:'America/New_York',asn:'AS123',latency_ms:10,error:null,drifted:false};
  assert.equal(store.recordEgress('default',base).drifted,false);assert.equal(store.recordEgress('default',{...base,ip:'203.0.113.2'}).drifted,true);
  fs.writeFileSync(store.file,'bad');assert.throws(()=>new ProfileStore(dir),{code:'PROFILE_STORE_INVALID'});assert.equal(fs.readFileSync(store.file,'utf8'),'bad');
});
test('Legacy secret site grants migrate to default and temporary/persistent grants never cross profiles',async t=>{
  const dir=fixture(t),origin='https://example.com';fs.writeFileSync(path.join(dir,'agent-permissions.json'),JSON.stringify({version:1,mode:'allow_trusted',sites:{[origin]:['clipboard_read']}}));
  const permissions=new AgentSecretPermissions(dir);
  assert(permissions.hasSiteGrant(origin,'clipboard_read'));assert(!permissions.hasSiteGrant(origin,'clipboard_read','alpha'));
  permissions.setMode('ask');permissions.grantTemporary(origin,['protected_field_read'],600000,'alpha');
  assert.equal(permissions.getTempGrant(origin,'protected_field_read'),null);assert(permissions.getTempGrant(origin,'protected_field_read','alpha'));
  await assert.rejects(()=>permissions.authorize({profileId:'beta',origin,scope:'clipboard_read',promptFn:async()=> 'deny'}),{code:'SECRET_PERMISSION_DENIED'});
  permissions.setSiteScope(origin,'clipboard_read',true,'alpha');const reloaded=new AgentSecretPermissions(dir);assert(reloaded.hasSiteGrant(origin,'clipboard_read','alpha'));assert(reloaded.hasSiteGrant(origin,'clipboard_read','default'));
  reloaded.revokeProfile('alpha');assert(!reloaded.hasSiteGrant(origin,'clipboard_read','alpha'));assert(reloaded.hasSiteGrant(origin,'clipboard_read','default'));
});


test('Baseline survives failed probes and repeated drift; acknowledge resets only the selected profile', t=>{
  const store=new ProfileStore(fixture(t)),base={checked_at:new Date().toISOString(),ok:true,ip:'203.0.113.1',country:'US',timezone:'America/New_York',asn:null,latency_ms:1,error:null,drifted:false};
  store.create({id:'alpha',network:{pause_on_ip_drift:true,expected_country:'US'}});store.create({id:'beta'});
  store.recordEgress('alpha',base);assert.equal(store.require('alpha').network.baseline_ip,base.ip);
  store.recordEgress('alpha',{...base,ok:false,ip:null,error:'EGRESS_TIMEOUT'});
  store.recordEgress('alpha',{...base,ip:'203.0.113.2'});assert.equal(store.require('alpha').network.drift_reason,'ip_changed');assert.equal(store.require('alpha').network.drift_paused,true);
  assert.equal(store.require('beta').network.drift_paused,false);assert.equal(store.recordEgress('alpha',{...base,ip:'203.0.113.2'}).drifted,true);
  store.acknowledgeDrift('alpha');assert.equal(store.require('alpha').network.baseline_ip,'203.0.113.2');assert.equal(store.require('alpha').network.drift_paused,false);
  assert.equal(store.recordEgress('alpha',{...base,ip:'203.0.113.2'}).drifted,false);
  assert.equal(store.recordEgress('alpha',{...base,ip:'203.0.113.2',country:'GB'}).country_mismatch,true);assert.equal(store.require('alpha').network.drift_reason,'country_mismatch');
});
test('Optional L2 fields validate ranges, persist and default compatibly for old profiles',t=>{
  const dir=fixture(t),store=new ProfileStore(dir);assert.equal(store.require('default').network.pause_on_ip_drift,false);assert.equal(store.require('default').env.geolocation_mode,'off');
  store.update('default',{env:{geolocation_mode:'manual',latitude:40,longitude:-74,color_scheme:'dark',dpr:1.25}});
  assert.equal(new ProfileStore(dir).require('default').env.dpr,1.25);
  for(const env of [{latitude:91},{longitude:-181},{dpr:3},{color_scheme:'invalid'}])assert.throws(()=>store.update('default',{env}));
  assert.throws(()=>store.update('default',{network:{expected_country:'usa'}}));
});
