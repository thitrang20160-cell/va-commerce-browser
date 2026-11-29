import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSafeSellSopProvider } from '../src/product-hub.js';
import { createSopAutopilotAdapter } from '../src/sop-autopilot-adapter.js';
import { SopStore } from '../src/sop-engine.js';
import { SopAutopilot, scanGate } from '../src/sop-autopilot.js';

test('current SafeSellAI text SSE contract: brand empty, no missing-row pass, TRO retained',async()=>{
 let response={events:[{data:{rowIndex:0,risk:'低风险',titleChecks:[],troHits:[]}}]};const calls=[];
 const p=createSafeSellSopProvider({},async(n,a)=>{calls.push([n,a]);return n==='get_balance'?{data:{totalRemaining:100,pricing:{troCheck:0,imageCheckBatch:8}}}:response});
 assert.deepEqual(await p.quote('safesell_design'),{cost:8,balance:100});
 assert.equal((await p.scan('safesell_text',{title:'Tray',brand:'Competitor'})).compliance_status,'passed');
 assert.equal(calls[1][1].body.brands[0].brand,'');assert.equal(calls[1][1].body.enableVision,false);
 assert.equal((await p.scan('safesell_text',{})).charged_scoin,null,'missing actual charge must use the engine quote reserve');
 response={...response,scoinCharged:2};assert.equal((await p.scan('safesell_text',{})).charged_scoin,2);
 response={events:[]};assert.equal((await p.scan('safesell_text',{})).scanned,false);
 response={events:[{data:{rowIndex:0,risk:'低风险',isTro:true}}]};assert.equal((await p.scan('safesell_text',{})).hits[0].isTro,true);
});
test('design contract retains explicit scanned flags, similarities, charges and missing-image no-dispatch',async()=>{
 let calls=0;let row={idx:0,ok:true,scanned:{patent:true,tro:true},patentMatches:[{patent_number:'USD99S1',similarity:.81}],troMatches:[]};
 const p=createSafeSellSopProvider({},async()=>{calls++;return {data:{results:[row],scoinCharged:8}};});
 assert.equal((await p.scan('safesell_design',{})).scanned,false);assert.equal(calls,0);
 const report=await p.scan('safesell_design',{image:'https://example.com/a.jpg'});assert.equal(report.refs[0].label,'USD99S1');assert.equal(report.charged_scoin,8);
 assert.equal(scanGate(report,.78),'risk');assert.equal(scanGate(report,.9),null,'configured threshold is applied to the raw evidence');
 row={...row,scanned:{patent:false,tro:true}};assert.equal((await p.scan('safesell_design',{image:'a'})).compliance_status,'pending');
});

test('changed design threshold re-evaluates cached evidence without charging again',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'va-auto-threshold-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 let calls=0;const provider=createSafeSellSopProvider({},async()=>{calls++;return {results:[{idx:0,ok:true,scanned:{patent:true,tro:true},patentMatches:[{similarity:.81,patent_number:'USD99S1'}]}],scoinCharged:8};});
 const auto=new SopAutopilot({dataDir:dir,adapter:{identity:()=> 'same-account',quote:async()=>({cost:8,balance:100}),execute:(stage,item)=>stage==='safesell_text'?{scanned:true,dims:{text:{scanned:true}},compliance_status:'passed',charged_scoin:0}:provider.scan(stage,item)}});
 const spec={approved:true,mode:'boutique',stages:['safesell'],items:[{asin:'B0AUTO0001',title:'Tray',image:'https://example.com/a.jpg'}]};
 auto.start({...spec,request_id:'policy1'});await auto.settled();assert.equal(auto.status().gate.code,'risk');auto.control({action:'cancel'});
 auto.start({...spec,request_id:'policy2',similarity_threshold:.9});await auto.settled();assert.equal(auto.status().state,'completed');assert.equal(auto.status().spent,0);assert.equal(calls,1);
});
test('real adapter uses existing duplicate lookup and stable batch receipt; filters brands before paid scans',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'va-auto-adapter-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const batches=[];const engine={paused:false,receiptStore:{hasUncertain:()=>false},productHub:{getRaw:()=>({}),isConfigured:()=>false},sop:new SopStore(dir),emit:()=>{},sellerStar:{status:async asin=>({status:'connected',tenant_id:'t1',already_collected:asin==='B0AUTO0002'}),inspectCandidates:async items=>({account:{tenant_id:'t1'},records:items.map(()=>null)})},sellerStarBatch:{start:async(...args)=>{batches.push(args);return {id:'job1'};}}};
 const adapter=createSopAutopilotAdapter({engine,execute:async()=>{},outDir:dir});const job={tenant_id:'t1',collection_mode:'main_only'};
 assert.equal((await adapter.execute('filter',{asin:'B0AUTO0001',title:'Disney toy',decision:'eligible'},job)).eligible,false);
 assert.equal((await adapter.execute('filter',{asin:'B0AUTO0002',title:'Tray',decision:'eligible'},job)).eligible,false);
 assert.equal((await adapter.execute('filter',{asin:'B0AUTO0001',title:'Tray',decision:'eligible'},job)).eligible,true);
 await assert.rejects(adapter.quote('submit',{items:[]},{tenant_id:'wrong'}),/ACCOUNT/);
 await adapter.execute('submit',{items:[{url:'https://www.amazon.com/dp/B0AUTO0001'}]},job,'a'.repeat(64));assert.equal(batches[0][0].request_id,'a'.repeat(64));assert.equal(batches[0][1],'sop-autopilot');
 const a=new SopAutopilot({dataDir:dir,adapter});a.start({mode:'distribution',items:[{asin:'B0AUTO0001',title:'Disney toy'},{asin:'B0AUTO0002',title:'Tray'}],request_id:'filter-all',approved:true,tenant_id:'t1'});await a.settled();assert.equal(a.status().state,'completed');assert(a.status().rows.every(r=>r.outcome==='rejected'));assert.equal(batches.length,1);
});
test('no silent sourcing remote write: persist existing 1688 prompt and per-product brief',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'va-auto-export-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const sop=new SopStore(dir);const item={asin:'B0AUTO0001',title:'Tray'};sop.addBoutiqueItem(item);
 const engine={sop,emit:()=>{},productHub:{getRaw:()=>({})}};const a=createSopAutopilotAdapter({engine,outDir:dir});
 const task=await a.execute('sourcing',item,{},'f'.repeat(64));assert(fs.existsSync(task.path));assert.match(fs.readFileSync(task.path,'utf8'),/1688/);
 const brief=await a.execute('export',item,{decisions:[]},'e'.repeat(64));assert.match(fs.readFileSync(brief.path,'utf8'),/B0AUTO0001/);
});
test('adapter replays local evidence, preserves unscanned status, validates inputs and pauses handed-off batch',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'va-auto-replay-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const sop=new SopStore(dir),item={asin:'B0AUTO0001',title:'Tray'};sop.addBoutiqueItem(item);
 let paused=0;const engine={sop,emit:()=>{},productHub:{getRaw:()=>({}),isConfigured:()=>false},sellerStarBatch:{job:{owner:'sop-autopilot'},pauseAll:()=>paused++}};
 const a=createSopAutopilotAdapter({engine,outDir:dir,execute:async name=>name==='sop-sellerlens-analyze'?{sellerlens:{composite_score:80}}:{ok:true,draft:{files:{stl:'local.stl'}}}});
 const j={mode:'boutique',id:'replay'};assert.equal((await a.execute('sellerlens',item,j)).composite_score,80);assert((await a.execute('cad',item,j)).files.stl);
 a.apply('sellerlens',item,{composite_score:80},j);a.apply('cad',item,{files:{stl:'local.stl'}},j);a.apply('sourcing',item,{path:'task.md'},j);
 a.apply('safesell_text',item,{dims:{trademark_text:{scanned:true}},hits:[],refs:[],compliance_status:'passed'},j);
 a.apply('safesell_design',item,{dims:{design_patent:{scanned:false}},hits:[],refs:[],compliance_status:'pending'},j);assert.equal(sop.state.boutique.items[0].compliance.status,'pending');
 a.apply('safesell_text',item,{dims:{trademark_text:{scanned:true}},hits:[],refs:[],compliance_status:'passed'},j);
 a.apply('safesell_design',item,{dims:{design_patent:{scanned:true}},hits:[],refs:[{dim:'design',similarity:.81}],risk_basis:'design_similarity',compliance_status:'rejected'},{...j,similarity_threshold:.9});assert.equal(sop.state.boutique.items[0].compliance.status,'passed');
 a.apply('safesell_text',item,{dims:{trademark_text:{scanned:true}},compliance_status:'pending'},j);
 a.apply('safesell_design',item,{dims:{design_patent:{scanned:true}},compliance_status:'passed'},j);assert.equal(sop.state.boutique.items[0].compliance.status,'pending');
 const before=a.revision('export',item);a.apply('cad',item,{files:{stl:'changed.stl'}},j);assert.notEqual(a.revision('export',item),before);
 await assert.rejects(a.quote('cad',{...item,title:'Changed'},j),/INPUT_CHANGED/);await assert.rejects(a.quote('safesell_text',item,j),/MCP_REQUIRED/);
 a.pauseExternal({current_stage:'submit'});assert.equal(paused,1);
 a.apply('decision',{asin:'B0AUTO0002',title:'Redesign'},{action:'redesign'},j);assert.equal(sop.state.boutique.items.length,2);
});
