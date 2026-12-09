const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http');
const {spawn}=require('node:child_process');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,label){for(let n=0;n<200;n++){const value=await check();if(value)return value;await delay(50);}throw Error('Timed out: '+label);}
const arg=name=>{const index=process.argv.indexOf(name);return index>=0?process.argv[index+1]:null;};
async function verify(){
  const {app,BrowserWindow}=require('electron'),directory=arg('--data-dir'),evidence=arg('--evidence');
  if(evidence)fs.mkdirSync(evidence,{recursive:true});
  const errors=[];let externalRequests=0;
  app.on('web-contents-created',(_event,contents)=>contents.on('console-message',event=>{if(event.level==='error'&&!/Autofill|GPU/.test(event.message))errors.push({url:contents.getURL().slice(0,100),message:event.message});}));
  const server=http.createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(`<!doctype html><title>Stage fixture</title><style>body{font:18px system-ui;padding:24px}input{font:inherit;padding:8px}button{font:inherit;padding:8px}</style><h1>Stage ${req.url}</h1><label>Note <input id="note" aria-label="Note"></label><button id="save" onclick="document.getElementById('result').textContent='Saved'">Save note</button><p id="result">Ready</p>${req.url.startsWith('/private')?'<input type="password" aria-label="Secret" value="never-capture-this"><input autocomplete="cc-number">':''}`);});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
  try{
    const main=await import('../src/main.js');await until(()=>fs.existsSync(path.join(directory,'runtime.json')),'runtime');const {engine}=main.desktopTestRuntime();
    await until(()=>[...engine.tabs.values()].some(t=>t.ready),'initial tab');
    const win=engine.window,js=async(contents,code)=>{try{return await contents.executeJavaScript(code);}catch(error){console.error('Renderer diagnostics:',JSON.stringify(errors));throw error;}},ui=(name,payload={})=>js(win.webContents,`browserUI.command(${JSON.stringify(name)},${JSON.stringify(payload)})`);
    const {showActionHud}=await import('../src/action-hud.js');
    const tabs=[];for(let n=0;n<4;n++)tabs.push(await engine.newTab(base+'/page-'+n));
    const ids=tabs.map(t=>t.id);
    for(const mode of ['single','split-h','split-v','grid','overview']){
      engine.setStageLayout({mode,slotIds:ids.slice(0,mode==='grid'?4:mode.startsWith('split-')?2:1)});
      const bounds=engine.chromeLayout();
      for(let n=0;n<tabs.length;n++){
        assert.equal(tabs[n].view.getVisible(),mode!=='overview'&&n<bounds.slots.length,mode+' visibility');
        if(mode!=='overview'&&n<bounds.slots.length)assert.deepEqual(tabs[n].view.getBounds(),bounds.slots[n]);
      }
    }
    await until(()=>js(win.webContents,'document.querySelector("#overview-wall").dataset.loaded==="1"'),'overview cards');
    assert.equal(tabs[0].view.getVisible(),false);
    engine.setStageLayout({mode:'split-h',slotIds:ids.slice(0,2)});engine.detachSurface(ids[1]);
    const detached=engine.stage.detachedWindows.get(ids[1]).window;assert(detached&&!detached.isDestroyed());assert.equal(tabs[1].view.getBounds().x,0);
    detached.close();assert(!engine.stage.detachedWindows.has(ids[1]));assert(!win.isDestroyed());
    console.log('PASS native single/split/grid/overview geometry, hidden overview views, detach and reclaim');

    const opened=await engine.execute('surface_open',{request_id:'visual-app-open',type:'app',title:'Local approval app',html:'<h1>Local app</h1><button id="send" onclick="vamoon.submit({choice:42})">Send</button><script>vamoon.onUpdate(value=>document.body.dataset.update=String(value.step))</script>',placement:'split_right'},'visual');
    const appSurface=engine.surfaceRegistry.require(opened.id),contents=appSurface.view.webContents;
    assert.equal(await js(contents,'typeof require'),'undefined');assert.equal(await js(contents,'typeof vamoon.submit'),'function');
    assert.equal(contents.getLastWebPreferences().sandbox,true);assert.equal(contents.getLastWebPreferences().nodeIntegration,false);
    assert.equal(contents.getWebRTCIPHandlingPolicy(),'disable_non_proxied_udp');
    assert.equal(await appSurface.session.resolveProxy('https://blocked.invalid/'),'PROXY 127.0.0.1:9');
    const datagram=require('node:dgram').createSocket('udp4');let packets=0;datagram.on('message',()=>packets++);
    await new Promise(resolve=>datagram.bind(0,'127.0.0.1',resolve));
    try{await js(contents,`(()=>{window.peer=new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:${datagram.address().port}'}]});peer.createDataChannel('probe');return peer.createOffer().then(offer=>peer.setLocalDescription(offer))})()`);await delay(120);assert.equal(packets,0,'WebRTC cannot bypass the offline sandbox');}
    finally{await js(contents,'window.peer?.close()');datagram.close();}
    assert(appSurface.csp.includes("frame-ancestors 'none'"));assert(appSurface.csp.includes("connect-src 'none'"));
    const waiting=engine.execute('surface_wait_input',{surface_id:opened.id,after_seq:0,timeout_ms:5000},'visual');
    await js(contents,'document.getElementById("send").click()');const submitted=await waiting;assert(submitted.matched);assert.equal(submitted.event.payload.choice,42);
    await engine.execute('surface_update',{surface_id:opened.id,request_id:'visual-app-update',data:{step:2}},'visual');await until(()=>js(contents,'document.body.dataset.update==="2"'),'app update');
    assert.throws(()=>engine.surfaceRegistry.submit({sender:win.webContents,senderFrame:win.webContents.mainFrame},'{}'),{code:'SURFACE_SENDER_DENIED'});
    await assert.rejects(()=>appSurface.session.fetch('https://blocked.invalid/'));externalRequests++;
    assert.equal((await engine.execute('surface_wait_input',{surface_id:opened.id,after_seq:1,timeout_ms:1},'visual')).matched,false);
    const disposable=await engine.execute('surface_open',{request_id:'visual-disposable',type:'app',html:'<p>Close me</p>'},'visual'),disposableView=engine.surfaceView(disposable.id);
    const closedInput=engine.execute('surface_wait_input',{surface_id:disposable.id,after_seq:0,timeout_ms:5000},'visual');
    await until(()=>engine.surfaceRegistry.require(disposable.id).waiters.size>0,'close waiter');
    await ui('surface-close',{surface_id:disposable.id});assert.equal((await closedInput).matched,false);assert(!win.contentView.children.includes(disposableView),'closed surfaces release their native view');
    console.log('PASS app sandbox/CSP, exact sender, denied external traffic, controlled updates and cursor input');

    for(const [renderer,data]of [['markdown','# Safe <script>window.xss=1</script>'],['table',{columns:['Value'],rows:[['<img src=x onerror="window.xss=1">']]}],['diff','+ safe\n- <script>window.xss=1</script>'],['svg','<svg viewBox="0 0 50 50" onload="window.xss=1"><script>window.xss=1</script><foreignObject><p>bad</p></foreignObject><rect width="50" height="50" fill="#4f8ef7"/></svg>']]){
      const row=await engine.execute('surface_open',{request_id:'viewer-'+renderer,type:'viewer',renderer,data,placement:'tab'},'visual');const wc=engine.surfaceRegistry.require(row.id).view.webContents;assert.equal(await js(wc,'Boolean(window.xss)'),false,renderer+' XSS');
    }
    const flow=await engine.execute('surface_open',{request_id:'visual-workflow',type:'workflow',data:{title:'Local workflow',status:'running',progress:50,stages:[{id:'one',label:'Review',status:'complete'}]},placement:'tab'},'visual');
    assert.equal(await js(engine.surfaceRegistry.require(flow.id).view.webContents,'document.querySelectorAll(".node").length'),1);
    console.log('PASS safe markdown/table/diff/SVG viewers and workflow rendering');

    engine.stage.place(ids[0],'tab');engine.activate(ids[0]);
    const original=await engine.snapshot(tabs[0],400);
    const geometry=await js(tabs[0].view.webContents,'(()=>{const r=document.getElementById("save").getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()');
    assert(await showActionHud(tabs[0].view.webContents,{rect:geometry,client:'visual',action:'highlight',epoch:tabs[0].epoch,durationMs:5000}));
    const hudSnapshot=await engine.snapshot(tabs[0],400);assert.deepEqual(hudSnapshot.elements,original.elements);
    assert.equal(await js(tabs[0].view.webContents,'document.querySelector("[data-vamoon-hud]").shadowRoot'),null);
    console.log('PASS isolated closed Shadow HUD leaves AX nodes and action refs unchanged');

    engine.profiles.update('default',{policy:{default_mode:'ask_commit'}});
    const saveRef=hudSnapshot.elements.find(row=>row.name==='Save note'&&row.ref).ref;
    const action=engine.execute('browser_click',{tab_id:ids[0],snapshot_id:hudSnapshot.snapshot_id,ref:saveRef,request_id:'visual-approved-click'},'visual');
    await until(()=>engine.overlayHost.current,'approval request');
    assert.equal(win.contentView.children.at(-1),engine.overlayHost.view);
    assert.throws(()=>engine.overlayHost.command({sender:win.webContents,senderFrame:win.webContents.mainFrame},'overlay-decide',{request_id:engine.overlayHost.current.request_id,choice:'once'}),{code:'OVERLAY_SENDER_DENIED'});
    const overlay=engine.overlayHost.view.webContents;
    await until(()=>js(overlay,'Boolean(document.querySelector("button[data-choice=once]").textContent)'),'approval labels');
    const approvedId=engine.overlayHost.current.request_id;
    const otherProfile=engine.profiles.create({id:'stage-other',name:'Other',policy:{default_mode:'allow_auto',max_auto_tier:'commit'}});
    await engine.execute('surface_open',{request_id:'other-profile-progress',type:'viewer',profile_id:otherProfile.id,data:'Work continues'},'other-agent');
    assert.equal(engine.overlayHost.current.request_id,approvedId,'other profile can progress while approval is pending');
    assert.equal(win.contentView.children.at(-1),engine.overlayHost.view);
    await js(overlay,'document.querySelector("button[data-choice=once]").click()');await action;
    assert.throws(()=>engine.overlayHost.command({sender:overlay,senderFrame:overlay.mainFrame},'overlay-decide',{request_id:approvedId,choice:'once'}),{code:'OVERLAY_REQUEST_DENIED'});
    const gatedClick=async(requestId,choice)=>{
      const snap=await engine.snapshot(tabs[0],400),ref=snap.elements.find(row=>row.name==='Save note'&&row.ref).ref;
      const pending=engine.execute('browser_click',{tab_id:ids[0],snapshot_id:snap.snapshot_id,ref,request_id:requestId},'visual');
      const outcome=pending.then(()=>({ok:true}),error=>({code:error.code}));
      await until(()=>engine.overlayHost.current,'next approval');
      if(choice==='escape')await js(overlay,"document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
      else await js(overlay,`document.querySelector('button[data-choice=${choice}]').click()`);
      return outcome;
    };
    assert.equal((await gatedClick('visual-escape','escape')).code,'POLICY_DENIED');
    assert.equal((await gatedClick('visual-overlay-takeover','takeover')).code,'POLICY_DENIED');
    assert.equal(tabs[0].humanTakeover,true);engine.handBackTab(ids[0]);
    assert.equal((await gatedClick('visual-temporary','temp')).ok,true);
    const leased=await engine.snapshot(tabs[0],400);
    await engine.execute('browser_click',{tab_id:ids[0],snapshot_id:leased.snapshot_id,ref:leased.elements.find(row=>row.name==='Save note'&&row.ref).ref,request_id:'visual-leased-click'},'visual');
    assert.equal(engine.overlayHost.current,null,'temporary approval is scoped and reused');
    engine.takeOverTab(ids[0]);await assert.rejects(()=>engine.execute('browser_scroll',{tab_id:ids[0],request_id:'visual-takeover-write',direction:'down',amount:100},'visual'),{code:'HUMAN_TAKEOVER_ACTIVE'});
    engine.handBackTab(ids[0]);assert.equal(tabs[0].snapshot,null);
    engine.profiles.update('default',{policy:{default_mode:'allow_auto'}});
    await js(tabs[0].view.webContents,'document.querySelectorAll("[data-vamoon-hud]").forEach(e=>e.remove())');
    await engine.execute('browser_scroll',{tab_id:ids[0],request_id:'visual-scroll-hud',direction:'down',amount:100},'visual');
    assert.equal(await js(tabs[0].view.webContents,'document.querySelectorAll("[data-vamoon-hud]").length'),1,'scroll HUD works without an element ref');
    console.log('PASS topmost nonblocking approval, concurrent profile progress, sender/replay rejection, Escape/once/lease/takeover and hand-back');

    let snapshot=await engine.snapshot(tabs[0],400),input=snapshot.elements.find(row=>row.name==='Note'&&row.ref);
    await engine.execute('browser_fill',{tab_id:ids[0],snapshot_id:snapshot.snapshot_id,ref:input.ref,text:'visible note',request_id:'visual-ordinary-fill'},'visual');
    const ordinary=engine.receiptStore.timeline.at(-1);assert(!ordinary.skipped_reason,JSON.stringify(ordinary));assert(ordinary.before_thumb?.startsWith('data:image/jpeg;base64,'));assert(ordinary.after_thumb?.startsWith('data:image/jpeg;base64,'));
    const privateTab=await engine.newTab(base+'/private');snapshot=await engine.snapshot(privateTab,400);input=snapshot.elements.find(row=>row.name==='Note'&&row.ref);
    await engine.execute('browser_fill',{tab_id:privateTab.id,snapshot_id:snapshot.snapshot_id,ref:input.ref,text:'private page',request_id:'visual-private-fill'},'visual');assert.equal(engine.receiptStore.timeline.at(-1).skipped_reason,'sensitive_input');assert.equal(engine.receiptStore.timeline.at(-1).before_thumb,null);
    const loginTab=await engine.newTab(base+'/login');snapshot=await engine.snapshot(loginTab,400);input=snapshot.elements.find(row=>row.name==='Note'&&row.ref);
    await engine.execute('browser_fill',{tab_id:loginTab.id,snapshot_id:snapshot.snapshot_id,ref:input.ref,text:'not captured',request_id:'visual-login-fill'},'visual');assert.equal(engine.receiptStore.timeline.at(-1).skipped_reason,'sensitive_url');
    assert.equal((await engine.visualContext('browser_secret_read',{tab_id:ids[0]})).skipped_reason,'secret_tool');
    engine.recordingEnabledByProfile.set('default',false);assert.equal((await engine.visualContext('browser_click',{tab_id:ids[0]})).skipped_reason,'disabled');engine.recordingEnabledByProfile.delete('default');
    assert(!fs.readFileSync(engine.receiptStore.journalPath,'utf8').includes('data:image/jpeg'));
    const capture=tabs[0].view.webContents.capturePage;tabs[0].view.webContents.capturePage=async()=>{throw Error('Simulated capture failure');};
    snapshot=await engine.snapshot(tabs[0],400);input=snapshot.elements.find(row=>row.name==='Note'&&row.ref);
    try{await engine.execute('browser_fill',{tab_id:ids[0],snapshot_id:snapshot.snapshot_id,ref:input.ref,text:'capture failure is decorative',request_id:'visual-capture-failure'},'visual');}
    finally{tabs[0].view.webContents.capturePage=capture;}
    assert.equal(engine.receiptStore.timeline.at(-1).before_thumb,null);assert.equal(await js(tabs[0].view.webContents,'document.getElementById("note").value'),'capture failure is decorative');
    console.log('PASS ordinary before/after evidence and forced password/URL/secret/profile recording skips');

    for(const locale of ['en','zh-CN'])for(const theme of ['light','dark']){await ui('set-locale',{locale});await ui('set-theme',{theme});await ui('stage-layout',{mode:'overview'});
      await until(()=>js(win.webContents,`document.querySelector('#overview-wall').dataset.loaded==='1'&&document.querySelector('#overview-wall button')?.textContent===${JSON.stringify(locale==='en'?'Focus':'聚焦')}`),'translated overview cards');
      assert.equal(await js(win.webContents,'document.querySelectorAll(".overview-card").length'),engine.stageIds().length);
      assert(await js(win.webContents,`Array.from(document.querySelectorAll('.overview-card strong')).some(e=>e.textContent===${JSON.stringify(locale==='en'?'Private page':'隐私页面')})`));
      await delay(180); // Allow the shell's existing theme transitions to settle.
      assert.equal(await js(win.webContents,'getComputedStyle(document.querySelector("#stage-controls [data-action=detach]")).color===getComputedStyle(document.body).color'),true,'stage action contrast follows the active theme');
      assert.equal(await js(win.webContents,'document.documentElement.scrollWidth>innerWidth'),false);
      if(evidence){
        win.show();win.focus();await delay(250);
        assert.equal(await js(win.webContents,'document.documentElement.dataset.theme'),theme);
        const sources=await require('electron').desktopCapturer.getSources({types:['window'],thumbnailSize:{width:win.getSize()[0],height:win.getSize()[1]}});
        const source=sources.find(row=>row.id===win.getMediaSourceId());assert(source&&!source.thumbnail.isEmpty());
        fs.writeFileSync(path.join(evidence,`stage-${locale}-${theme}.png`),source.thumbnail.toPNG());
      }
    }
    await js(win.webContents,'window.openVisualTimeline()');await until(()=>js(win.webContents,'document.querySelectorAll(".timeline-entry").length>0'),'timeline UI');
    const originalSize=win.getSize();win.setSize(900,740);await delay(120);
    assert.equal(await js(win.webContents,'document.documentElement.scrollWidth>innerWidth'),false,'narrow window has no horizontal overflow');
    assert(await js(win.webContents,'(()=>{const c=document.getElementById("stage-controls"),last=c.lastElementChild;return last.getBoundingClientRect().right<=c.getBoundingClientRect().right})()'),'narrow stage buttons fit reserved chrome');
    win.setSize(...originalSize);
    assert.equal(externalRequests,1);assert.deepEqual(errors,[],'No unexpected renderer console/CSP errors');
    console.log('PASS bilingual light/dark stage, overview and timeline UI with zero unexpected console/CSP errors');
  }finally{server.close();}
}
if(process.versions.electron)verify().then(()=>require('electron').app.exit(0),error=>{console.error(error.stack);require('electron').app.exit(1);});
else{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'va-visual-stage-'));const env={...process.env,VA_SKIP_ONBOARDING:'1',VA_SKIP_UPDATER:'1',VA_SKIP_MONITOR:'1'};delete env.ELECTRON_RUN_AS_NODE;
  const child=spawn(require('electron'),[__filename,...(arg('--evidence')?['--evidence',path.resolve(arg('--evidence'))]:[]),'--disable-gpu','--user-data-dir='+directory,'--data-dir',directory,'--port','0'],{env,stdio:'inherit',windowsHide:true});
  const timer=setTimeout(()=>{console.error('Visual stage test exceeded 100 seconds');child.kill();},100000);child.on('error',error=>{clearTimeout(timer);console.error(error.message);process.exitCode=1;});
  child.on('exit',code=>{clearTimeout(timer);process.exitCode=code??1;if(code===0){assert.equal(path.dirname(directory),os.tmpdir());assert(path.basename(directory).startsWith('va-visual-stage-'));fs.rmSync(directory,{recursive:true,force:true,maxRetries:10,retryDelay:100});}else console.error('Preserved isolated failure data:',directory);});
}
