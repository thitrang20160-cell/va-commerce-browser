import assert from 'node:assert/strict';
import test from 'node:test';
import {PolicyEngine,DEFAULT_TOOL_RISK_TIERS} from '../src/policy-engine.js';
import {coreDefinitions} from '../src/tools.js';
const profile=()=>({id:'default',policy:{default_mode:'allow_auto',max_auto_tier:'commit',allowed_origins:[],denied_origins:[],allowed_clients:['*'],allow_remote_relay:true,enabled_modules:null}});
test('All core tools are classified; default commit actions pass and secrets require approval',()=>{
  const engine=new PolicyEngine();for(const [tool,,,mutation] of coreDefinitions){assert(DEFAULT_TOOL_RISK_TIERS[tool],tool);const result=engine.evaluate({profile:profile(),tool,client:'unit'});assert.equal(result.decision,tool.startsWith('browser_secret_')?'ask':'allow',tool);if(!mutation&&!tool.startsWith('browser_secret_'))assert.equal(result.risk_tier,'read');}
});
test('Policy rejects remote, client, origin, module and read-only writes before considering leases',()=>{
  const engine=new PolicyEngine(),p=profile(),request={profile:p,tool:'browser_click',client:'unit',origin:'https://example.com/path'};
  p.policy.allow_remote_relay=false;assert.equal(engine.evaluate({...request,remote:true}).reason,'remote_relay_disabled');
  p.policy.allowed_clients=['other'];assert.equal(engine.evaluate(request).reason,'client_denied');p.policy.allowed_clients=['*'];
  p.policy.allowed_origins=['https://allowed.example'];assert.equal(engine.evaluate(request).reason,'origin_not_allowed');assert.equal(engine.evaluate({...request,origin:'about:blank'}).decision,'allow');assert.equal(engine.evaluate({...request,origin:'http://127.0.0.1:3000/demo'}).decision,'allow');
  p.policy.denied_origins=['https://allowed.example'];assert.equal(engine.evaluate({...request,origin:'https://allowed.example/x'}).reason,'origin_denied');
  p.policy.allowed_origins=[];p.policy.enabled_modules=[];assert.equal(engine.evaluate({...request,moduleId:'notes'}).code,'MODULE_PERMISSION_DENIED');
  p.policy.default_mode='read_only';assert.equal(engine.evaluate(request).decision,'deny');assert.equal(engine.evaluate({...request,tool:'browser_snapshot'}).decision,'allow');
});
test('Ask mode, exact temporary scope, expiry and one-time approvals are enforced',async()=>{
  let now=1000;const engine=new PolicyEngine({clock:()=>now}),p=profile(),request={profile:p,tool:'browser_click',client:'unit',origin:'https://example.com'};p.policy.default_mode='ask_commit';
  assert.equal(engine.evaluate(request).decision,'ask');await engine.authorize(request,{promptFn:async()=> 'once'});assert.equal(engine.evaluate(request).decision,'ask');
  await engine.authorize(request,{promptFn:async()=> 'temp'});assert.equal(engine.evaluate(request).decision,'allow');
  assert.equal(engine.evaluate({...request,client:'other'}).decision,'ask');assert.equal(engine.evaluate({...request,profile:{...p,id:'alpha'}}).decision,'ask');assert.equal(engine.evaluate({...request,origin:'https://other.example'}).decision,'ask');
  p.policy.allowed_clients=['unit'];assert.equal(engine.evaluate(request).decision,'ask');
  engine.grantTemporary('default','unit','browser_click','https://example.com',500);assert.equal(engine.evaluate(request).decision,'allow');now+=501;assert.equal(engine.evaluate(request).decision,'ask');
  await assert.rejects(()=>engine.authorize(request,{promptFn:async()=> 'once',verifyStillValid:()=>false}),{code:'POLICY_DENIED'});
  await assert.rejects(()=>engine.authorize(request),{code:'POLICY_APPROVAL_REQUIRED'});
});
