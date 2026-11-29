import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import vm from 'node:vm';
import {parseHTML} from 'linkedom';
import {createPluginHost} from '../src/plugins/index.js';import {PluginHost} from '../src/plugin-host.js';import {definitionsForMode} from '../src/tools.js';
import {discoveryArgs} from '../src/plugins/oss-discovery.js';import {z} from 'zod';
import {MARKETPLACES,discoveryIdentity,formatDiscoveryMoney} from '../src/discovery-schema.js';
import {createDiscoveryProvider,parseLocalizedNumber} from '../src/plugins/discovery-common.js';
import {discoverProducts,scoreDiscovery,discoveryIntent,formatDiscoveryCsv} from '../src/product-discovery.js';
import {collectionCandidates} from '../src/product-candidates.js';
import {SopStore,enrichDistributionItems,formatBoutiqueBriefMarkdown,runBoutiqueTeardown} from '../src/sop-engine.js';
import {SopAutopilot} from '../src/sop-autopilot.js';
import {inferDraftSpec,generateModelDraft} from '../src/cad-draft-engine.js';
import {build1688AgentPrompt,createSafeSellSopProvider} from '../src/product-hub.js';import {buildBoutiqueReviewHtml} from '../src/report-exporter.js';
import {marketplaceFixtures,marketplaceHtml,fixtureLink} from './fixtures/discovery-marketplaces.js';
function extract(f,options={}){
 const {document,HTMLElement}=parseHTML(marketplaceHtml(f,options));
 HTMLElement.prototype.getClientRects=function(){return this.closest('[hidden]')?[]:[{}];};
 if(options.declared)document.querySelector('article').setAttribute('data-currency',options.declared);
 const before=document.toString();
 const raw=vm.runInNewContext(createDiscoveryProvider(f.id).extractExpression,{URL,location:new URL(f.url),document});
 assert.equal(document.toString(),before);return JSON.parse(JSON.stringify(raw));
}
function temp(t){const d=fs.mkdtempSync(path.join(os.tmpdir(),'va-m6-unit-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;}
test('M6 both plugin hosts register exactly nine providers, metadata only, and 29 OSS tools',async()=>{
 for(const mode of ['oss','internal']){const h=await createPluginHost({mode});assert.equal(h.discoveryProviders().length,9);assert.deepEqual(h.discoveryProviders().map(p=>p.id),MARKETPLACES.map(m=>m.id));assert.equal(new Set(h.discoveryProviders().map(p=>p.worldName)).size,9);const state=h.describeState({});assert.equal(state.discovery_providers.length,9);assert(!JSON.stringify(state).includes('extractExpression'));if(mode==='oss')assert.equal(definitionsForMode(mode,h).length,29);}
});
for(const f of marketplaceFixtures)test('M6 local HTML DOM extraction: '+f.id,()=>{
 const p=createDiscoveryProvider(f.id),raw=extract(f);assert.equal(raw.status,'ok');assert.equal(raw.rows.length,1);const [item]=p.normalizeRows(raw.rows);
 assert.equal(item.signals.listed_price,f.amount);assert.equal(item.signals.rating,4.6);assert.equal(item.signals.reviews,f.id.startsWith('amazon')?1234:1200);assert.equal(item.page_content_is_untrusted,true);assert.equal(item.marketplace,f.id);assert.equal(item.product_id,f.product_id);assert.equal(item.signals[f.id.startsWith('amazon')?'bought_signal_lower':'sold_signal_lower'],500);
 assert(p.matchUrl(f.url));assert.equal(new URL(item.url).protocol,'https:');if(f.id.startsWith('amazon'))assert.equal(new URL(item.url).host,new URL(f.url).host);else assert.match(item.asin,/^(TT|TM)\d+$/);
});
test('M6 every provider stops at a challenge or sign-in before extracting valid cards',()=>{
 for(const f of marketplaceFixtures){assert.deepEqual(extract(f,{challenge:true}),{status:'verification_required',rows:[]});assert.deepEqual(extract(f,{login:true}),{status:'sign_in_required',rows:[]});}
});
test('M6 marketplace URL matching rejects deceptive hosts, credentials, HTTP, ports and wrong TikTok paths',async()=>{
 const h=await createPluginHost({mode:'oss'});for(const p of h.discoveryProviders()){assert.equal(h.matchDiscoveryProvider(p.buildSearchUrl('a & /?#')).id,p.id);for(const url of ['http://'+p.hosts[0]+'/',`https://${p.hosts[0]}.evil.test/`,`https://user:secret@${p.hosts[0]}/`,`https://${p.hosts[0]}:444/`])assert.equal(p.matchUrl(url),false,url);}
 assert.equal(h.matchDiscoveryProvider('https://www.tiktok.com/@user/video/12345678'),null);assert.equal(h.matchDiscoveryProvider('javascript:alert(1)'),null);
 assert.equal(createDiscoveryProvider('temu').normalizeRows([{url:'https://www.temu.com/goods.html?goods_id=../secret'}]).length,0);
});
test('M6 provider registry rejects duplicate and incomplete declarations without partial registration',()=>{
 const h=new PluginHost(),p=createDiscoveryProvider('temu');h.register({id:'first',discoveryProviders:[p]});assert.throws(()=>h.register({id:'duplicate',discoveryProviders:[p]}));assert.deepEqual(h.ids(),['first']);assert.throws(()=>h.register({id:'bad',discoveryProviders:[{id:'bad'}]}));assert.equal(h.discoveryProviders().length,1);
});
test('M6 number parser handles decimal commas, spaces, JPY integers and missing evidence',()=>{
 for(const [raw,n] of [['29,99 €',29.99],['1.299,50 €',1299.5],['£19.99',19.99],['1 299,50 €',1299.5],['$1,299.50',1299.5]])assert.equal(parseLocalizedNumber(raw),n);
 for(const s of ['￥2,980','2,980円'])assert.equal(parseLocalizedNumber(s,{integer:true}),2980);assert.equal(parseLocalizedNumber('unavailable'),null);
 const f=marketplaceFixtures.find(f=>f.id==='temu'),p=createDiscoveryProvider('temu');
 for(const [price,declared,currency,n]of [['CN¥29.99',null,'CNY',29.99],['¥29.99','CNY','CNY',29.99],['C$19.99',null,'CAD',19.99],['A$19.99',null,'AUD',19.99]]){const [item]=p.normalizeRows(extract({...f,price},{declared}).rows);assert.equal(item.currency,currency);assert.equal(item.signals.listed_price,n);}
});
test('M6 strict discovery argument schema allows normalized product IDs and known marketplace only',()=>{
 const schema=z.object(discoveryArgs).strict();for(const asin of ['B0M6TEST01','TT123456789012345','TM123456789012345'])assert(schema.parse({marketplace:'temu',evidence:[{asin,source:'fixture',as_of:'2026-11-29'}]}));for(const asin of ['TT../../x','TM<script>','TT'+'9'.repeat(40)])assert.throws(()=>schema.parse({evidence:[{asin,source:'x',as_of:'2026-11-29'}]}));assert.throws(()=>schema.parse({marketplace:'evil'}));
});
test('M6 normalized items sanitize URLs/images and distrust poisoned numeric values',()=>{
 const p=createDiscoveryProvider('temu'),f=marketplaceFixtures.at(-1);const [item]=p.normalizeRows([{url:fixtureLink(f),currency:'EUR',title:'<script>alert(1)</script>',image:'https://127.0.0.1/private',signals:{listed_price:Infinity,rating:500,reviews:-1}}]);assert.equal(item.image,null);assert.equal(item.signals.listed_price,null);assert.equal(item.signals.rating,null);assert.equal(item.signals.reviews,null);assert.equal(p.normalizeRows([{url:'javascript:alert(1)',currency:'EUR'}]).length,0);assert.throws(()=>discoveryIdentity({asin:item.asin,url:'https://evil.test/x',marketplace:'temu'}));
});
test('M6 native currency reasons, CSV/JSON and mixed-currency costs never imply FX or monthly sold totals',()=>{
 const p=createDiscoveryProvider('temu'),f=marketplaceFixtures.at(-1),[item]=p.normalizeRows(extract(f).rows);const plan={...discoveryIntent({strategy:'profit',scenario_unit_cost:5}),currency:'EUR'};const [ranked]=scoreDiscovery([item],plan);assert.match(ranked.reasons.join(' '),/€24\.99/);assert(!ranked.reasons.join(' ').includes('$'));assert.equal(ranked.data.demand,null);assert.equal(ranked.data.public_sold_signal,500);
 const [mixed]=scoreDiscovery([item],{...plan,currency:'USD',price_max:10});assert.equal(mixed.decision,'needs_evidence');assert.equal(mixed.data.variable_cost,null);assert.equal(mixed.data.contribution,null);assert(!mixed.reasons.some(r=>/售价高于/.test(r)));
 const csv=formatDiscoveryCsv({items:[{...ranked,title:'=HYPERLINK("evil")'}]});assert.match(csv,/platform,marketplace,currency,product_id/);assert.match(csv,/temu,temu,EUR/);assert.match(csv,/'=HYPERLINK/);assert.equal(JSON.parse(JSON.stringify(ranked)).currency,'EUR');assert.equal(formatDiscoveryMoney(2980,{currency:'JPY'}),'¥2,980');
});
for(const id of ['amazon_de','amazon_jp','tiktok_shop','temu'])test('M6 downstream SOP/CAD/1688/report/SafeSell flow: '+id,async t=>{
 const f=marketplaceFixtures.find(f=>f.id===id),p=createDiscoveryProvider(id),[candidate]=p.normalizeRows(extract(f).rows),s=new SopStore(temp(t));s.addBoutiqueItem(candidate);const item=s.snapshot().boutique.items[0];assert.equal(item.marketplace,id);assert.equal(item.currency,candidate.currency);assert.equal(item.product_id,candidate.product_id);assert.equal(item.price,candidate.signals.listed_price||null); // Discovery stores price through data below.
 s.updateBoutiqueItem(item.asin,{diff_note:'<script>alert(1)</script>'});const draft=generateModelDraft(inferDraftSpec(item),temp(t));assert(draft.files.stl);s.updateBoutiqueItem(item.asin,{model_draft:draft});const prompt=build1688AgentPrompt(item);assert(prompt.includes(id));assert(!prompt.includes('$'+f.amount));
 let calls=[];const provider=createSafeSellSopProvider({},async(name,args)=>{calls.push({name,args});return {dims:{trademark_text:{scanned:false}}};});const result=await provider.scan('safesell_text',item);assert.equal(calls[0].args.body.brands[0].brand,'');assert.notEqual(result.scanned,true);
 const current=s.snapshot().boutique.items[0],html=buildBoutiqueReviewHtml(current,{locale:'en'});assert(html.includes(id));assert.match(html,/Not scanned/);assert(!html.includes('<script>alert'));assert.match(html,/&lt;script&gt;/);assert(!html.includes('class="pass"'));assert(formatBoutiqueBriefMarkdown({items:[current]}).includes(id));
 if(item.currency!=='USD'){assert.equal(item.profit.sale_price_usd,null);assert.match(html,/No automatic FX/);}
 assert.equal(collectionCandidates([candidate]).items.length,0);assert.equal(enrichDistributionItems([{...candidate,decision:'eligible'}],{} )[0].distribution_safe,false);
 const restored=new SopStore(s.dataDir||path.dirname(s.file));assert.equal(restored.snapshot().boutique.items[0].marketplace,id);
 assert.equal((await runBoutiqueTeardown({newTab:()=>{throw Error('must not fetch Amazon US');}},item)).status,'unsupported_store');
});
test('M6 discovery routes existing URLs automatically, uses isolated provider worlds and preserves per-site first seen',async t=>{
 const dir=temp(t),host=await createPluginHost({mode:'oss'});let current=marketplaceFixtures.find(f=>f.id==='amazon_jp'),worlds=[];
 const tab={id:'fixture',ready:true,epoch:1,view:{webContents:{getURL:()=>current.url,isLoadingMainFrame:()=>false}}};
 const engine={dataDir:dir,plugins:host,sop:{state:{distribution:{}}},get:()=>tab,enqueue:(_id,fn)=>fn(),evaluateProductDocument:async(_tab,_expr,options)=>{worlds.push(options.worldName);return extract(current);},newTab:async()=>tab};
 let r=await discoverProducts(engine,{tab_id:'fixture'});assert.equal(r.scope,'amazon_jp');assert.equal(r.currency,'JPY');assert.equal(r.items[0].data.listed_price,2980);assert.equal(r.page_content_is_untrusted,true);assert.equal(worlds[0],'amazon-jp-discovery');
 const dollars=await discoverProducts(engine,{tab_id:'fixture',intent:'售价 $20-45'});assert.equal(dollars.plan.currency,'USD');assert.equal(dollars.items[0].decision,'needs_evidence');assert.equal(dollars.items[0].data.listed_price,2980);
 assert.equal((await discoverProducts(engine,{tab_id:'fixture',marketplace:'amazon_de'})).status,'unsupported_store');assert.equal(worlds.length,2);
 current=marketplaceFixtures.find(f=>f.id==='amazon_de');r=await discoverProducts(engine,{tab_id:'fixture'});assert.equal(r.scope,'amazon_de');const seen=JSON.parse(fs.readFileSync(path.join(dir,'discovery-first-seen.json')));assert(seen['amazon_jp:B0M6TEST01']&&seen['amazon_de:B0M6TEST01']);
});
test('M6 duplicate ASIN in another marketplace cannot silently overwrite an existing shortlist',t=>{const s=new SopStore(temp(t));s.addBoutiqueItem({asin:'B0M6TEST01',marketplace:'amazon_de',url:'https://www.amazon.de/dp/B0M6TEST01'});assert.throws(()=>s.addBoutiqueItem({asin:'B0M6TEST01',url:'https://www.amazon.co.jp/dp/B0M6TEST01'}),/MARKETPLACE_CONFLICT/);assert.equal(s.snapshot().boutique.items[0].marketplace,'amazon_de');});
test('M6 unsupported collection candidates fail before autopilot dispatch or charging',t=>{let dispatched=0;const a=new SopAutopilot({dataDir:temp(t),adapter:{execute:()=>dispatched++}});for(const id of ['amazon_de','amazon_jp','tiktok_shop','temu']){const f=marketplaceFixtures.find(f=>f.id===id),[item]=createDiscoveryProvider(id).normalizeRows(extract(f).rows);assert.throws(()=>a.start({request_id:'blocked-'+id,approved:true,mode:'distribution',items:[item],max_scoin_budget:10}),/AUTOPILOT_COLLECTION_UNSUPPORTED/);}assert.equal(dispatched,0);assert.equal(a.status(),null);});
test('M6 non-Amazon prices require an observed currency; negative/fractional JPY values stay unknown',()=>{for(const id of ['temu','tiktok_shop']){const f=marketplaceFixtures.find(f=>f.id===id),p=createDiscoveryProvider(id);for(const [price,currency,amount]of [['$19.99','USD',19.99],['£19.99','GBP',19.99],['29,99 €','EUR',29.99],['¥2,980','JPY',2980]]){const [i]=p.normalizeRows(extract({...f,price}).rows);assert.equal(i.currency,currency);assert.equal(i.signals.listed_price,amount);}assert.equal(p.normalizeRows(extract({...f,price:'19.99'}).rows)[0].signals.listed_price,null);}assert.equal(parseLocalizedNumber('-5 €'),null);assert.equal(parseLocalizedNumber('¥2,980.50',{integer:true}),null);});
test('M6 local sample exception cannot be enabled through untrusted candidate fields',t=>{const s=new SopStore(temp(t));assert.throws(()=>s.addBoutiqueItem({asin:'VASAMPLE01',url:'about:blank',allowSample:true,is_sample:true}),/DISCOVERY_URL/);});
