const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const arg=n=>{const i=process.argv.indexOf(n);return i<0?(process.env['VA_M2_'+n.slice(2).replaceAll('-','_').toUpperCase()]||null):process.argv[i+1];};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const until=async(fn,label)=>{for(let i=0;i<200;i++){if(await fn())return;await sleep(50);}throw Error('Timed out: '+label);};
const root=path.resolve(__dirname,'..');
async function child(){
 const {app,BrowserWindow}=require('electron');fs.writeFileSync(path.join(arg('--evidence'),'bootstrap-'+arg('--phase')+'.log'),'entered child\n');let win;const evidence=arg('--evidence'),mode=arg('--mode'),phase=arg('--phase'),errors=[];fs.mkdirSync(evidence,{recursive:true});
 app.on('web-contents-created',(_e,wc)=>wc.on('console-message',e=>{if(e.level==='error'&&!/Autofill|GPU|favicon/.test(e.message))errors.push(e.message);}));
 try{
  await import('../src/main.js');await until(()=>{win=BrowserWindow.getAllWindows().find(w=>/index\.html/.test(w.webContents.getURL()));return win&&!win.webContents.isLoading();},'desktop');
  const js=s=>win.webContents.executeJavaScript(s);const cmd=(n,a={})=>js(`browserUI.command(${JSON.stringify(n)},${JSON.stringify(a)})`);
  await until(()=>js("Boolean(document.querySelector('#sop-autopilot [data-auto=start]')?.onclick)"),'autopilot UI');win.show();win.moveTop();win.setSize(1460,1000);win.webContents.setBackgroundThrottling(false);
  await cmd('set-panel-width',{width:590});await js("window.switchStudio('discovery')");
  if(phase==='pool'){
   assert.equal((await cmd('sop-autopilot-status')).gate.code,'final_confirmation');
   await cmd('sop-set-mode',{mode:'distribution'});await cmd('discovery-modal-open');
   let gallery;await until(()=>{gallery=BrowserWindow.getAllWindows().find(w=>/discovery-modal.html/.test(w.webContents.getURL()));return gallery&&!gallery.webContents.isLoading();},'restored safe pool');
   const gj=s=>gallery.webContents.executeJavaScript(s);await until(()=>gj("Boolean(document.querySelector('[data-auto=submit]') && !document.querySelector('[data-auto=submit]').hidden)"),'final confirmation UI');gallery.show();gallery.moveTop();gallery.webContents.setBackgroundThrottling(false);
   assert.equal(await gj("document.querySelector('[data-auto=submit]').disabled"),true);
   assert.equal(await gj("document.querySelectorAll('.card-pick input:checked').length"),1);
   assert.equal(await gj("document.querySelector('.card-pick input').disabled"),true,'safe-pool selection must match the confirmed payload');
   assert.equal(await gj("document.querySelector('#scope-main').disabled"),true,'collection scope stays bound to the authorized run');
   for(const locale of ['zh-CN','en'])for(const theme of ['light','dark']){
    await cmd('set-locale',{locale});await cmd('set-theme',{theme});await cmd('discovery-modal-open');await sleep(130);
    if(locale==='en')assert.equal(await gj("document.querySelector('.card-guard-row .guard-pill').textContent"),'🛡️ Screened');
    assert.match(await gj("document.querySelector('[data-auto=gate]').textContent"),locale==='en'?/Scope: all variants/:/采集范围：含全部变体/);
    fs.writeFileSync(path.join(evidence,`${mode}-${locale}-${theme}-safe-pool.png`),(await gallery.webContents.capturePage()).toPNG());
   }
   await gj("document.querySelector('[data-auto=decision]').click();document.querySelector('[data-auto=submit]').click()");
   await until(async()=>(await cmd('sop-autopilot-status')).gate?.code==='account_changed','unmatched test account blocked before submission');
   await cmd('sop-autopilot-control',{action:'cancel'});
   await cmd('discovery-modal-open',{result:{items:[{asin:'B0AUTO0006',title:'A different newly discovered product',rank:1,decision:'eligible',url:'https://www.amazon.com/dp/B0AUTO0006'}],observed:1}});
   await until(()=>gj("document.body.innerText.includes('A different newly discovered product')"),'fresh gallery after stop');
   assert.equal(await gj("[...document.querySelectorAll('.guard-pill')].some(n=>n.textContent.includes('Screened'))"),false,'an older run must not bless a new discovery result');
   assert.equal(await gj("document.querySelectorAll('.card-pick input:checked').length"),0,'stopping clears automatically selected items');
   assert.deepEqual(errors,[]);console.log('PASS restored safe-pool selection, four UI variants, consent and account identity guard');return;
  }
  if(phase==='restart'){
   const before=await cmd('sop-autopilot-status');assert.equal(before.state,'paused_user');assert(before.rows[0].stages.safesell_text);assert.equal(before.rows[0].stages.safesell_design,undefined);
   await cmd('sop-autopilot-control',{action:'resume'});await until(async()=>['completed','failed','paused_gate'].includes((await cmd('sop-autopilot-status')).state),'restart finish');const after=await cmd('sop-autopilot-status');assert.equal(after.state,'completed',JSON.stringify(after.gate));
   const cp=JSON.parse(fs.readFileSync(path.join(arg('--data-dir'),'sop-autopilot.json')));assert.equal(Object.values(cp.receipts).filter(r=>r.stage==='safesell_text'&&r.run_id==='restart-run').length,1);
   fs.writeFileSync(path.join(evidence,mode+'-restart.json'),JSON.stringify({before:before.state,after:after.state,spent:after.spent},null,2));console.log('PASS actual Electron restart; no duplicate text call');return;
  }
  await cmd('hub-save',{id:'safesellai',enabled:true,url:arg('--fixture'),token:'isolated-test'});await cmd('hub-save',{id:'sellerlens',enabled:true,url:arg('--fixture'),token:'isolated-test'});
  await cmd('sop-set-mode',{mode:'boutique'});const asin='B0AUTO0001';await cmd('sop-boutique-add',{item:{asin,title:'Drawer organizer',image:'https://m.media-amazon.com/images/I/fixture.jpg',price:35}});
  await js("document.querySelector('#sop-autopilot [data-auto=start]').click()");assert.equal(await js("document.querySelector('#sop-autopilot [data-auto=run]').disabled"),true);
  await js("document.querySelector('#sop-autopilot [data-auto=consent]').click();document.querySelector('#sop-autopilot [data-auto=run]').click()");
  await until(async()=>{const j=await cmd('sop-autopilot-status');return j&&['completed','failed','paused_gate'].includes(j.state);},'boutique SOP');let job=await cmd('sop-autopilot-status');assert.equal(job.state,'completed',JSON.stringify(job));assert.equal(job.spent,8);
  assert(fs.existsSync(job.rows[0].stages.sourcing.result.path));assert(fs.existsSync(job.rows[0].stages.export.result.path));assert(fs.existsSync(job.rows[0].stages.cad.result.files.stl));
  const matrix=[];
  for(const locale of ['zh-CN','en'])for(const theme of ['light','dark']){
    await cmd('set-locale',{locale});await cmd('set-theme',{theme});await js("document.getElementById('sop-autopilot').scrollIntoView({block:'start'})");await sleep(180);
    const text=await js("document.getElementById('sop-autopilot').innerText");if(locale==='en')assert.doesNotMatch(text,/[\u4e00-\u9fff]/);
    fs.writeFileSync(path.join(evidence,`${mode}-${locale}-${theme}-autopilot.png`),(await win.webContents.capturePage()).toPNG());matrix.push({locale,theme});
  }
  const widths=[];for(const width of [300,400,590]){
    await cmd('set-panel-width',{width});await js("document.querySelector('#sop-autopilot [data-auto=start]').click();document.getElementById('sop-autopilot').scrollIntoView({block:'start'})");await sleep(120);
    const bad=await js("[...document.querySelectorAll('#sop-autopilot button,#sop-autopilot input,#sop-autopilot label')].filter(e=>e.getBoundingClientRect().height>0&&!e.closest('[hidden]')&&e.scrollWidth>e.clientWidth+2).map(e=>e.outerHTML)");assert.deepEqual(bad,[]);widths.push({width,overflow:bad});
    fs.writeFileSync(path.join(evidence,`${mode}-narrow-${width}.png`),(await win.webContents.capturePage()).toPNG());await js("document.querySelector('#sop-autopilot [data-auto=start]').click()");
  }
  await cmd('set-panel-width',{width:590});
  await cmd('sop-boutique-add',{item:{asin:'B0AUTO0004',title:'High similarity tray',image:'https://m.media-amazon.com/images/I/high-fixture.jpg'}});
  await cmd('sop-autopilot-start',{mode:'boutique',asin:'B0AUTO0004',request_id:'high-run',approved:true,stages:['safesell']});
  await until(async()=>(await cmd('sop-autopilot-status'))?.gate?.code==='risk','design risk gate');await until(async()=>!(await cmd('sop-autopilot-status')).settling,'risk settled');
  await js("document.getElementById('sop-autopilot').scrollIntoView({block:'start'})");await sleep(100);
  assert.match(await js("document.querySelector('#sop-autopilot .auto-evidence').textContent"),/USD123456S1/);assert.equal(await js("document.querySelector('#sop-autopilot [data-auto=force]').disabled"),true);
  fs.writeFileSync(path.join(evidence,`${mode}-risk-gate.png`),(await win.webContents.capturePage()).toPNG());
  await js("document.querySelector('#sop-autopilot [data-auto=decision]').click();document.querySelector('#sop-autopilot [data-auto=reject]').click()");await until(async()=>(await cmd('sop-autopilot-status')).state==='completed','reject finishes');
  await cmd('sop-boutique-add',{item:{asin:'B0AUTO0005',title:'Budget test tray',image:'https://m.media-amazon.com/images/I/budget-fixture.jpg'}});
  await cmd('sop-autopilot-start',{mode:'boutique',asin:'B0AUTO0005',request_id:'budget-run',approved:true,stages:['safesell'],max_scoin_budget:1});
  await until(async()=>(await cmd('sop-autopilot-status'))?.gate?.code==='budget','budget gate');await until(async()=>!(await cmd('sop-autopilot-status')).settling,'budget settled');await sleep(100);
  fs.writeFileSync(path.join(evidence,`${mode}-budget-gate.png`),(await win.webContents.capturePage()).toPNG());
  await js("document.querySelector('#sop-autopilot [data-auto=budget]').value=100;document.querySelector('#sop-autopilot [data-auto=decision]').click();document.querySelector('#sop-autopilot [data-auto=resume]').click()");await until(async()=>(await cmd('sop-autopilot-status')).state==='completed','budget renewal');
  // Gallery is a separate BrowserWindow, never an overlay beneath the native web view.
  await cmd('sop-set-mode',{mode:'distribution'});await cmd('discovery-modal-open',{result:{items:[{asin:'B0AUTO0003',title:'Tray',rank:1,decision:'eligible',url:'https://www.amazon.com/dp/B0AUTO0003'}],account:{status:'connected',tenant_id:'fixture-only'},observed:1}});
  let gallery;await until(()=>{gallery=BrowserWindow.getAllWindows().find(w=>/discovery-modal.html/.test(w.webContents.getURL()));return gallery&&!gallery.webContents.isLoading();},'gallery');const gj=s=>gallery.webContents.executeJavaScript(s);
  await until(()=>gj("Boolean(document.querySelector('#gallery-autopilot [data-auto=start]')?.onclick)"),'gallery controls');gallery.show();gallery.moveTop();gallery.webContents.setBackgroundThrottling(false);
  await gj("document.querySelector('[data-auto=start]').click();document.querySelector('[data-auto=consent]').click();document.querySelector('[data-auto=run]').click()");
  await until(async()=>(await cmd('sop-autopilot-status'))?.gate?.code==='provider','no ERP authorization fails closed');
  await until(()=>gj("document.querySelector('[data-auto=gate]').textContent.includes('Service not ready')"),'visible provider gate');await sleep(120);assert.equal((await cmd('sop-autopilot-status')).spent,0);fs.writeFileSync(path.join(evidence,`${mode}-gallery-provider-gate.png`),(await gallery.webContents.capturePage()).toPNG());
  await assert.rejects(cmd('sellerstar-batch-start',{}),/AUTOPILOT_FINAL/);
  await cmd('sop-autopilot-control',{action:'cancel'});await cmd('discovery-modal-close');
  await cmd('sop-set-mode',{mode:'boutique'});await cmd('sop-boutique-add',{item:{asin:'B0AUTO0002',title:'Restart test tray',image:'https://m.media-amazon.com/images/I/restart-fixture.jpg'}});
  await cmd('sop-autopilot-start',{mode:'boutique',asin:'B0AUTO0002',request_id:'restart-run',approved:true,stages:['safesell']});
  await until(()=>{const d=JSON.parse(fs.readFileSync(path.join(arg('--data-dir'),'sop-autopilot.json')));return Object.values(d.receipts).some(r=>r.run_id==='restart-run'&&r.stage==='safesell_text'&&r.status==='claimed');},'in-flight text');
  await cmd('sop-autopilot-control',{action:'pause'});await until(async()=>!(await cmd('sop-autopilot-status')).settling,'paused call settles');job=await cmd('sop-autopilot-status');assert.equal(job.state,'paused_user');assert(job.rows[0].stages.safesell_text);assert(!job.rows[0].stages.safesell_design);
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(evidence,`${mode}-metrics.json`),JSON.stringify({matrix,widths,errors,version:(await cmd('state')).version,profile:arg('--data-dir')},null,2));console.log('PASS M2 Electron UI, boutique pipeline, gallery auth gate, pause, themes/locales/narrow widths');
 }catch(e){fs.writeFileSync(path.join(evidence,`${mode}-${phase}-failure.log`),String(e.stack));if(win)try{fs.writeFileSync(path.join(evidence,`${mode}-${phase}-failure.png`),(await win.webContents.capturePage()).toPNG());}catch{}throw e;}
}
if(process.versions.electron){const {app}=require('electron');child().then(()=>app.exit(0),e=>{console.error(e);app.exit(1);});}
else (async()=>{
 const {startSopFixture}=await import('./fixtures/sop-autopilot-server.js');const fixture=await startSopFixture();fixture.state.delay=500;
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'va-m2-desktop-')),evidence=arg('--evidence')||path.join(root,'evidence','milestone-2-20261129');fs.mkdirSync(evidence,{recursive:true});
 const mode=arg('--mode')||'internal';const env={...process.env,VA_SKIP_UPDATER:'1',VA_SKIP_ONBOARDING:"1"};delete env.ELECTRON_RUN_AS_NODE;
 try{for(const phase of ['first','restart','pool']){
 if(phase==='pool') {
  const {SopAutopilot}=await import('../src/sop-autopilot.js');const {createSafeSellSopProvider}=await import('../src/product-hub.js');const provider=createSafeSellSopProvider({url:fixture.url,token:'isolated-test'});
  const auto=new SopAutopilot({dataDir:profile,adapter:{identity:()=> 'fixture-account-for-ui-only',quote:stage=>stage.startsWith('safesell')?provider.quote(stage):{cost:0,balance:1000},execute:(stage,item)=>stage==='filter'?{eligible:true}:provider.scan(stage,item)}});
  auto.start({request_id:'pool-restore',approved:true,mode:'distribution',tenant_id:'fixture-only',items:[{asin:'B0AUTO0006',title:'Restored safe pool tray',url:'https://www.amazon.com/dp/B0AUTO0006',image:'https://m.media-amazon.com/images/I/pool-fixture.jpg',decision:'eligible'}]});await auto.settled();assert.equal(auto.status().gate.code,'final_confirmation');
 }
 const code=await new Promise((resolve,reject)=>{const fd=fs.openSync(path.join(evidence,mode+'-'+phase+'-process.log'),'w');const proc=spawn(require('electron'),[__filename,'--disable-gpu','--user-data-dir='+profile,'--data-dir',profile,'--download-dir',path.join(profile,'downloads'),'--port','0','--mode',mode],{env:{...env,VA_M2_FIXTURE:fixture.url,VA_M2_EVIDENCE:evidence,VA_M2_PHASE:phase},stdio:['ignore',fd,fd],windowsHide:true});proc.once('error',e=>{fs.closeSync(fd);reject(e)});proc.once('exit',code=>{fs.closeSync(fd);resolve(code)});});if(code!==0)throw Error('Electron phase '+phase+' exit '+code);}
 assert.equal(fixture.state.calls.filter(c=>c.args?.body?.brands?.[0]?.title==='Restart test tray').length,1);fs.writeFileSync(path.join(evidence,mode+'-mcp-calls.json'),JSON.stringify(fixture.state.calls,null,2));
 }finally{await fixture.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
