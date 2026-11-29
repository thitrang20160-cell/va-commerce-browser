import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SopAutopilot } from '../src/sop-autopilot.js';

const item = n => ({ asin: `B0AUTO000${n}`, title: 'Storage tray', url: `https://www.amazon.com/dp/B0AUTO000${n}`, image: 'https://m.media-amazon.com/images/I/test.jpg', decision: 'eligible' });
const clear = () => ({ scanned: true, hits: [], refs: [], dims: { trademark_text: { scanned: true } }, compliance_status: 'passed' });
function fixture(t, opts={}) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'va-auto-unit-')); t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const calls=[]; const applies=[]; const state={cost:8,score:80,verdict:'GO',identity:'account1',report:clear(),paused:false,...opts};
  const adapter={ identity:()=>state.identity, paused:()=>state.paused,
    quote:async stage=>({cost:stage.startsWith('safesell')?state.cost:0,balance:1000}),
    execute:async(stage,it,job,request)=>{calls.push({stage,asin:it?.asin,request}); if(state.wait) await state.wait(stage);
      if(state.errorStage===stage) throw Error('socket closed');
      if(stage==='sellerlens') return {composite_score:state.score,ai_verdict:state.verdict};
      if(stage==='filter') return {eligible:true};
      if(stage.startsWith('safesell')) return {...(typeof state.report==='function'?state.report(stage):state.report),charged_scoin:state.cost};
      if(stage==='submit') return {id:'accepted-job',status:'queued'};
      return {ok:true};}, apply:(...a)=>applies.push(a)};
  const make=()=>new SopAutopilot({dataDir:dir,adapter}); const auto=make();
  const start=(patch={})=>auto.start({request_id:'start1',approved:true,mode:'boutique',items:[item(1)],stages:['sellerlens','safesell','cad','sourcing','export'],...patch});
  return {auto,make,start,state,calls,applies,dir,adapter};
}
test('requires consent, validates bounded inputs, finishes a boutique SOP and persists',async t=>{
 const f=fixture(t); assert.throws(()=>f.start({approved:false}),/CONSENT/); assert.throws(()=>f.start({max_scoin_budget:-1}),/BUDGET/);
 f.start(); await f.auto.settled(); const j=f.auto.status(); assert.equal(j.state,'completed');assert.equal(j.spent,16);assert.equal(j.rows[0].outcome,'ready'); assert(fs.existsSync(f.auto.file));
 assert.deepEqual(f.calls.map(c=>c.stage),['sellerlens','safesell_text','safesell_design','cad','sourcing','export']);
});
for(const [score,verdict,reject] of [[64.99,'GO',true],[65,'GO',false],[99,'NO-GO',true],[null,'GO',null]]) test(`SellerLens gate ${score}/${verdict}`,async t=>{
 const f=fixture(t,{score,verdict});f.start();await f.auto.settled();const j=f.auto.status();
 if(reject===null) assert.equal(j.gate.code,'score_missing'); else {assert.equal(j.rows[0].outcome,reject?'rejected':'ready');if(reject) assert.equal(f.calls.length,1);}
});
for(const report of [{...clear(),hits:[{isTro:true,word:'Test TRO'}]}, {...clear(),refs:[{dim:'design',label:'USD123456S1',similarity:0.78}]}]) test('TRO/design gate pauses with evidence; force never erases risk',async t=>{
 const f=fixture(t,{report});f.start();await f.auto.settled();assert.equal(f.auto.status().gate.code,'risk');assert.equal(f.calls.filter(x=>x.stage==='cad').length,0);
 assert.throws(()=>f.auto.control({action:'force'}),/CONSENT/);f.auto.control({action:'force',approved:true});await f.auto.settled();assert.equal(f.auto.status().rows[0].outcome,'override');
 assert(f.auto.status().decisions.some(d=>d.action==='force'));
});
test('scanned false cannot be cleared or forced, reject continues batch',async t=>{
 const f=fixture(t,{report:{...clear(),scanned:false}});f.start();await f.auto.settled();assert.equal(f.auto.status().gate.code,'unscanned');assert.throws(()=>f.auto.control({action:'force',approved:true}),/GATE/);
 f.auto.control({action:'reject',approved:true});await f.auto.settled();assert.equal(f.auto.status().rows[0].outcome,'rejected');assert(!f.calls.some(c=>c.stage==='cad'));
});
test('redesign retains pending review and runs selected drafting steps',async t=>{
 const f=fixture(t,{report:{...clear(),hits:[{isTro:true,word:'TRO'}]}});f.start();await f.auto.settled();f.auto.control({action:'redesign',approved:true});await f.auto.settled();assert.equal(f.auto.status().rows[0].outcome,'redesign');assert(f.calls.some(c=>c.stage==='cad'));
});
test('preflight budget blocks before dispatch and requires explicit increase',async t=>{
 const f=fixture(t);f.start({max_scoin_budget:7});await f.auto.settled();assert.equal(f.auto.status().gate.code,'budget');assert(!f.calls.some(c=>c.stage.startsWith('safesell')));
 assert.throws(()=>f.auto.control({action:'resume',max_scoin_budget:100}),/CONSENT/);
 f.auto.control({action:'resume',max_scoin_budget:100,approved:true});await f.auto.settled();assert.equal(f.auto.status().state,'completed');
});
test('exact exhausted budget pauses after receipt without replay on renewal',async t=>{
 const f=fixture(t);f.start({max_scoin_budget:8});await f.auto.settled();assert.equal(f.auto.status().spent,8);assert.equal(f.auto.status().gate.code,'budget');
 f.auto.control({action:'resume',max_scoin_budget:16,approved:true});await f.auto.settled();assert.equal(f.auto.status().gate.code,'budget');
 f.auto.control({action:'resume',max_scoin_budget:17,approved:true});await f.auto.settled();assert.equal(f.calls.filter(x=>x.stage.startsWith('safesell')).length,2);
});
test('safe pool never submits silently; final confirmation is bound to exact payload',async t=>{
 const f=fixture(t);f.start({mode:'distribution',items:[item(1),item(2)]});await f.auto.settled();let j=f.auto.status();assert.equal(j.gate.code,'final_confirmation');assert.equal(j.safe_pool.length,2);assert(!f.calls.some(c=>c.stage==='submit'));
 assert.throws(()=>f.auto.control({action:'submit',approved:true,confirmation_hash:'stale'}),/CONFIRMATION/);
 f.auto.control({action:'submit',approved:true,confirmation_hash:j.gate.confirmation_hash});await f.auto.settled();assert.equal(f.auto.status().state,'completed');assert.equal(f.calls.filter(c=>c.stage==='submit').length,1);
 assert.throws(()=>f.auto.control({action:'submit',approved:true}),/STATE/);
});
test('pause during call settles receipt, no next stage; restart requires resume and does not recharge',async t=>{
 let release;const f=fixture(t,{wait:stage=>stage==='safesell_text'?new Promise(r=>release=r):null});f.start();while(!release)await new Promise(r=>setTimeout(r,2));f.auto.control({action:'pause'});release();await f.auto.settled();assert.equal(f.auto.status().state,'paused_user');assert.equal(f.auto.status().spent,8);
 f.state.wait=null;const restarted=f.make();assert.equal(restarted.status().state,'paused_user');restarted.control({action:'resume'});await restarted.settled();assert.equal(restarted.status().state,'completed');assert.equal(f.calls.filter(c=>c.stage==='safesell_text').length,1);
});
test('cancellation drains in-flight receipt but never dispatches the next stage',async t=>{
 let release;const f=fixture(t,{wait:stage=>stage==='sellerlens'?new Promise(r=>release=r):null});f.start();while(!release)await new Promise(r=>setTimeout(r,2));f.auto.control({action:'cancel'});release();await f.auto.settled();assert.equal(f.auto.status().state,'cancelled');assert.equal(f.calls.length,1);
});
test('unknown receipt is not retried across restart, new job or force',async t=>{
 const f=fixture(t,{errorStage:'safesell_text'});f.start();await f.auto.settled();assert.equal(f.auto.status().gate.code,'unknown');const restart=f.make();assert.throws(()=>restart.control({action:'resume'}),/UNKNOWN/);assert.throws(()=>restart.control({action:'force',approved:true}),/GATE/);
 restart.control({action:'cancel'});assert.throws(()=>restart.start({request_id:'new',approved:true,mode:'boutique',items:[item(2)],stages:['safesell']}),/UNKNOWN/);assert.equal(f.calls.filter(c=>c.stage==='safesell_text').length,1);
});
test('duplicate starts and completed cross-run receipts do not dispatch twice; IDs conflict',async t=>{
 const f=fixture(t);f.start();f.start();await f.auto.settled();const n=f.calls.length;f.start();await f.auto.settled();assert.equal(f.calls.length,n);
 assert.throws(()=>f.start({items:[item(2)]}),/CONFLICT/);f.start({request_id:'new'});await f.auto.settled();assert.equal(f.calls.length,n);assert.equal(f.auto.status().spent,0);
});
test('input/account mutation after quote blocks dispatch, global pause blocks work',async t=>{
 const f=fixture(t);f.adapter.quote=async()=>{f.state.identity='account2';return {cost:8,balance:100}};f.start();await f.auto.settled();assert.equal(f.calls.length,0);assert.equal(f.auto.status().gate.code,'account_changed');
});
test('crash after claim remains unknown and cannot be automatically resent',async t=>{
 const f=fixture(t);f.start({stages:['cad']});await f.auto.settled();const saved=JSON.parse(fs.readFileSync(f.auto.file));const receipt=Object.values(saved.receipts)[0];receipt.status='claimed';saved.job.state='running';fs.writeFileSync(f.auto.file,JSON.stringify(saved));const r=f.make();assert.equal(r.status().state,'paused_gate');assert.equal(r.status().gate.code,'unknown');assert.throws(()=>r.control({action:'resume'}),/UNKNOWN/);
});
test('pause while risky result arrives cannot skip the gate on resume',async t=>{
 let release;const f=fixture(t,{report:s=>s==='safesell_text'?{...clear(),hits:[{isTro:true,word:'TRO'}]}:clear(),wait:s=>s==='safesell_text'?new Promise(r=>release=r):null});
 f.start();while(!release)await new Promise(r=>setTimeout(r,2));f.auto.control({action:'pause'});release();await f.auto.settled();f.auto.control({action:'resume'});await f.auto.settled();assert.equal(f.auto.status().gate.code,'risk');assert(!f.calls.some(c=>c.stage==='cad'));
});
test('recovered checkpoint evaluates stored risk before dispatching another stage',async t=>{
 const f=fixture(t);f.start();await f.auto.settled();const d=JSON.parse(fs.readFileSync(f.auto.file));d.job.state='running';d.job.cursor=0;d.job.stage_index=2;d.job.pending_evaluation={cursor:0,stage:'safesell_text',result:{...clear(),hits:[{isTro:true,word:'TRO'}]}};fs.writeFileSync(f.auto.file,JSON.stringify(d));
 const n=f.calls.length,a=f.make();a.control({action:'resume'});await a.settled();assert.equal(a.status().gate.code,'risk');assert.equal(f.calls.length,n);
});
test('mixed unscanned and risk remains unscanned and cannot be forced',async t=>{
 const f=fixture(t,{report:{...clear(),scanned:false,hits:[{isTro:true,word:'TRO'}]}});f.start();await f.auto.settled();assert.equal(f.auto.status().gate.code,'unscanned');assert.throws(()=>f.auto.control({action:'force',approved:true}),/GATE/);
});
test('corrupt checkpoint fails closed instead of starting a new paid job',t=>{
 const f=fixture(t);fs.writeFileSync(f.auto.file,'{broken');assert.throws(()=>f.make());
});
test('global pause and invalid/missing quote never dispatch',async t=>{
 const f=fixture(t,{paused:true});f.start();await f.auto.settled();assert.equal(f.auto.status().gate.code,'global_pause');assert.equal(f.calls.length,0);
 f.state.paused=false;f.adapter.quote=async()=>({cost:null,balance:100});f.auto.control({action:'resume'});await f.auto.settled();assert.equal(f.auto.status().gate.code,'provider');assert.equal(f.calls.length,0);
});
test('distribution rechecks duplicates in a new run while paid receipts stay deduplicated',async t=>{
 const f=fixture(t);f.start({mode:'distribution'});await f.auto.settled();f.auto.control({action:'cancel'});f.start({request_id:'new-distribution',mode:'distribution'});await f.auto.settled();assert.equal(f.calls.filter(c=>c.stage==='filter').length,2);assert.equal(f.calls.filter(c=>c.stage==='safesell_text').length,1);assert.equal(f.auto.status().spent,0);
});
test('stale window decisions cannot target another run or changed evidence',async t=>{
 const f=fixture(t,{report:{...clear(),hits:[{isTro:true,word:'TRO'}]}});f.start();await f.auto.settled();assert.throws(()=>f.auto.control({action:'force',approved:true,job_id:'old'}),/STALE_JOB/);assert.throws(()=>f.auto.control({action:'force',approved:true,gate_hash:'old'}),/STALE_GATE/);assert.equal(f.auto.status().gate.code,'risk');
});
