const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),{spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..'),arg=n=>{const i=process.argv.indexOf(n);return i>=0?process.argv[i+1]:null;},sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){for(let i=0;i<250;i++){if(await fn())return;await sleep(60);}throw Error('Timed out: '+label);}
async function verify(){
 const {app,BrowserWindow,session}=require('electron');await app.whenReady();const mode=arg('--mode')||'internal',evidence=arg('--evidence'),errors=[],requests=[];let win;
 const {marketplaceFixtures,marketplaceHtml}=await import('./fixtures/discovery-marketplaces.js'),{formatDiscoveryMoney}=await import('../src/discovery-schema.js');
 const image='<svg xmlns="http://www.w3.org/2000/svg" width="500" height="300" viewBox="0 0 500 300"><rect width="500" height="300" fill="#e8edf1"/><path d="M80 70h340v170H80z" fill="#78909c"/><path d="M95 85h310v140H95z" fill="#bdcbd4"/><path d="M250 85v140M95 155h310" fill="none" stroke="#78909c" stroke-width="12"/><text x="150" y="275" fill="#425766" font-family="sans-serif" font-size="16">Local fixture organizer</text></svg>';
 const respond=req=>{
  requests.push(req.url);const u=new URL(req.url);if(u.pathname.endsWith('.png'))return new Response(image,{headers:{'content-type':'image/svg+xml'}});
  const f=marketplaceFixtures.find(f=>new URL(f.url).host===u.host)||(u.host==='www.tiktok.com'?marketplaceFixtures.find(f=>f.id==='tiktok_shop'):null);
  if(!f)return new Response('Blocked non-fixture host',{status:403});return new Response(marketplaceHtml(f,{challenge:u.searchParams.has('verify'),login:u.searchParams.has('login')}),{headers:{'content-type':'text/html; charset=utf-8'}});
 };
 // Main UI/gallery use defaultSession; site WebContentsViews use a partition.
 // Intercept both, including all image requests: no fixture may escape to the Internet.
 await session.fromPartition('persist:internal-browser').protocol.handle('https',respond);
 await session.defaultSession.protocol.handle('https',respond);
 app.on('web-contents-created',(_e,wc)=>wc.on('console-message',e=>{if(e.level==='error'&&!/Autofill|GPU|favicon/.test(e.message))errors.push(e.message);}));
 try{
  const main=await import('../src/main.js');await until(()=>{win=BrowserWindow.getAllWindows().find(w=>/index\.html/.test(w.webContents.getURL()));return win&&!win.webContents.isLoading();},'main');win.show();win.moveTop();win.setSize(1480,1050);win.webContents.setBackgroundThrottling(false);
  const {engine}=main.desktopTestRuntime(),js=s=>win.webContents.executeJavaScript(s),cmd=(n,a={})=>js(`browserUI.command(${JSON.stringify(n)},${JSON.stringify(a)})`);
  await until(()=>js("Boolean(document.getElementById('discovery-marketplace')?.onchange)"),'marketplace UI');await cmd('set-panel-width',{width:590});await cmd('sop-set-mode',{mode:'boutique'});await js("window.switchStudio('discovery')");assert.equal(await js("document.getElementById('discovery-marketplace').options.length"),9);
  const open=async url=>{const tab=await cmd('new',{url});await until(()=>{const w=engine.get(tab.id).view.webContents;return !w.isLoadingMainFrame()&&engine.get(tab.id).ready;},'fixture loaded');return tab;};
  const results={};for(const f of marketplaceFixtures){const tab=await open(f.url);const r=await cmd('product-discovery',{tab_id:tab.id});assert.equal(r.status,'ok',f.id);assert.equal(r.scope,f.id);assert.equal(r.items[0].data.listed_price,f.amount);assert.equal(r.items[0].page_content_is_untrusted,true);assert.equal(r.items[0].data.listed_price_display,formatDiscoveryMoney(f.amount,r.items[0]));results[f.id]=r;
   const wc=engine.get(tab.id).view.webContents;assert.equal(await wc.executeJavaScript("window.discoveryHostEscape='page-owned';window.discoveryHostEscape"), 'page-owned');assert.equal(await engine.evaluateProductDocument(engine.get(tab.id),'typeof window.discoveryHostEscape',{worldName:engine.plugins.getDiscoveryProvider(f.id).worldName}),'undefined');
   for(const kind of ['verify','login']){const gated=await open(f.url+'&'+kind+'=1');const response=await cmd('product-discovery',{tab_id:gated.id});assert.equal(response.status,kind==='verify'?'verification_required':'sign_in_required',f.id);assert.deepEqual(response.items,[]);engine.closeTab(gated.id);}
   engine.closeTab(tab.id);
  }
  const matrix=[];
  for(const locale of ['zh-CN','en'])for(const theme of ['light','dark']){
   await cmd('set-locale',{locale});await cmd('set-theme',{theme});await cmd('set-panel-width',{width:590});await js("window.switchStudio('discovery');document.getElementById('discovery-marketplace').value='amazon_jp';document.getElementById('discovery-marketplace').dispatchEvent(new Event('change'));document.getElementById('discovery-intent').value='';document.getElementById('discovery-keyword').value='tray';document.getElementById('discovery-search').click()");
   let gallery;await until(()=>{gallery=BrowserWindow.getAllWindows().find(w=>/discovery-modal\.html/.test(w.webContents.getURL()));return gallery&&!gallery.webContents.isLoading();},'search gallery');gallery.webContents.setBackgroundThrottling(false);let gj=s=>gallery.webContents.executeJavaScript(s);
   await until(()=>gj("document.getElementById('d-price').textContent==='¥2,980'"),'JPY UI');assert.match(await gj("document.getElementById('d-asin').textContent"),/amazon_jp/);await gj("browserUI.command('discovery-modal-close')");await until(()=>gallery.isDestroyed(),'close gallery');
   await js("document.getElementById('discovery-marketplace-label').scrollIntoView({block:'center'})");await sleep(100);fs.writeFileSync(path.join(evidence,`${mode}-${locale}-${theme}-marketplace.png`),(await win.webContents.capturePage()).toPNG());
   const mixed={status:'ok',marketplace:'multi',plan:{keyword:'Local multi-marketplace fixture'},observed_count:4,excluded_count:0,items:['amazon_de','amazon_jp','tiktok_shop','temu'].flatMap(id=>results[id].items),page_content_is_untrusted:true};
   await cmd('discovery-modal-open',{result:mixed});await until(()=>{gallery=BrowserWindow.getAllWindows().find(w=>/discovery-modal\.html/.test(w.webContents.getURL()));return gallery&&!gallery.webContents.isLoading();},'multi gallery');gallery.show();gallery.moveTop();gallery.setSize(1250,850);gallery.webContents.setBackgroundThrottling(false);gj=s=>gallery.webContents.executeJavaScript(s);
   await until(()=>gj("document.querySelectorAll('.product-card').length===4"),'multi cards');await until(()=>gj("[...document.querySelectorAll('.card-thumb')].length===4&&[...document.querySelectorAll('.card-thumb')].every(i=>i.naturalWidth>0)"),'local gallery images');const prices=await gj("[...document.querySelectorAll('.card-price')].map(e=>e.textContent)");assert.deepEqual(prices,['€1,299.50','¥2,980','£19.99','€29.99']);
   // Reuse the UI add action, retain metadata, and prove unsupported collection has no checkbox.
   for(const [index,id]of ['amazon_de','amazon_jp','tiktok_shop','temu'].entries()){
    const item=results[id].items[0],existing=(await cmd('state')).sop.boutique.items.find(i=>i.asin===item.asin);if(existing&&existing.marketplace!==id)await cmd('sop-boutique-remove',{asin:item.asin});
    await gj(`document.querySelectorAll('.product-card')[${index}].click();document.getElementById('btn-boutique-toggle').click()`);await until(async()=>{const i=(await cmd('state')).sop.boutique.items.find(i=>i.asin===item.asin);return i&&i.marketplace===id;},'shortlist '+id);
    const added=(await cmd('state')).sop.boutique.items.find(i=>i.asin===item.asin);assert.equal(added.currency,item.currency);assert.equal(added.product_id,item.product_id);
    if(locale==='zh-CN'&&theme==='light'){const draft=await cmd('sop-cad-generate',{asin:item.asin,engine:'builtin'});assert.equal(draft.ok,true);const exported=await cmd('sop-boutique-export-html',{asin:item.asin});const html=fs.readFileSync(exported.path,'utf8');assert(html.includes(id));assert(!html.includes('class="pass"'));fs.copyFileSync(exported.path,path.join(evidence,mode+'-'+id+'-review.html'));}
    if(id==='temu'){await until(()=>js("document.getElementById('bt-active-meta').textContent.includes('temu')&&document.getElementById('bt-active-meta').textContent.includes('€29.99')"),'native currency in workbench');await js("document.getElementById('bt-active-meta').scrollIntoView({block:'center'})");await sleep(90);fs.writeFileSync(path.join(evidence,`${mode}-${locale}-${theme}-workbench.png`),(await win.webContents.capturePage()).toPNG());}
    await cmd('sop-boutique-remove',{asin:item.asin});
   }
   await sleep(120);fs.writeFileSync(path.join(evidence,`${mode}-${locale}-${theme}-gallery.png`),(await gallery.webContents.capturePage()).toPNG());
   await gj("document.getElementById('m-distribution').click()");await until(()=>gj("document.getElementById('m-distribution').classList.contains('active')"),'distribution UI');assert.equal(await gj("document.querySelectorAll('.card-pick input').length"),0);assert.equal(await gj("document.getElementById('btn-collect-selected').hidden"),true);assert.equal(await gj("document.getElementById('gallery-autopilot').hidden"),true);
   await gj("browserUI.command('discovery-modal-close')");await until(()=>gallery.isDestroyed(),'gallery closed');await cmd('sop-set-mode',{mode:'boutique'});
   for(const width of [300,400,590]){await cmd('set-panel-width',{width});await sleep(90);const overflow=await js("['discovery-marketplace','discovery-currency-note'].filter(id=>{const e=document.getElementById(id);return e.scrollWidth>e.clientWidth+2;})");assert.deepEqual(overflow,[]);}
   matrix.push({locale,theme});
  }
  assert.deepEqual(errors,[]);assert.equal(engine.toolDefinitions().length,mode==='oss'?29:40);
  fs.writeFileSync(path.join(evidence,mode+'-m6-metrics.json'),JSON.stringify({matrix,errors,marketplaces:Object.keys(results),fixtures_only:true,requests,tools:engine.toolDefinitions().length,version:(await cmd('state')).version,profile:arg('--data-dir')},null,2));console.log('PASS M6 real Electron: 9 provider fixtures, challenge/login hard stops, native currencies, 4 downstream shortlists/CAD/reports, selector/gallery four locale/themes, unsupported collection denied');
 }catch(e){fs.writeFileSync(path.join(evidence,mode+'-m6-failure.log'),e.stack);if(win)try{fs.writeFileSync(path.join(evidence,mode+'-m6-failure.png'),(await win.webContents.capturePage()).toPNG());}catch{}throw e;}
}
if(process.versions.electron){const {app}=require('electron');verify().then(()=>app.exit(0),e=>{console.error(e);app.exit(1);});}else{
 const evidence=arg('--evidence')||path.join(root,'evidence','milestone-6-plugins-20261129');fs.mkdirSync(evidence,{recursive:true});const dir=fs.mkdtempSync(path.join(os.tmpdir(),'va-m6-electron-')),env={...process.env,VA_SKIP_UPDATER:'1',VA_SKIP_ONBOARDING:'1'};delete env.ELECTRON_RUN_AS_NODE;
 const fd=fs.openSync(path.join(evidence,(arg('--mode')||'internal')+'-m6-electron.log'),'w');const child=spawn(require('electron'),[__filename,'--disable-gpu','--user-data-dir='+dir,'--data-dir',dir,'--download-dir',path.join(dir,'downloads'),'--port','0','--mode',arg('--mode')||'internal','--evidence',evidence],{env,stdio:['ignore',fd,fd],windowsHide:true});child.on('error',e=>{console.error(e);process.exitCode=1;});child.on('exit',code=>{fs.closeSync(fd);process.exitCode=code??1;});
}
