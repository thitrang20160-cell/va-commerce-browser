import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateProfilePreflight, renderProfilePreflightHtml } from '../src/profile-preflight.js';
import { checkSessionEgress, DEFAULT_EGRESS_PROBES } from '../src/network-proxy.js';
import { LocalElectronRuntime } from '../src/env-runtime.js';

const profile = () => ({ id:'alpha', name:'Alpha', partition:'persist:profile_alpha', network:{mode:'fixed_servers',proxy_rules:'http://proxy.example:8080',fail_closed:true},
  env:{webrtc_policy:'disable_non_proxied_udp',timezone:'auto',locale:'en-US',accept_language:'en-US,en;q=0.9',geolocation_mode:'auto'},
  egress_last_check:{ok:true,ip:'203.0.113.8',country:'US',timezone:'America/New_York',latitude:40,longitude:-74,latency_ms:12} });
test('Eight deterministic checks yield 100/pass for a consistent isolated profile', () => {
  const p=profile(),r=evaluateProfilePreflight({profile:p,allProfiles:[p],downloadDir:'/downloads/profiles/alpha'});
  assert.equal(r.checks.length,8);assert.equal(new Set(r.checks.map(c=>c.id)).size,8);assert.equal(r.score,100);assert.equal(r.verdict,'pass');
  for(const c of r.checks)assert(c.label_en&&c.detail_en&&c.label&&c.detail);
});
test('Authentication, failed egress, shared IP and paused drift produce blocks', () => {
  const p=profile();p.network.credential_ref='vault://proxy/alpha';p.network.drift_paused=true;
  const other={...profile(),id:'beta',name:'Beta'};
  const r=evaluateProfilePreflight({profile:p,allProfiles:[p,other]});
  for(const id of ['proxy_config_auth','collision_check','drift_and_region'])assert.equal(r.checks.find(c=>c.id===id).status,'block');
  assert.equal(r.verdict,'block');assert(r.score<100);
  p.egress_last_check={ok:false,error:'EGRESS_TIMEOUT'};
  assert.equal(evaluateProfilePreflight({profile:p}).checks[2].status,'block');
});
test('Legacy default partition, unaligned locales and disabled guards warn; malformed partition blocks', () => {
  const p=profile();p.id='default';p.partition='persist:internal-browser';p.network.fail_closed=false;p.env.webrtc_policy='default';p.env.locale='fr-FR';
  const r=evaluateProfilePreflight({profile:p});assert.equal(r.verdict,'warn');assert.equal(r.checks[0].status,'warn');assert.equal(r.checks[7].status,'warn');
  p.partition='persist:other';assert.equal(evaluateProfilePreflight({profile:p}).verdict,'block');
});
test('Expired endpoints block; available encrypted credentials satisfy authentication', () => {
  const p=profile();p.network.endpoint_ref='endpoint-one';p.network.credential_ref='vault://proxy/alpha';
  const endpoints=[{id:'endpoint-one',has_credential:true,expires_at:'2000-01-01T00:00:00Z'}];
  assert.equal(evaluateProfilePreflight({profile:p,endpoints,hasVaultCredential:true}).checks[1].status,'block');
  endpoints[0].expires_at=null;assert.equal(evaluateProfilePreflight({profile:p,endpoints,hasVaultCredential:true}).checks[1].status,'pass');
});
test('Static bilingual HTML escapes every untrusted report field and emits no active content', () => {
  const p=profile();p.name='<img src=x onerror=alert(1)>';p.egress_last_check.city='<script>bad()</script>';
  const r=evaluateProfilePreflight({profile:p});r.checks[0].detail='</td><svg onload=alert(1)>';
  for(const locale of ['en','zh-CN']){const html=renderProfilePreflightHtml(r,locale);assert(!/<script|<img|<svg|onload=alert\(1\)>/.test(html.replaceAll('&lt;svg onload=alert(1)&gt;','')));assert(html.includes('&lt;img'));assert(html.includes(locale==='en'?'Environment preflight report':'环境启动体检报告'));}
});
test('Multi-probe fallback normalizes nested fields and rejects redirects and oversized streamed responses', async () => {
  const calls=[];const result=await checkSessionEgress(null,{expectedCountry:'GB',fetchImpl:async(url,init)=>{
    calls.push(url);assert.equal(init.redirect,'error');
    if(calls.length===1)return new Response('x'.repeat(65537));
    return new Response(JSON.stringify({ip:'203.0.113.8',success:true,country_code:'US',city:'NY',timezone:{id:'America/New_York'},connection:{asn:123,org:'Example'},latitude:91,longitude:-74}));
  }});
  assert.equal(calls.length,2);assert.equal(result.ok,true);assert.equal(result.probe_source,DEFAULT_EGRESS_PROBES[1].id);assert.equal(result.country_mismatch,true);
  assert.equal(result.latitude,null);assert.equal(result.longitude,-74);assert.equal(result.asn,'123');assert.equal(result.org,'Example');
});
test('Explicit legacy probe uses exactly one URL; unsafe probes and nonfinite coordinates fail safely', async () => {
  let calls=0;const fetchImpl=async()=>{calls++;return {ok:true,json:async()=>({ip:'203.0.113.9',latitude:'NaN',longitude:181})};};
  const r=await checkSessionEgress(null,{probeUrl:'https://example.com/egress',fetchImpl});assert.equal(calls,1);assert.equal(r.latitude,null);assert.equal(r.longitude,null);
  assert.equal((await checkSessionEgress(null,{probeUrls:['https://u:secret@example.com'],fetchImpl})).error,'EGRESS_PROBE_URL_INVALID');assert.equal(calls,1);
  const redirected=await checkSessionEgress(null,{probeUrl:'https://example.com',fetchImpl:async()=>({ok:true,redirected:true})});assert.equal(redirected.ok,false);
  const invalid=await checkSessionEgress(null,{probeUrl:'https://example.com',fetchImpl:async()=>({ok:true,json:async()=>({ip:'203.0.113.9',latitude:true,longitude:' '})})});assert.equal(invalid.latitude,null);assert.equal(invalid.longitude,null);
  const loc=await checkSessionEgress(null,{probeUrl:'https://example.com',fetchImpl:async()=>({ok:true,json:async()=>({ip:'203.0.113.9',loc:'40.7,-74'})})});assert.equal(loc.latitude,40.7);assert.equal(loc.longitude,-74);
});

test('L2 CDP applies real geolocation, media and DPR overrides and clears each setting when disabled', async () => {
  const runtime=new LocalElectronRuntime(),calls=[],p=profile();
  const wc={setWebRTCIPHandlingPolicy:v=>assert.equal(v,'disable_non_proxied_udp'),debugger:{isAttached:()=>true,sendCommand:async(name,args)=>calls.push([name,args])}};
  p.env.color_scheme='light';p.env.dpr=1.5;
  await runtime.applyTabCdpOverrides(wc,p);
  assert.deepEqual(calls.find(c=>c[0]==='Emulation.setGeolocationOverride')[1],{latitude:40,longitude:-74,accuracy:150});
  assert.equal(calls.find(c=>c[0]==='Emulation.setDeviceMetricsOverride')[1].deviceScaleFactor,1.5);
  assert.deepEqual(calls.find(c=>c[0]==='Emulation.setEmulatedMedia')[1].features,[{name:'prefers-color-scheme',value:'light'}]);
  calls.length=0;p.env.geolocation_mode='manual';p.env.latitude=-20;p.env.longitude=130;p.env.viewport_preset='compact';
  await runtime.applyTabCdpOverrides(wc,p);assert.equal(calls.find(c=>c[0]==='Emulation.setGeolocationOverride')[1].latitude,-20);
  assert.equal(calls.find(c=>c[0]==='Emulation.setDeviceMetricsOverride')[1].width,1024);
  calls.length=0;p.env.geolocation_mode='off';p.env.color_scheme='inherit';p.env.dpr=null;p.env.viewport_preset='default';
  await runtime.applyTabCdpOverrides(wc,p);assert(calls.some(c=>c[0]==='Emulation.clearGeolocationOverride'));assert(calls.some(c=>c[0]==='Emulation.clearDeviceMetricsOverride'));
  assert.deepEqual(calls.find(c=>c[0]==='Emulation.setEmulatedMedia')[1].features,[]);
});
