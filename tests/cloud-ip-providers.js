import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseHTML } from 'linkedom';
import { signTc3Request } from '../modules/ip-providers/tencent-lighthouse/provider.js';
import { signAcs3Request, percentEncode } from '../modules/ip-providers/aliyun-swas/provider.js';
import { validateCidr, generateProxyCredentials, buildBootstrapScript } from '../modules/ip-providers/cloud-bootstrap.js';
import { IpProviderRuntime, ProxyCooldownStore } from '../src/ip-provider-runtime.js';
import { ByoProxyProvider } from '../src/network-provider.js';
import { ProfileStore } from '../src/profiles.js';
import { SecretVault } from '../src/secret-vault.js';
import { ReceiptStore } from '../src/receipt-store.js';
import { createProvider } from '../modules/ip-providers/generic-http/provider.js';
import { cloudMock } from './fixtures/cloud-providers.js';
import { storeWords, whiteLabel, providerName } from '../src/ui/profile-storefront.js';
import { parseModuleManifest } from '../src/module-schema.js';

function fixture(t,id) {
  const mock=cloudMock(id),dir=fs.mkdtempSync(path.join(os.tmpdir(),'va-cloud-unit-'));t.after(()=>{assert.equal(path.dirname(dir),os.tmpdir());fs.rmSync(dir,{recursive:true,force:true});});
  const key=crypto.randomBytes(32),secure={isAsyncEncryptionAvailable:async()=>true,getSelectedStorageBackend:()=> 'secure',
    encryptStringAsync:async text=>{const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv),data=Buffer.concat([cipher.update(text),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),data]);},
    decryptStringAsync:async bytes=>{const cipher=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));cipher.setAuthTag(bytes.subarray(12,28));return {result:Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString()};}};
  const vault=new SecretVault(dir,secure),profiles=new ProfileStore(dir),pool=new ByoProxyProvider(dir,{secretVault:vault}),cooldown=new ProxyCooldownStore(dir),receipts=new ReceiptStore(dir),applies=[];
  profiles.create({id:'alpha',name:'US A'});profiles.recordEgress('default',{ok:true,ip:'203.0.113.9',country:'US',checked_at:new Date().toISOString(),timezone:'America/New_York',asn:null,latency_ms:1,error:null});
  const runtime=new IpProviderRuntime({dataDir:dir,secretVault:vault,proxyPool:pool,profileStore:profiles,cooldownStore:cooldown,receiptStore:receipts,envRuntime:{applyProxy:async p=>applies.push(p),resetProxyAuth:async()=>{}},fetchImpl:mock.fetchImpl});
  return {...mock,dir,vault,profiles,pool,cooldown,receipts,runtime,applies};
}
test('TC3 deterministic signature matches an independently generated Python HMAC vector',()=>{
  const r=signTc3Request({secretId:'test-id',secretKey:'test-secret',service:'lighthouse',host:'lighthouse.tencentcloudapi.com',action:'DescribeBundles',version:'2020-03-24',region:'na-siliconvalley',payload:{Limit:20},timestamp:1551113065});
  assert.equal(r.signature,'22af291b5cbb8758f6ef955a6945b12bfe2c21b77a6c2e97ff4ef9934d33a434');assert.match(r.canonicalRequest,/x-tc-action:describebundles\n\ncontent-type;host;x-tc-action/);assert.match(r.headers.Authorization,/Credential=test-id\/2019-02-25\/lighthouse\/tc3_request/);assert.equal(r.headers['X-TC-Version'],'2020-03-24');assert.equal(r.headers['X-TC-Timestamp'],'1551113065');
});
test('ACS3 independent deterministic vector covers sorted RFC3986 query and hashed body headers',()=>{
  const r=signAcs3Request({accessKeyId:'test-id',accessKeySecret:'test-secret',host:'swas.us-west-1.aliyuncs.com',action:'ListPlans',query:{Z:'last',A:"!'()* space"},isoDate:'2026-12-09T00:00:00Z',nonce:'test-nonce'});
  assert.equal(r.signature,'222c9ebdf4730ff3333324344a4ec757a2eff5d8c0d9b5169f2da72ad6dad9b8');assert.equal(r.canonicalQuery,'A=%21%27%28%29%2A%20space&Z=last');assert.equal(percentEncode('a/b'),'a%2Fb');assert.equal(r.headers['x-acs-content-sha256'],crypto.createHash('sha256').update('').digest('hex'));
  for(const key of ['AccessKeyId','Signature','password','token'])assert.throws(()=>signAcs3Request({query:{[key]:'x'}}),{code:'PROVIDER_QUERY_CREDENTIAL_FORBIDDEN'});
});
test('Bootstrap strictly validates all interpolations; random credentials and hardening cover both protocols',()=>{
  for(let i=0;i<32;i++){const c=generateProxyCredentials();assert(c.port>=20000&&c.port<60000);assert.match(c.username,/^vmproxy_[a-f0-9]{8}$/);assert.match(c.password,/^[A-Za-z0-9]{24}$/);}
  assert.equal(validateCidr('203.0.113.9'),'203.0.113.9/32');assert.equal(validateCidr('0.0.0.0/0'),'0.0.0.0/0');
  for(const cidr of ['1.2.3.256','01.2.3.4','1.2.3.4/33','1.2.3.4/01','1.2.3.4 ','1.2.3.4\n','1.2.3.4;id','$(id)','`id`',"'1.2.3.4'",'::1'])assert.throws(()=>validateCidr(cidr),{code:'PROVIDER_CIDR_INVALID'});
  const args={...generateProxyCredentials(),allowCidr:'203.0.113.9'};
  for(const patch of [{proto:'socks5;id'},{port:80},{port:60000},{port:'30000'},{username:'$(id)'},{password:'x\n'.repeat(12)}])assert.throws(()=>buildBootstrapScript({...args,...patch}));
  const socks=buildBootstrapScript(args),http=buildBootstrapScript({...args,proto:'http'});
  for(const s of [socks,http]){assert(s.includes('100.64.0.0/10'));assert(s.includes('169.254.0.0/16'));assert(!/echo[^\n]*password/.test(s));assert(!s.includes('set -x'));}
  for(const fragment of ['logoutput: syslog','--system --no-create-home --shell /usr/sbin/nologin','command: connect protocol: tcp','danted -V','# VAMOON_CLIENT_ALLOW'])assert(socks.includes(fragment));
  for(const fragment of ['htpasswd -bcB','via off','forwarded_for delete','follow_x_forwarded_for deny all','http_access deny blocked_targets','squid -k parse','fc00::/7','access_log none'])assert(http.includes(fragment));
});
for(const id of ['tencent-lighthouse','aliyun-swas']) {
  test(id+' offline catalog, signed purchase, vault provisioning, binding, safety and no secret reflection',async t=>{
    const f=fixture(t,id),apiKey=crypto.randomBytes(20).toString('hex'),apiSecret=crypto.randomBytes(20).toString('hex');
    assert.equal((await f.runtime.listCatalog(id,{country:'US'})).live,false);assert.equal(f.calls.length,0);
    parseModuleManifest(JSON.parse(fs.readFileSync(new URL('../modules/ip-providers/'+id+'/vamoon-module.json',import.meta.url))));
    await f.runtime.saveApiKey(id,{apiKey,apiSecret});const opts={region:f.region,country:'US'},cat=await f.runtime.listCatalog(id,opts);assert.equal(cat.live,true);assert.equal(cat.blueprint_id,'ubuntu-fixture');assert.equal(cat.plans[0].cpu,2);
    assert.equal((await f.runtime.listCloudInstances(id,opts)).instances[0].instance_id,f.instanceId);
    const params={...opts,bundle_id:cat.plans[0].id,blueprint_id:cat.blueprint_id,period:1,quantity:1,duration_days:30};
    const quote=await f.runtime.quoteOrder(id,{action:'acquire',params});assert.equal(quote.amount,4);assert.equal(quote.currency,'USD');assert(!f.calls.some(c=>c.action==='CreateInstances'));
    await assert.rejects(()=>f.runtime.executePaidOrder({quoteId:quote.quote_id,quoteHash:quote.quote_hash,confirmed:true,remote:true}),{code:'PROVIDER_PAYMENT_APPROVAL_REQUIRED'});
    const paid=await f.runtime.executePaidOrder({quoteId:quote.quote_id,quoteHash:quote.quote_hash,confirmed:true});assert.deepEqual(paid.instance_ids,[f.instanceId]);
    const create=f.calls.find(c=>c.action==='CreateInstances').params;
    if(id==='tencent-lighthouse'){assert.equal(create.InstanceChargePrepaid.RenewFlag,'NOTIFY_AND_MANUAL_RENEW');assert.equal(create.DryRun,false);}else {assert.equal(create.AutoRenew,'false');assert.equal(create.ChargeType,'PrePaid');assert(create.ClientToken);}
    await assert.rejects(()=>f.runtime.executePaidOrder({quoteId:quote.quote_id,quoteHash:quote.quote_hash,confirmed:true}),{code:'PROVIDER_QUOTE_INVALID'});
    await assert.rejects(()=>f.runtime.provisionCloudInstance(id,{instanceId:f.instanceId,...opts,remote:true}),{code:'PROVIDER_PAYMENT_APPROVAL_REQUIRED'});
    await assert.rejects(()=>f.runtime.provisionCloudInstance(id,{instanceId:f.instanceId,...opts,actor:'agent'}),{code:'PROVIDER_PAYMENT_APPROVAL_REQUIRED'});
    const result=await f.runtime.provisionCloudInstance(id,{instanceId:f.instanceId,...opts,autoBindProfileId:'alpha'});assert.equal(result.ok,true);assert.equal(result.bound_profile_id,'alpha');assert.equal(result.safety_applied,true);
    const endpoint=f.pool.resolveEndpoint(result.endpoint_id),secret=await f.vault.get('proxy-pool/'+endpoint.id);assert.match(secret.password,/^[A-Za-z0-9]{24}$/);assert.equal((await f.vault.get('proxy/alpha')).password,secret.password);
    const p=f.profiles.require('alpha');assert.equal(p.network.fail_closed,true);assert.equal(p.network.expected_country,'US');assert.equal(p.network.pause_on_ip_drift,true);assert.equal(p.env.webrtc_policy,'disable_non_proxied_udp');assert.equal(p.env.timezone,'auto');assert(f.applies.length>=2);
    const fw=f.calls.find(c=>c.action==='CreateFirewallRules').params;assert(JSON.stringify(fw).includes('203.0.113.9/32'));
    const run=f.calls.find(c=>c.action==='RunCommand');assert(!run.url.includes(secret.password));assert(!run.url.includes('CommandContent'));
    await f.runtime.syncEndpoints(id);assert.equal(f.pool.resolveEndpoint(endpoint.id).provider_status,'active');assert.equal((await f.runtime.listCloudInstances(id,opts)).instances[0].provisioned_endpoint_id,endpoint.id);
    await assert.rejects(()=>f.runtime.provisionCloudInstance(id,{instanceId:f.instanceId,...opts}),{code:'PROVIDER_INSTANCE_ALREADY_PROVISIONED'});
    const publicText=JSON.stringify([result,paid,await f.runtime.list(),f.receipts.values(),f.pool.listEndpoints()]);for(const s of [apiKey,apiSecret,secret.username,secret.password]){assert(!publicText.includes(s));for(const name of fs.readdirSync(f.dir))if(fs.statSync(path.join(f.dir,name)).isFile())assert(!fs.readFileSync(path.join(f.dir,name)).includes(Buffer.from(s)),name);}
    assert(f.receipts.values().some(r=>r.tool==='ip-provider-provision-instance'&&r.status==='completed'));
  });
  test(id+' refuses missing quote currency, unsupported regions, missing source IP and stopped instances before mutation',async t=>{
    const f=fixture(t,id);await f.runtime.saveApiKey(id,{apiKey:'fixture-id-value',apiSecret:'fixture-secret-value'});f.state.currency=null;
    await assert.rejects(()=>f.runtime.quoteOrder(id,{action:'acquire',params:{region:f.region,bundle_id:'bundle-fixture',blueprint_id:'ubuntu-fixture'}}),{code:'PROVIDER_RESPONSE_INVALID'});
    await assert.rejects(()=>f.runtime.listCloudInstances(id,{region:'us-west-1.evil.com'}),{code:'PROVIDER_REGION_INVALID'});
    f.profiles.rows.get('default').egress_last_check=null;
    await assert.rejects(()=>f.runtime.provisionCloudInstance(id,{instanceId:f.instanceId,region:f.region}),{code:'PROVIDER_CIDR_REQUIRED'});
    f.state.running=false;await assert.rejects(()=>f.runtime.provisionCloudInstance(id,{instanceId:f.instanceId,region:f.region,allowCidr:'203.0.113.9'}),{code:'PROVIDER_INSTANCE_NOT_RUNNING'});assert(!f.calls.some(c=>c.action==='RunCommand'||c.action==='CreateFirewallRules'));
    f.state.running=true;f.state.failed=true;await assert.rejects(()=>f.runtime.provisionCloudInstance(id,{instanceId:f.instanceId,region:f.region,allowAnyIp:true}),{code:'PROVIDER_PROVISION_FAILED'});assert.equal(f.pool.listEndpoints().length,0);const n=f.calls.length;
    assert(f.receipts.values().some(r=>r.status==='unknown'&&r.invocation_id==='inv-fixture'));
    await assert.rejects(()=>f.runtime.provisionCloudInstance(id,{instanceId:f.instanceId,region:f.region,allowAnyIp:true}),{code:'PROVIDER_PROVISION_FAILED'});assert.equal(f.calls.length,n);
    await assert.rejects(()=>f.runtime.provisionCloudInstance(id,{instanceId:f.instanceId,country:'US',allowAnyIp:true}),{code:'PROVIDER_PROVISION_FAILED'});assert.equal(f.calls.length,n,'omitting the default region cannot replay an unknown deployment');
  });
}
test('TAT eventual task discovery polls without resubmitting RunCommand and journals its invocation immediately',async t=>{
  const f=fixture(t,'tencent-lighthouse');f.state.pending=1;await f.runtime.saveApiKey('tencent-lighthouse',{apiKey:'fixture-pending-id',apiSecret:'fixture-pending-secret'});
  const r=await f.runtime.provisionCloudInstance('tencent-lighthouse',{instanceId:f.instanceId,region:f.region,allowCidr:'203.0.113.9/32'});assert.equal(r.ok,true);
  assert.equal(f.calls.filter(c=>c.action==='RunCommand').length,1);assert.equal(f.calls.filter(c=>c.action==='DescribeInvocationTasks').length,2);assert(f.receipts.values().some(r=>r.invocation_id==='inv-fixture'&&r.status==='completed'));
});
test('Unknown IP types normalize safely, including static residential',async()=>{
  for(const [type,want] of [['static_residential','residential'],['future_type','unknown']]){const adapter=createProvider({config:{base_url:'https://api.example'},credentials:{apiKey:'fixture'},fetch:async()=>({data:{items:[{id:'one',host:'proxy.example',port:1080,ip_type:type}]}})});assert.equal((await adapter.listEndpoints())[0].ip_type,want);}
});
test('Immediate paid delivery binds once with safety; binding conflicts retain completed order and saved endpoint',async t=>{
  const f=fixture(t,'generic-http');await f.runtime.configure('generic-http',{base_url:'https://api.example'});await f.runtime.saveApiKey('generic-http',{apiKey:'generic-fixture-key'});
  f.profiles.create({id:'beta',name:'Beta'});let charges=0;
  f.runtime.fetchImpl=async url=>new Response(JSON.stringify({data:url.endsWith('/orders/quote')?{amount:4,currency:'USD',quantity:1,duration_days:30}:{items:[{id:'static-fixture',host:'proxy.example',port:1080,country:'US',ip_type:'isp',username:'proxy-fixture-user',password:'proxy-fixture-password'}]}}));
  const original=f.runtime.fetchImpl;f.runtime.fetchImpl=(url,opts)=>{if(url.endsWith('/orders'))charges++;return original(url,opts);};
  for(const profileId of ['alpha','beta']){const q=await f.runtime.quoteOrder('generic-http',{action:'acquire'}),r=await f.runtime.executePaidOrder({quoteId:q.quote_id,quoteHash:q.quote_hash,confirmed:true,autoBindProfileId:profileId,expectedCountry:'US'});
    if(profileId==='alpha'){assert.equal(r.bound_profile_id,'alpha');assert(f.profiles.require('alpha').network.pause_on_ip_drift);}else {assert.equal(r.binding_required,true);assert(r.endpoint_id);assert.equal(f.receipts.get(q.quote_id).status,'completed');}}
  assert.equal(charges,2);assert.equal(f.pool.listEndpoints().length,1);
  const before=f.profiles.require('alpha');await assert.rejects(()=>f.runtime.applySafety('alpha','US',{remote:true}),{code:'PROVIDER_PAYMENT_APPROVAL_REQUIRED'});assert.deepEqual(f.profiles.require('alpha'),before);
  await f.runtime.applySafety('alpha','US',{failClosed:false,pauseDrift:false,envSync:false});assert.equal(f.profiles.require('alpha').network.fail_closed,false);assert.equal(f.profiles.require('alpha').network.pause_on_ip_drift,false);
});
test('White-label visible HTML, localized strings, default labels and legacy IDs stay clean',()=>{
  const html=fs.readFileSync(new URL('../src/ui/profile-modal.html',import.meta.url),'utf8'),{document}=parseHTML(html);
  assert.doesNotMatch(document.body.textContent,/ipfoxy|kookeey/i);for(const el of document.querySelectorAll('[placeholder]'))assert.doesNotMatch(el.getAttribute('placeholder'),/ipfoxy|kookeey/i);
  assert.doesNotMatch(JSON.stringify(storeWords),/ipfoxy|kookeey/i);
  const js=fs.readFileSync(new URL('../src/ui/profile-modal.js',import.meta.url),'utf8');for(const m of js.matchAll(/\w+\s*:\s*\[('[^']*'|"[^"]*"),\s*('[^']*'|"[^"]*")\]/g))assert.doesNotMatch(m[0],/ipfoxy|kookeey/i);
  const runtime=fs.readFileSync(new URL('../src/ip-provider-runtime.js',import.meta.url),'utf8');for(const m of runtime.matchAll(/(?:ipfoxy|kookeey):'([^']+)'/g))assert.doesNotMatch(m[1],/ipfoxy|kookeey/i);
  for(const lang of [0,1]){const tr=k=>storeWords[k]?.[lang] || k;assert.doesNotMatch(whiteLabel('IPFoxy · KOOKEEY line',tr),/ipfoxy|kookeey/i);assert.doesNotMatch(providerName('ipfoxy',tr),/ipfoxy/i);}
  const before=new URL('../evidence/step-21-cloud-storefront/before/src/ui/profile-modal.html',import.meta.url);
  if(fs.existsSync(before)){const old=parseHTML(fs.readFileSync(before,'utf8')).document;for(const el of old.querySelectorAll('[id]'))assert(document.getElementById(el.id),'lost legacy ID: '+el.id);}
  for(const id of ['mode','proxy','pool-endpoints','provider-select','webrtc','policy-mode'])assert(document.getElementById('network-advanced-panel').contains(document.getElementById(id)));
  assert.equal(document.querySelector('#net-mode-store').getAttribute('aria-selected'),'true');for(const id of ['store-auto-bind','store-fail-closed','store-pause-drift','store-env-sync','store-auto-preflight'])assert(document.getElementById(id).hasAttribute('checked'));
});
