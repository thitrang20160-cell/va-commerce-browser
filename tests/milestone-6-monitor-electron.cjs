const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),{spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..'),arg=n=>{const i=process.argv.indexOf(n);return i>=0?process.argv[i+1]:null;},sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){for(let i=0;i<300;i++){if(await fn())return;await sleep(60);}throw Error('Timed out: '+label);}
async function verify(){
 const {app,BrowserWindow,session}=require('electron');await app.whenReady();const mode=arg('--mode')||'internal',evidence=arg('--evidence'),errors=[],requests=[];let win,monitor,revision=0,gate=null,now=Date.now();
 const {monitorProducts,monitorHtml}=await import('./fixtures/monitor-products.js');
 const respond=req=>{requests.push(req.url);const url=new URL(req.url),f=monitorProducts.find(p=>new URL(p.url).hostname===url.hostname);return new Response(f?monitorHtml(f,{revision,gate}):'No fixture',{status:f?200:403,headers:{'content-type':'text/html; charset=utf-8'}});};
 await session.fromPartition('persist:internal-browser').protocol.handle('https',respond);await session.defaultSession.protocol.handle('https',respond);
 app.on('web-contents-created',(_e,wc)=>wc.on('console-message',e=>{if(e.level==='error'&&!/Autofill|GPU|favicon/.test(e.message))errors.push(e.message);}));
 try{
  const main=await import('../src/main.js');await until(()=>{win=BrowserWindow.getAllWindows().find(w=>/index\.html/.test(w.webContents.getURL()));return win&&!win.webContents.isLoading()&&main.desktopTestRuntime().asinMonitor;},'main');
  const {engine,asinMonitor,updater}=main.desktopTestRuntime();assert.equal(asinMonitor.suppressed,true);assert.equal(asinMonitor.timer,undefined);asinMonitor.now=()=>now;
  const js=s=>win.webContents.executeJavaScript(s),cmd=(n,a={})=>js(`browserUI.command(${JSON.stringify(n)},${JSON.stringify(a)})`);
  await until(()=>js("Boolean(document.getElementById('monitor-open').onclick)"),'entry');win.show();win.setSize(1480,1000);win.webContents.setBackgroundThrottling(false);
  await cmd('set-panel-width',{width:590});await cmd('sop-set-mode',{mode:'boutique'});await cmd('sop-boutique-add',{item:{...monitorProducts[0],title:'Local organizer · 重点商品'}});
  await js("window.switchStudio('discovery')");
  await until(()=>js("!document.getElementById('boutique-detail').hidden&&document.getElementById('bt-monitor-add').getClientRects().length>0&&document.getElementById('bt-active-title').textContent.includes('Local organizer')"),'visible selected boutique product');await js("document.getElementById('bt-monitor-add').click()");
  await until(()=>{monitor=BrowserWindow.getAllWindows().find(w=>/asin-monitor\.html/.test(w.webContents.getURL()));return monitor&&!monitor.webContents.isLoading();},'monitor independent window');monitor.webContents.setBackgroundThrottling(false);
  const mj=s=>monitor.webContents.executeJavaScript(s),mc=(n,a={})=>mj(`browserUI.command(${JSON.stringify(n)},${JSON.stringify(a)})`);await until(()=>mj("document.querySelectorAll('.watch').length===1"),'boutique add');
  await mc('monitor-close');await until(()=>monitor.isDestroyed(),'initial close');
  await js("window.switchStudio('workspace')");
  // Electron native input needs the owning window AND its WebContents focused.
  win.show();win.focus();win.webContents.focus();await until(()=>win.isFocused(),'foreground owner for native click');
  await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  const entry=await js("(()=>{const b=document.getElementById('monitor-open'),r=b.getBoundingClientRect();return {visible:b.getClientRects().length>0,x:r.x+r.width/2,y:r.y+r.height/2,inHeader:b.parentElement.tagName==='HEADER'};})()");assert(entry.visible&&entry.inHeader);assert(entry.y<50);
  win.webContents.sendInputEvent({type:'mouseDown',x:Math.round(entry.x),y:Math.round(entry.y),button:'left',clickCount:1});win.webContents.sendInputEvent({type:'mouseUp',x:Math.round(entry.x),y:Math.round(entry.y),button:'left',clickCount:1});
  await until(()=>{monitor=BrowserWindow.getAllWindows().find(w=>/asin-monitor\.html/.test(w.webContents.getURL()));return monitor&&!monitor.webContents.isLoading();},'real chrome entry click');monitor.webContents.setBackgroundThrottling(false);
  await assert.rejects(()=>mc('updater-install'),/Invalid UI sender/);await assert.rejects(()=>mc('new',{url:monitorProducts[0].url}),/Invalid UI sender/);
  updater.busy=true;assert.equal((await mc('monitor-run')).result.status,'skipped_busy');updater.busy=false;assert.equal(requests.length,0);
  for(const p of monitorProducts.slice(1)){await mj(`document.getElementById('marketplace').value=${JSON.stringify(p.marketplace)};document.getElementById('product').value=${JSON.stringify(p.url)};document.getElementById('add-form').requestSubmit()`);await until(()=>mj(`document.querySelectorAll('.watch').length===${monitorProducts.indexOf(p)+1}`),'add '+p.marketplace);}
  // A real visible foreground tab stays selected throughout background fixture navigation.
  const front=await cmd('new',{url:monitorProducts[0].url});await until(()=>engine.get(front.id).ready,'foreground');const baselineTabs=engine.tabs.size,active=engine.active;
  const calls=[];const evaluate=engine.evaluateProductDocument.bind(engine);engine.evaluateProductDocument=async(t,expression,opts)=>{calls.push(opts.worldName);try{assert.notEqual(engine.active,t.id);assert.equal(engine.active,active);const result=await evaluate(t,expression,opts);if(result?.status!=='ok')fs.writeFileSync(path.join(evidence,mode+'-monitor-read-diagnostic.json'),JSON.stringify(result));return result;}catch(e){fs.writeFileSync(path.join(evidence,mode+'-monitor-read-diagnostic.log'),e.stack);throw e;}};
  for(const p of monitorProducts){const result=await mc('monitor-run',{key:p.marketplace+':'+p.asin});assert.equal(result.result.status,'ok',p.marketplace);assert.equal(result.result.checked,1);assert.equal(engine.tabs.size,baselineTabs);assert.equal(engine.active,active);}
  now+=3600000;revision=1;for(const p of monitorProducts)await mc('monitor-run',{key:p.marketplace+':'+p.asin});assert.equal(asinMonitor.snapshot().alerts.length,25);assert.equal(asinMonitor.summary().unread,25);assert(calls.every(w=>w==='asin-monitor'));
  // Monitor blocks updater restart even when no other customer job is running.
  asinMonitor.running=true;assert(updater.getActiveBlockers().includes('product_monitor'));const refused=await cmd('updater-install');assert.equal(refused.code,'UPDATE_BLOCKED_BUSY');assert(refused.blockers.includes('product_monitor'));assert.equal(updater.installing,false);asinMonitor.running=false;
  const firstKey=monitorProducts[0].marketplace+':'+monitorProducts[0].asin,history=JSON.stringify(asinMonitor.get(firstKey).history);now+=3600000;gate='verification_required';const before=requests.length;const gated=await mc('monitor-run');assert.equal(gated.result.status,'verification_required');assert.equal(requests.length-before,1);assert.equal(JSON.stringify(asinMonitor.get(firstKey).history),history);assert.equal(asinMonitor.get(firstKey).status,'needs_attention');
  const matrix=[];
  for(const locale of ['zh-CN','en'])for(const theme of ['light','dark']){
   await cmd('set-locale',{locale});await cmd('set-theme',{theme});await until(()=>mj(`document.documentElement.dataset.theme===${JSON.stringify(theme)}&&document.documentElement.lang===${JSON.stringify(locale==='en'?'en':'zh-CN')}`),'theme locale');monitor.show();monitor.moveTop();monitor.setSize(1180,900);
   await mj(`document.querySelectorAll('.watch')[2].click()`);await until(()=>mj("document.querySelector('.chart strong').textContent==='¥3,580'"),'JPY price');assert.equal(await mj("document.querySelectorAll('.chart svg').length"),3);assert.equal(await mj("document.querySelectorAll('.timeline.unread').length"),25);assert.equal(await mj("document.querySelectorAll('.chart svg polyline').length"),3);
   await cmd('set-panel-width',{width:590});monitor.hide();win.show();win.moveTop();
   await until(()=>js(`document.documentElement.dataset.theme===${JSON.stringify(theme)}&&document.getElementById('monitor-open').textContent.includes('25')&&document.getElementById('monitor-open').getClientRects().length>0`),'paintable native-theme unread badge');
   await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
   await js('Promise.all(document.getAnimations().filter(a=>a.effect?.getComputedTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})))');
   fs.writeFileSync(path.join(evidence,`${mode}-${locale}-${theme}-monitor-entry.png`),(await win.webContents.capturePage()).toPNG());monitor.show();monitor.moveTop();
   await sleep(100);fs.writeFileSync(path.join(evidence,`${mode}-${locale}-${theme}-monitor-trends.png`),(await monitor.webContents.capturePage()).toPNG());
   await mj("document.querySelectorAll('.watch')[0].click()");await until(()=>mj("Boolean(document.querySelector('#detail .attention'))"),'challenge attention');await sleep(100);fs.writeFileSync(path.join(evidence,`${mode}-${locale}-${theme}-monitor-attention.png`),(await monitor.webContents.capturePage()).toPNG());
   await mj("document.getElementById('settings').open=true;document.getElementById('settings').scrollIntoView({block:'start'})");await sleep(120);fs.writeFileSync(path.join(evidence,`${mode}-${locale}-${theme}-monitor-settings.png`),(await monitor.webContents.capturePage()).toPNG());
   for(const width of [680,900,1180]){monitor.setSize(width,900);await sleep(80);assert.equal(await mj("document.documentElement.scrollWidth>innerWidth+1"),false);}
   monitor.setSize(1180,900);await mj("document.getElementById('settings').open=false;window.scrollTo(0,0)");
   for(const width of [300,400,590]){await cmd('set-panel-width',{width});await sleep(80);assert.equal(await js("document.querySelector('.sop-topbar').scrollWidth>document.querySelector('.sop-topbar').clientWidth+1"),false);}
   matrix.push({locale,theme});
  }
  for(const format of ['csv','json']){const exported=await mc('monitor-export',{format});assert.equal(exported.rows,10);assert(fs.existsSync(exported.path));fs.copyFileSync(exported.path,path.join(evidence,mode+'-monitor-trends.'+format));}
  await mj("document.getElementById('read-all').click()");await until(()=>asinMonitor.summary().unread===0,'mark read');await until(()=>js("!document.getElementById('monitor-open').classList.contains('has-unread')"),'badge clear');
  await mc('monitor-settings',{notifications:false,interval_minutes:1440});assert.equal(asinMonitor.state.settings.notifications,false);
  gate=null;await mc('monitor-boutique',{key:'temu:TM200001'});assert.equal(engine.sop.snapshot().boutique.items.find(i=>i.asin==='TM200001').marketplace,'temu');
  assert.deepEqual(errors,[]);assert.equal(engine.toolDefinitions().length,mode==='oss'?29:40);
  const stored=JSON.parse(fs.readFileSync(asinMonitor.file));assert.equal(stored.items.length,5);assert(!JSON.stringify(stored).includes('<html'));assert.equal(engine.active,active);
  fs.copyFileSync(asinMonitor.file,path.join(evidence,mode+'-monitor-store.json'));fs.writeFileSync(path.join(evidence,mode+'-monitor-metrics.json'),JSON.stringify({matrix,errors,requests,tools:engine.toolDefinitions().length,version:JSON.parse(fs.readFileSync(path.join(root,'package.json'))).version,storage_bytes:asinMonitor.summary().storage_bytes,background_focus_preserved:true,challenge_stopped_sweep:true,strict_ipc:true,fixtures_only:true,profile:arg('--data-dir')},null,2));
  await cmd('monitor-open');await until(()=>monitor.isVisible(),'reopen');await mc('monitor-close');await until(()=>monitor.isDestroyed(),'close safely');asinMonitor.close();assert.equal(asinMonitor.timer,null);
  console.log('PASS M6b real Electron: background isolated-world reads, native currency trends, 25 alerts, entire-sweep challenge stop, IPC/export/boutique/badge, four locale/themes and narrow layouts');
 }catch(e){fs.writeFileSync(path.join(evidence,mode+'-monitor-failure.log'),e.stack);if(win&&!win.isDestroyed()){fs.writeFileSync(path.join(evidence,mode+'-monitor-main-failure.png'),(await win.webContents.capturePage()).toPNG());fs.writeFileSync(path.join(evidence,mode+'-monitor-main-diagnostic.json'),JSON.stringify(await win.webContents.executeJavaScript("({message:document.getElementById('bt-m3-message').textContent,title:document.getElementById('bt-active-title').textContent,handler:typeof document.getElementById('bt-monitor-add').onclick,disabled:document.getElementById('bt-monitor-add').disabled})")));}if(monitor&&!monitor.isDestroyed())fs.writeFileSync(path.join(evidence,mode+'-monitor-failure.png'),(await monitor.webContents.capturePage()).toPNG());throw e;}
}
if(process.versions.electron){const {app}=require('electron');verify().then(()=>app.exit(0),e=>{console.error(e);app.exit(1);});}else{
 const evidence=arg('--evidence')||path.join(root,'evidence','milestone-6-monitor-20261129');fs.mkdirSync(evidence,{recursive:true});const dir=fs.mkdtempSync(path.join(os.tmpdir(),'va-monitor-electron-')),env={...process.env,VA_SKIP_UPDATER:'1',VA_SKIP_ONBOARDING:'1',VA_SKIP_MONITOR:'1'};delete env.ELECTRON_RUN_AS_NODE;
 const fd=fs.openSync(path.join(evidence,(arg('--mode')||'internal')+'-monitor-electron.log'),'w');const child=spawn(require('electron'),[__filename,'--disable-gpu','--user-data-dir='+dir,'--data-dir',dir,'--download-dir',path.join(dir,'downloads'),'--port','0','--mode',arg('--mode')||'internal','--evidence',evidence],{env,stdio:['ignore',fd,fd],windowsHide:true});child.on('error',e=>{console.error(e);process.exitCode=1;});child.on('exit',code=>{fs.closeSync(fd);process.exitCode=code??1;});
}
