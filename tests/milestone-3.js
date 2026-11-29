import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {SopStore, resolvedBoutiqueProfit, boutiqueIpState} from '../src/sop-engine.js';
import {extractSourcingQuoteDocument,normalizeSourcingQuote,estimateAmazonFbaFee,sourcingPageKind} from '../src/sourcing-quote.js';
import {buildDifferentiationMatrix} from '../src/differentiation.js';
import {applyDifferentiationDeltas,generateModelDraft} from '../src/cad-draft-engine.js';
const asin='B0M3TEST01';
function store(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'va-m3-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const s=new SopStore(dir);s.addBoutiqueItem({asin,title:'Tray',price:30});return {s,dir};}
test('quote tier selection uses MOQ and keeps missing evidence missing',()=>{
 const q=normalizeSourcingQuote({status:'ok',moq:200,price_tiers:[{min_qty:500,price_cny:12},{min_qty:10,price_cny:18},{min_qty:100,price_cny:15}],source_url:'https://detail.1688.com/offer/123456789.html?token=secret',weight_kg:.45,package_dims_cm:[30,20,6]});
 assert.equal(q.cost_cny,15);assert.equal(q.source_url,'https://detail.1688.com/offer/123456789.html');assert.equal(normalizeSourcingQuote({status:'ok'}).weight_kg,null);
 assert.equal(normalizeSourcingQuote({status:'verification_required'}).status,'verification_required');assert.equal(sourcingPageKind('https://1688.com.evil.test/offer/12345.html'),null);
 assert.equal(sourcingPageKind('https://portal.test/sourcing/1688',['https://portal.test']),'portal');
});
test('read-only DOM reader detects verification and login before prices',()=>{
 const run=(text,url='https://detail.1688.com/offer/123456.html')=>vm.runInNewContext(`(${extractSourcingQuoteDocument.toString()})()`,{document:{body:{innerText:text},querySelector:()=>null,querySelectorAll:()=>[]},location:new URL(url),URL});
 assert.equal(run('请完成验证 ¥15 10件起批').status,'verification_required');assert.equal(run('登录后查看').status,'sign_in_required');
 const q=run('¥18 10件起批\n¥15 100件起批\n单件毛重：450g\n包装尺寸：300×200×60mm\n供应商：样品工厂');assert.equal(q.weight_kg,.45);assert.deepEqual(Array.from(q.package_dims_cm),[30,20,6]);assert.equal(q.price_tiers.length,2);
});
test('FBA estimate exposes formula, measured dimensions and weight escalation',()=>{
 for(const fba_tier of ['Small Standard','Large Standard','Roll-Pack Standard','Oversize Warning']){const r=estimateAmazonFbaFee({fba_tier,weight_kg:.4});assert.equal(r.status,'estimated');assert(r.fee_usd>0);assert(r.formula);}
 assert.equal(estimateAmazonFbaFee({fba_tier:'Small Standard',weight_kg:10}).tier,'Oversize');assert.equal(estimateAmazonFbaFee({weight_kg:null}).fee_usd,null);
 assert.equal(estimateAmazonFbaFee({fba_tier:'Roll-Pack Standard',weight_kg:.5,package_dims_cm:[100,50,20]}).tier,'Oversize');
});
test('quote persistence recalculates economics without replacing a manual fee',t=>{
 const{s,dir}=store(t);s.updateBoutiqueItem(asin,{model_draft:{dfm:{fba_tier:'Large Standard'}},profit:{fba_fee_mode:'estimate'}});
 s.applySourcingQuote(asin,{status:'ok',moq:10,price_tiers:[{min_qty:10,price_cny:20}],weight_kg:.7,package_dims_cm:[30,20,6],supplier_name:'Factory',source_url:'https://detail.1688.com/offer/123456789.html'});
 let it=s.snapshot().boutique.items[0];assert.equal(it.profit.cost_cny,20);assert.equal(it.profit.weight_kg,.7);assert.equal(it.profit_calc.fba_fee_usd,it.fba_estimate.fee_usd);
 const n=it.profit_calc.net_profit_usd;s.updateBoutiqueItem(asin,{profit:{fba_fee_usd:12,fba_fee_mode:'manual'}});assert(s.snapshot().boutique.items[0].profit_calc.net_profit_usd<n);
 assert.equal(new SopStore(dir).snapshot().boutique.items[0].profit_calc.fba_fee_usd,12);assert.equal(resolvedBoutiqueProfit(it).cost_cny,20);
});
test('delta matrix is deterministic, editable, bounded and repeat application is idempotent',t=>{
 const{s}=store(t);s.updateBoutiqueItem(asin,{teardown:{pain_points:{themes:[{key:'thin'},{key:'leak'},{key:'clean'}]}}});
 const rows=buildDifferentiationMatrix(s.snapshot().boutique.items[0]);assert.deepEqual(rows.map(r=>r.id),['thin','leak','clean']);
 s.updateBoutiqueItem(asin,{diff_matrix:[...rows,{id:'custom',pain:'fit',cad_param_delta:{height_mm:500},est_cost_delta_cny:0}]});
 const a=s.applyDifferentiation(asin);const b=s.applyDifferentiation(asin);assert.deepEqual(a.spec,b.spec);assert(a.spec.height_mm<=600);
 assert.throws(()=>s.updateBoutiqueItem(asin,{diff_matrix:[{id:'bad',cad_param_delta:{file:'x'}}]}),/DELTA/);
 const normalized=applyDifferentiationDeltas({length_mm:30,width_mm:30,height_mm:6,wall_mm:2},[{id:'x',cad_param_delta:{wall_mm:500,corner_radius_mm:500},est_cost_delta_cny:0}]);assert(normalized.wall_mm<=normalized.height_mm/4||normalized.wall_mm<=2);assert(normalized.corner_radius_mm<=6);
});
test('matrix accompanies CAD RFQ and exported brief, changed inputs keep draft stale',t=>{
 const{s,dir}=store(t);const rows=[{id:'thin',pain:'Thin',root_cause:'Wall',upgrade_action:'Thicken',cad_param_delta:{wall_mm:.7},est_cost_delta_cny:1,listing_bullet_en:'Thicker wall; test first.'}];
 s.updateBoutiqueItem(asin,{diff_matrix:rows});const draft=generateModelDraft({asin,template:'storage_bin',diff_matrix:rows},dir);s.updateBoutiqueItem(asin,{model_draft:draft});
 assert.match(fs.readFileSync(draft.files.techpack_md,'utf8'),/Delta Spec/);assert.match(draft.rfq_text,/Thicken/);s.applyDifferentiation(asin);assert.equal(s.snapshot().boutique.items[0].model_stale,true);assert.match(fs.readFileSync(s.exportBrief(dir).path,'utf8'),/Thicker wall/);
});
test('controlled board stages infer legacy data but never clear unscanned IP evidence',t=>{
 const{s,dir}=store(t);assert.equal(s.snapshot().boutique.items[0].stage,'screening');assert.throws(()=>s.updateBoutiqueItem(asin,{stage:'approved'}),/IP/);
 s.updateBoutiqueItem(asin,{ip_report:{compliance_status:'passed',dims:{text:{scanned:false}}},compliance:{status:'passed'}});assert.equal(boutiqueIpState(s.snapshot().boutique.items[0]),'unscanned');assert.throws(()=>s.updateBoutiqueItem(asin,{stage:'ip_cleared'}),/IP/);
 s.updateBoutiqueItem(asin,{ip_report:{compliance_status:'passed',dims:Object.fromEntries(['trademark_text','design_patent','copyright','trademark_vision'].map(k=>[k,{scanned:true}]))}});s.updateBoutiqueItem(asin,{stage:'ip_cleared',archived:true});assert.equal(new SopStore(dir).snapshot().boutique.items[0].archived,true);assert.throws(()=>s.updateBoutiqueItem(asin,{stage:'invalid'}),/STAGE/);
 s.updateBoutiqueItem(asin,{ip_report:{dims:{trademark_text:{scanned:true}}}});assert.equal(s.snapshot().boutique.items[0].stage,'screening');
});
test('matrix replays against the same inputs and respects an explicit user-adjusted base',t=>{
 const{s}=store(t);s.updateBoutiqueItem(asin,{diff_matrix:[{id:'x',cad_param_delta:{wall_mm:.7},est_cost_delta_cny:1}]});
 const base={template:'storage_bin',wall_mm:3,height_mm:100};const first=s.applyDifferentiation(asin,base).spec;
 assert.equal(first.wall_mm,3.7);assert.equal(s.applyDifferentiation(asin,first).reused,true);
 assert.equal(s.applyDifferentiation(asin,{...first,wall_mm:4}).spec.wall_mm,4.7);
});
test('old data migrates stage/archive without altering its manual economics',t=>{
 const{s,dir}=store(t);const data=JSON.parse(fs.readFileSync(s.file));delete data.boutique.items[0].stage;delete data.boutique.items[0].archived;delete data.boutique.items[0].profit.fba_fee_mode;data.boutique.items[0].profit.fba_fee_usd=8.8;fs.writeFileSync(s.file,JSON.stringify(data));
 const i=new SopStore(dir).snapshot().boutique.items[0];assert.equal(i.stage,'screening');assert.equal(i.archived,false);assert.equal(i.profit_calc.fba_fee_usd,8.8);
});
test('missing quote measurements never overwrite existing measured values and blocked reads do not mutate',t=>{
 const{s}=store(t);s.updateBoutiqueItem(asin,{profit:{weight_kg:.9,cost_cny:20}});const before=JSON.stringify(s.snapshot());s.applySourcingQuote(asin,{status:'sign_in_required'});assert.equal(JSON.stringify(s.snapshot()),before);
 s.applySourcingQuote(asin,{status:'ok',supplier_name:'Only supplier known'});const i=s.snapshot().boutique.items[0];assert.equal(i.profit.weight_kg,.9);assert.equal(i.profit.cost_cny,20);assert.equal(i.sourcing_quote.weight_kg,null);
});
