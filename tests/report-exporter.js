import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {buildProfitSensitivityMatrix,buildBoutiqueReviewHtml,loadReportAssets,exportBoutiqueReview,validateImageDataUri} from '../src/report-exporter.js';
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a53sAAAAASUVORK5CYII=';
test('sensitivity has nine scenarios with monotonic price and ad cost effects',()=>{
 const rows=buildProfitSensitivityMatrix({sale_price_usd:30,cost_cny:30,weight_kg:.4,fba_fee_usd:5});assert.equal(rows.length,9);assert(rows[0].net_profit_usd<rows[6].net_profit_usd);assert(rows[0].net_profit_usd>rows[2].net_profit_usd);assert.equal(rows[4].acos_pct,15);
});
test('offline review escapes every untrusted text and embeds only validated images',()=>{
 const html=buildBoutiqueReviewHtml({asin:'B0M3TEST01',title:'<img src=x onerror=alert(1)>',image:'https://evil.test/x',sellerlens:{ai_headline:'</style><script>bad()</script>'},diff_matrix:[{id:'x',pain:'<svg/onload=bad()>',cad_param_delta:{},est_cost_delta_cny:1}]},{locale:'en',assets:{product:png}});
 assert.match(html,/&lt;img/);assert.doesNotMatch(html,/<script|<img[^>]*https:|<iframe|<[a-z][^>]*\son[a-z]+\s*=/i);assert.doesNotMatch(html,/https:\/\/evil/);assert.match(html,/data:image\/png/);assert.match(html,/Not legal advice/);assert.match(html,/DFM/);
 assert.equal(validateImageDataUri('data:image/svg+xml,<svg onload="bad()"/>'),null);assert.equal(validateImageDataUri('data:image/png;base64,PHNjcmlwdD4='),null);
});
test('unscanned and stale recheck evidence cannot display a green pass',()=>{
 const item={compliance:{status:'passed'},ip_report:{verdict:'可上',dims:{design_patent:{scanned:false}}},model_draft:{design_recheck:{status:'clear',scanned:true,stl_sha256:'old',image_sha256:'old'},render:{stl_sha256:'new',image_sha256:'new'}}};
 const html=buildBoutiqueReviewHtml(item,{locale:'en'});assert.match(html,/Not scanned/);assert.match(html,/Stale/);assert.doesNotMatch(html,/class="pass"/);
});
test('assets enforce real-path roots, never fetch URLs, and omit unsafe SVG',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'va-report-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const inside=path.join(dir,'image.png');fs.writeFileSync(inside,Buffer.from(png.split(',')[1],'base64'));
 const safe=await loadReportAssets({local_image_path:inside,model_draft:{files:{svg:inside+'bad.svg'}}},{roots:[dir]});assert.equal(safe.product,png);
 const forbidden=await loadReportAssets({local_image_path:inside},{roots:[path.join(dir,'child')]});assert.equal(forbidden.product,undefined);
 fs.writeFileSync(path.join(dir,'bad.svg'),'<svg><image href="https://evil.test"/></svg>');const bad=await loadReportAssets({model_draft:{files:{svg:path.join(dir,'bad.svg')}}},{roots:[dir]});assert.equal(bad.blueprint,undefined);
 const blueprint=path.join(dir,'blueprint.svg');fs.writeFileSync(blueprint,'<svg xmlns="http://www.w3.org/2000/svg"><!-- local grid --><defs><pattern id="grid"><path d="M0 0L2 2"/></pattern></defs><rect fill="url(#grid)"/></svg>');assert((await loadReportAssets({model_draft:{files:{svg:blueprint}}},{roots:[dir]})).blueprint);
});
test('HTML/PDF export is atomic, uniquely named and PDF failure never replaces HTML',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'va-report-write-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const item={asin:'../../escape',title:'Safe'};
 const a=await exportBoutiqueReview(item,{outputDir:dir,format:'html'}),b=await exportBoutiqueReview(item,{outputDir:dir,format:'html'});assert.notEqual(a.path,b.path);assert.equal(path.dirname(a.path),fs.realpathSync(dir));
 const pdf=await exportBoutiqueReview(item,{outputDir:dir,format:'pdf',renderPdf:async file=>{assert(fs.readFileSync(file,'utf8').includes('Safe'));return Buffer.from('%PDF-1.7\nfixture');}});assert.equal(fs.readFileSync(pdf.path,'utf8'),'%PDF-1.7\nfixture');
 await assert.rejects(exportBoutiqueReview(item,{outputDir:dir,format:'pdf',renderPdf:async()=>{throw Error('PRINT_FAILED');}}),/PRINT_FAILED/);assert(fs.existsSync(a.path));assert(!fs.readdirSync(dir).some(n=>n.endsWith('.tmp')));
});
test('symlinked assets and export directories cannot escape the chosen roots',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'va-report-junction-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const outside=path.join(dir,'outside'),inside=path.join(dir,'inside');fs.mkdirSync(outside);fs.mkdirSync(inside);fs.writeFileSync(path.join(outside,'private.png'),Buffer.from(png.split(',')[1],'base64'));
 fs.symlinkSync(outside,path.join(inside,'link'),process.platform==='win32'?'junction':'dir');
 const assets=await loadReportAssets({local_image_path:path.join(inside,'link','private.png')},{roots:[inside]});assert.equal(assets.product,undefined);
 await assert.rejects(exportBoutiqueReview({}, {outputDir:path.join(inside,'link'),exportRoot:inside}),/PATH_REJECTED/);assert.deepEqual(fs.readdirSync(outside),['private.png']);
});
test('redesign clear label requires current image and STL file hashes',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'va-report-fresh-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const image=path.join(dir,'render.png'),stl=path.join(dir,'shape.stl'),bytes=Buffer.from(png.split(',')[1],'base64');fs.writeFileSync(image,bytes);fs.writeFileSync(stl,'mesh-one');
 const hash=b=>createHash('sha256').update(b).digest('hex'),identity={image_sha256:hash(bytes),stl_sha256:hash('mesh-one')};const item={model_draft:{files:{stl},render:{...identity,path:image},design_recheck:{...identity,status:'clear',scanned:true}}};
 let assets=await loadReportAssets(item,{roots:[dir]});assert.equal(assets.render_verified,true);assert.match(buildBoutiqueReviewHtml(item,{locale:'en',assets}),/Redesign recheck: no reported hits/);
 fs.writeFileSync(stl,'mesh-two');assets=await loadReportAssets(item,{roots:[dir]});assert.equal(assets.render_verified,false);assert.match(buildBoutiqueReviewHtml(item,{locale:'en',assets}),/Stale recheck/);
});
