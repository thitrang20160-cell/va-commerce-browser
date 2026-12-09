const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const arg = name => { const i = process.argv.indexOf(name); return i < 0 ? null : process.argv[i + 1]; };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label) { for(let i=0;i<200;i++){const v=await check();if(v)return v;await delay(60);}throw Error('Timed out: '+label); }
async function verify() {
  const {app,BrowserWindow,desktopCapturer,screen}=require('electron');
  const dataDir=process.argv[process.argv.indexOf('--data-dir')+1];
  const evidence=path.resolve(arg('--evidence') || path.join(__dirname,'../evidence/step-12-isolation-ip/screenshots'));fs.mkdirSync(evidence,{recursive:true});
  let ip='203.0.113.10';const errors=[];
  app.on('web-contents-created',(_e,wc)=>wc.on('console-message',event=>{if(event.level==='error'&&!/Autofill|GPU/.test(event.message))errors.push(event.message);}));
  const server=http.createServer((req,res)=>{
    const pathname=new URL(req.url,'http://localhost').pathname;
    if(pathname==='/egress'){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({ip,country_code:'US',timezone:'America/New_York',latitude:40.7,longitude:-74,city:'New York',asn:'AS123',org:'Fixture'}));return;}
    if(pathname==='/download'){res.writeHead(200,{'Content-Type':'text/plain','Content-Disposition':'attachment; filename="isolated.txt"'});res.end('isolated fixture');return;}
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end('<!doctype html><title>Preflight fixture</title><h1>Authorized local fixture</h1><button>Continue</button>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
  try {
    const main=await import('../src/main.js');await until(()=>fs.existsSync(path.join(dataDir,'runtime.json')),'runtime');
    const {engine,profiles,envRuntime}=main.desktopTestRuntime();
    await until(()=>engine.tabs.size&&[...engine.tabs.values()].every(t=>t.ready),'tabs');
    const win=BrowserWindow.getAllWindows().find(w=>/\/index\.html$/.test(w.webContents.getURL()));assert(win);
    const captureWindow=async(target,file)=>{target.show();target.focus();await delay(180);const bounds=target.getBounds(),display=screen.getDisplayMatching(bounds),scale=display.scaleFactor;
      const source=(await desktopCapturer.getSources({types:['window'],thumbnailSize:{width:Math.round(bounds.width*scale),height:Math.round(bounds.height*scale)}})).find(s=>s.id===target.getMediaSourceId());
      let bitmap=source?.thumbnail;if(!bitmap || bitmap.isEmpty()){
        const displaySource=(await desktopCapturer.getSources({types:['screen'],thumbnailSize:{width:display.size.width*scale,height:display.size.height*scale}})).find(s=>s.display_id===String(display.id));
        assert(target.isFocused()&&displaySource&&!displaySource.thumbnail.isEmpty(),'focused isolated window capture');const size=displaySource.thumbnail.getSize(),sx=size.width/display.bounds.width,sy=size.height/display.bounds.height;
        bitmap=displaySource.thumbnail.crop({x:Math.round((bounds.x-display.bounds.x)*sx),y:Math.round((bounds.y-display.bounds.y)*sy),width:Math.round(bounds.width*sx),height:Math.round(bounds.height*sy)});
      }assert(!bitmap.isEmpty(),'real isolated window capture');fs.writeFileSync(path.join(evidence,file),bitmap.toPNG());};
    const js=(w,code)=>w.webContents.executeJavaScript(code);
    const command=(name,args={})=>js(win,`browserUI.command(${JSON.stringify(name)},${JSON.stringify(args)})`);
    envRuntime.probeOptions={probeUrl:base+'/egress'};
    for(const id of ['alpha','beta'])await command('profile-create',{id,name:id.toUpperCase(),network:{pause_on_ip_drift:id==='alpha',expected_country:'US'},env:{locale:'en-US',accept_language:'en-US,en;q=0.9',timezone:'auto',geolocation_mode:'auto',color_scheme:'dark',dpr:1.25},policy:{default_mode:'allow_auto',max_auto_tier:'commit'}});
    const password=randomUUID(),username='isolated-'+randomUUID();
    const imported=await command('proxy-pool-import-formatted',{text:`127.0.0.1:${server.address().port}:${username}:${password}`,options:{failClosed:false,ipType:'isp'}});
    assert.equal(imported.imported_count,1);assert.equal(imported.with_credentials_count,1);
    assert(!JSON.stringify(imported).includes(password));assert(!JSON.stringify(imported).includes(username));
    const vault=envRuntime.secretVault;assert(await vault.has('proxy-pool/'+imported.endpoints[0].id));
    assert((await vault.get('proxy-pool/'+imported.endpoints[0].id)).password===password);
    for(const file of ['proxy-pool.json','profiles.json','secrets.vault']){const bytes=fs.readFileSync(path.join(dataDir,file));assert(!bytes.includes(Buffer.from(password)));assert(!bytes.includes(Buffer.from(username)));}
    console.log('PASS encrypted formatted IPC import has no plaintext disk or response reflection');

    const bind={endpoint_id:imported.endpoints[0].id,profile_id:'alpha'};await command('proxy-pool-bind',bind);
    await assert.rejects(()=>command('proxy-pool-bind',{...bind,profile_id:'beta'}),/PROXY_COLLISION_DETECTED/);
    await command('proxy-pool-bind',{...bind,profile_id:'beta',allowCollision:true});
    const collisions=await command('proxy-pool-collisions');assert.equal(collisions.by_profile.alpha.length,2);
    assert(!JSON.stringify(collisions).includes(password));assert(await vault.has('proxy/alpha'));
    assert((await vault.get('proxy/alpha')).password===password);
    console.log('PASS shared proxy is rejected by default and explicit sharing is reported');

    const alpha=await engine.newTab(base+'/fixture?alpha',{profileId:'alpha'}),beta=await engine.newTab(base+'/fixture?beta',{profileId:'beta'});
    const checked=await engine.execute('browser_profile_check',{profile_id:'alpha'},'preflight-test');assert(checked.check.ok);assert.equal(checked.preflight.checks.length,8);
    assert.equal(await alpha.view.webContents.executeJavaScript('devicePixelRatio'),1.25);
    assert(await alpha.view.webContents.executeJavaScript('matchMedia("(prefers-color-scheme: dark)").matches'));
    assert.equal(await alpha.view.webContents.executeJavaScript('Intl.DateTimeFormat().resolvedOptions().timeZone'),'America/New_York');
    ip='203.0.113.11';await command('profile-check-egress',{profile_id:'alpha'});
    assert.equal(profiles.require('alpha').network.drift_paused,true);assert.equal(profiles.require('beta').network.drift_paused,false);
    await assert.rejects(()=>engine.execute('browser_navigate',{tab_id:alpha.id,url:base+'/fixture?denied',request_id:randomUUID()},'preflight-test'),{code:'EGRESS_IP_DRIFT_PAUSED'});
    await assert.rejects(()=>engine.mutate('browser_navigate',{tab_id:alpha.id,request_id:randomUUID()},'preflight-test',()=>{}),{code:'EGRESS_IP_DRIFT_PAUSED'});
    assert((await engine.execute('browser_profiles',{},'preflight-test')).profiles.length===3);
    await engine.execute('browser_navigate',{tab_id:beta.id,url:base+'/fixture?allowed',request_id:randomUUID()},'preflight-test');
    await command('profile-switch',{profile_id:'alpha'});await until(()=>js(win,'!document.getElementById("profile-drift-notice").hidden'),'drift notice');
    await command('profile-ack-drift',{profile_id:'alpha'});assert.equal(profiles.require('alpha').network.baseline_ip,ip);
    await engine.execute('browser_navigate',{tab_id:alpha.id,url:base+'/fixture?resumed',request_id:randomUUID()},'preflight-test');
    console.log('PASS IP drift blocks only target Profile writes; reads, other Profiles and local acknowledgment work');

    console.log('Preparing preflight Surface');
    const opened=await command('profile-preflight-open',{profile_id:'alpha',placement:'split_right'});
    console.log('Opened preflight Surface');
    const row=engine.surfaceRegistry.require(opened.id);assert.equal(row.renderer,'profile_preflight');assert(row.csp.includes("script-src 'none'"));assert(!/<script\b/.test(row.document));assert(opened.report.collisions.length);
    assert.equal(engine.stage.mode,'split-h');
    engine.stage.place(row.id,'tab');
    // The isolated app can be occluded by the user's desktop. Keep screenshot frames live.
    row.view.webContents.setBackgroundThrottling(false);
    for(const locale of ['en','zh-CN'])for(const theme of ['light','dark']){
      await command('set-locale',{locale});await command('set-theme',{theme});
      console.log('Preparing preflight capture:',locale,theme,row.view.getBounds(),row.view.webContents.isLoadingMainFrame());
      await until(()=>row.view.webContents.executeJavaScript(`document.querySelector('.preflight')?.lang===${JSON.stringify(locale)}&&document.documentElement.dataset.theme===${JSON.stringify(theme)}`),'preflight appearance');
      await until(()=>!row.view.webContents.isLoadingMainFrame(),'preflight navigation settled');
      win.show();win.focus();await delay(250);
      await row.view.webContents.executeJavaScript('Promise.race([new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))),new Promise(resolve=>setTimeout(resolve,500))])');
      const content=await row.view.webContents.executeJavaScript('({rows:document.querySelectorAll("tbody tr").length,text:document.body.textContent,overflow:document.documentElement.scrollWidth>innerWidth,scripts:document.scripts.length})');
      assert.equal(content.rows,8);assert.equal(content.scripts,0);assert(!content.overflow);assert(content.text.includes(locale==='en'?'Environment preflight report':'环境启动体检报告'));
      // Native capture includes WebContentsView; capturePage can reject UnknownVizError for child views.
      await captureWindow(win,`preflight-${locale}-${theme}.png`);
    }
    console.log('PASS zero-script preflight Surface renders eight checks in both languages and themes');

    await command('profile-modal-open');const modal=await until(()=>BrowserWindow.getAllWindows().find(w=>/\/profile-modal\.html$/.test(w.webContents.getURL())),'modal');
    await until(()=>js(modal,'document.querySelectorAll(".profile-row").length===3'),'modal profiles');
    await js(modal,'document.getElementById("net-mode-advanced").click()');
    for(const locale of ['en','zh-CN'])for(const theme of ['light','dark']){
      await command('set-locale',{locale});await command('set-theme',{theme});
      await until(()=>js(modal,`document.documentElement.lang===${JSON.stringify(locale)}&&document.documentElement.dataset.theme===${JSON.stringify(theme)}`),'modal appearance');
      assert.equal(await js(modal,'document.documentElement.scrollWidth>innerWidth'),false);
      const expected=locale==='en'?'Geolocation':'地理位置';
      assert.equal(await js(modal,'document.querySelector("[data-text=geoMode]").textContent'),expected);
      assert.equal(await js(modal,'/\\?{2,}/.test(document.body.textContent)'),false);
      await js(modal,'document.querySelector("#proxy-pool details").open=true');
      await js(modal,'document.getElementById("proxy-pool").scrollIntoView()');
      await captureWindow(modal,`profile-pool-${locale}-${theme}.png`);
      await js(modal,'document.querySelector(".pool-import").scrollIntoView({block:"center"})');
      await captureWindow(modal,`profile-import-${locale}-${theme}.png`);
    }
    await command('profile-modal-close');
    alpha.view.webContents.downloadURL(base+'/download');
    const download=await until(()=>engine.downloads.find(d=>d.profile_id==='alpha'&&d.state==='completed'),'isolated download');
    assert.equal(path.dirname(download.path),engine.profileDownloadDir('alpha'));assert(download.path.includes(path.join('profiles','alpha')));assert.equal(fs.readFileSync(download.path,'utf8'),'isolated fixture');
    assert(engine.managedExportRoots.includes(path.dirname(download.path)));assert.notEqual(engine.profileDownloadDir('alpha'),engine.profileDownloadDir('beta'));assert(!engine.profileDownloadDir('default').endsWith(path.join('profiles','default')));
    console.log('PASS real download is saved in the managed Profile-specific physical directory');
    assert.equal(JSON.parse(fs.readFileSync(path.join(__dirname,'../antigravity-plugin/scripts/oss-tools.json'))).length,49);
    assert.deepEqual(errors,[]);console.log('PASS zero unexpected renderer console/CSP errors; exactly 49 OSS tools');
  } finally {server.closeAllConnections();server.close();}
}
if(process.versions.electron){verify().then(()=>require('electron').app.exit(0),e=>{console.error(e.stack);require('electron').app.exit(1);});}
else {
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'va-preflight-'));
  const env={...process.env,VA_SKIP_ONBOARDING:'1',VA_SKIP_UPDATER:'1',VA_SKIP_MONITOR:'1'};delete env.ELECTRON_RUN_AS_NODE;
  const child=spawn(require('electron'),[__filename,...(arg('--evidence')?['--evidence',path.resolve(arg('--evidence'))]:[]),'--disable-gpu','--user-data-dir='+dataDir,'--data-dir',dataDir,'--download-dir',path.join(dataDir,'downloads'),'--port','0'],{env,stdio:'inherit',windowsHide:true});
  const timer=setTimeout(()=>{console.error('Isolated preflight test timeout');child.kill();},90000);
  child.on('exit',code=>{clearTimeout(timer);process.exitCode=code??1;if(code===0){assert.equal(path.dirname(dataDir),os.tmpdir());assert(path.basename(dataDir).startsWith('va-preflight-'));fs.rmSync(dataDir,{recursive:true,force:true,maxRetries:10,retryDelay:100});}else console.error('Preserved isolated test data:',dataDir);});
  child.on('error',e=>{clearTimeout(timer);console.error(e.message);process.exitCode=1;});
}
