const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const net = require('node:net');
const { spawn } = require('node:child_process');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label) {
  for (let n=0;n<160;n++) { const value=await check();if(value)return value;await delay(75); }
  throw Error('Timed out: '+label);
}
async function verify() {
  const {app,BrowserWindow,session} = require('electron');
  const dataDir=process.argv[process.argv.indexOf('--data-dir')+1];
  const evidenceIndex=process.argv.indexOf('--evidence');
  const evidence=evidenceIndex>=0?path.resolve(process.argv[evidenceIndex+1]):null;
  if(evidence)fs.mkdirSync(evidence,{recursive:true});
  const errors=[],headers=new Map(),proxySockets=new Set(),proxyCredentials=[];let unhealthy=false;
  const track=socket=>{proxySockets.add(socket);socket.on('error',()=>{});socket.once('close',()=>proxySockets.delete(socket));return socket;};
  const socks=net.createServer(socket=>{
    track(socket);let buffer=Buffer.alloc(0),step=0;
    const receive=chunk=>{buffer=Buffer.concat([buffer,chunk]);while(true){
      if(step===0){if(buffer.length<3)return;buffer=buffer.subarray(3);socket.write(Buffer.from([5,2]));step=1;}
      else if(step===1){if(buffer.length<2)return;const length=buffer[1];if(buffer.length<3+length)return;const count=buffer[2+length];if(buffer.length<3+length+count)return;
        proxyCredentials.push([buffer.subarray(2,2+length).toString(),buffer.subarray(3+length,3+length+count).toString()]);buffer=buffer.subarray(3+length+count);socket.write(Buffer.from([1,0]));step=2;}
      else{if(buffer.length<5)return;const count=buffer[4];if(buffer.length<7+count)return;const port=buffer.readUInt16BE(5+count);buffer=buffer.subarray(7+count);socket.removeListener('data',receive);
        const remote=track(net.connect({host:'127.0.0.1',port}));remote.once('connect',()=>{socket.write(Buffer.from([5,0,0,1,127,0,0,1,0,0]));if(buffer.length)remote.write(buffer);socket.pipe(remote);remote.pipe(socket);});socket.once('close',()=>remote.destroy());return;}
    }};socket.on('data',receive);
  });
  await new Promise(resolve=>socks.listen(0,'127.0.0.1',resolve));
  app.on('web-contents-created',(_event,contents)=>contents.on('console-message',event=>{
    if(event.level==='error' && /\/(?:index|profile-modal)\.html/.test(contents.getURL()) && !/Autofill|GPU/.test(event.message)) errors.push(event.message);
  }));
  const server=http.createServer((req,res)=>{
    headers.set(req.url,req.headers['accept-language']);
    if(req.url==='/egress'){res.writeHead(unhealthy?503:200,{'Content-Type':'application/json'});res.end(JSON.stringify({ip:'203.0.113.5',country_code:'US',timezone:'America/New_York',asn:'AS123'}));return;}
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end('<!doctype html><title>Profile fixture</title><h1>Local session fixture</h1><button id="oauth" onclick="window.open(\'/oauth\',\'auth\',\'popup=yes,width=500,height=500\')">OAuth</button>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  try {
    const main=await import('../src/main.js');
    await until(()=>fs.existsSync(path.join(dataDir,'runtime.json')),'runtime');
    const runtime=main.desktopTestRuntime(),{engine,profiles,envRuntime}=runtime;
    await until(()=>engine.tabs.size && [...engine.tabs.values()].every(tab=>tab.ready),'initial tab');
    const win=BrowserWindow.getAllWindows().find(w=>/\/index\.html$/.test(w.webContents.getURL()));assert(win);
    const js=(w,code)=>w.webContents.executeJavaScript(code);
    const command=(name,args={})=>js(win,`browserUI.command(${JSON.stringify(name)},${JSON.stringify(args)})`);
    await command('profile-create',{id:'alpha',name:'Alpha',env:{timezone:'America/New_York',locale:'fr-FR',accept_language:'fr-FR,fr;q=0.9'}});
    await command('profile-create',{id:'beta',name:'Beta'});
    const alpha=await engine.newTab(base+'/fixture?alpha',{profileId:'alpha'});
    await alpha.view.webContents.executeJavaScript('document.cookie="identity=alpha; path=/";localStorage.setItem("identity","alpha")');
    const beta=await engine.newTab(base+'/fixture?beta',{profileId:'beta'});
    assert.equal(await beta.view.webContents.executeJavaScript('document.cookie'), '');
    assert.equal(await beta.view.webContents.executeJavaScript('localStorage.getItem("identity")'),null);
    await beta.view.webContents.executeJavaScript('document.cookie="identity=beta; path=/";localStorage.setItem("identity","beta")');
    assert.equal(await alpha.view.webContents.executeJavaScript('document.cookie'),'identity=alpha');
    assert.equal(await alpha.view.webContents.executeJavaScript('localStorage.getItem("identity")'),'alpha');
    assert.notEqual(alpha.view.webContents.session,beta.view.webContents.session);
    assert.equal(alpha.view.webContents.getWebRTCIPHandlingPolicy(),'disable_non_proxied_udp');
    assert.equal(headers.get('/fixture?alpha'),'fr-FR,fr;q=0.9');
    assert.equal(await alpha.view.webContents.executeJavaScript('Intl.DateTimeFormat().resolvedOptions().timeZone'),'America/New_York');
    console.log('PASS two real Profile sessions isolate cookies/localStorage and apply headers/timezone');

    engine.activate(alpha.id);
    await alpha.view.webContents.executeJavaScript('document.getElementById("oauth").click()');
    const popup=await until(()=>[...engine.tabs.values()].find(tab=>tab.isPopup&&tab.openerId===alpha.id&&tab.ready),'OAuth popup');
    assert.equal(popup.profileId,'alpha');assert.equal(popup.partition,'persist:profile_alpha');
    assert.equal(popup.view.webContents.session,session.fromPartition('persist:profile_alpha'));
    assert.equal(await popup.view.webContents.executeJavaScript('document.cookie'),'identity=alpha');popup.popupWindow.close();
    console.log('PASS OAuth popup inherits opener profile_id and physical partition');

    envRuntime.probeOptions={probeUrl:base+'/egress'};unhealthy=true;
    await command('profile-update',{profile_id:'beta',patch:{network:{mode:'fixed_servers',proxy_rules:'http://127.0.0.1:1',fail_closed:true}}});
    assert(envRuntime.isFailClosedBlocked('beta'));
    await assert.rejects(()=>engine.newTab('https://blocked.invalid/path?token=private',{profileId:'beta'}),{code:'PROXY_FAIL_CLOSED'});
    await assert.rejects(()=>engine.navigate(beta,'https://blocked.invalid/path?token=private'),{code:'PROXY_FAIL_CLOSED'});
    await assert.rejects(()=>beta.view.webContents.session.fetch('https://blocked.invalid/path?token=private'));
    assert(!envRuntime.status('beta').last_blocked_url.includes('?'));
    assert(!envRuntime.isFailClosedBlocked('alpha'));
    unhealthy=false;const checked=await command('profile-check-egress',{profile_id:'beta'});assert(checked.check.ok);assert(!envRuntime.isFailClosedBlocked('beta'));
    console.log('PASS fail-closed rejects engine navigation and actual session traffic; scoped probe recovers');

    profiles.update('alpha',{policy:{default_mode:'read_only'}});
    await assert.rejects(()=>engine.execute('browser_navigate',{tab_id:alpha.id,url:base+'/fixture',request_id:'read-only-denied'},'unit'),{code:'POLICY_DENIED'});
    profiles.update('alpha',{policy:{default_mode:'allow_auto',max_auto_tier:'commit'}});
    await engine.execute('browser_navigate',{tab_id:alpha.id,url:base+'/fixture?receipt',request_id:'profile-receipt'},'unit');
    const receipt=engine.receiptStore.get('unit:profile-receipt');assert.equal(receipt.profile_id,'alpha');assert.equal(receipt.risk_tier,'draft');
    console.log('PASS real engine enforces profile policy and persists scoped risk receipts');

    await command('profile-modal-open');
    const modal=await until(()=>BrowserWindow.getAllWindows().find(w=>/\/profile-modal\.html$/.test(w.webContents.getURL())),'profile manager');
    await until(()=>js(modal,'document.querySelectorAll(".profile-row").length===3'),'profile list');
    for(const locale of ['en','zh-CN'])for(const theme of ['light','dark']){
      await command('set-locale',{locale});await command('set-theme',{theme});
      await until(()=>js(modal,`document.documentElement.lang===${JSON.stringify(locale)}&&document.documentElement.dataset.theme===${JSON.stringify(theme)}`),'localized modal');
      assert.equal(await js(modal,'document.documentElement.scrollWidth>innerWidth'),false);
      if(evidence)fs.writeFileSync(path.join(evidence,`profile-${locale}-${theme}.png`),(await modal.webContents.capturePage()).toPNG());
      assert.equal(await js(modal,'Boolean(document.querySelector("meta[http-equiv=Content-Security-Policy]").content.includes("connect-src \'none\'"))'),true);
    }
    assert.equal(await js(modal,'document.getElementById("password").value'),'');
    if(evidence){
      win.setSize(900,700);await delay(150);
      assert.equal(await js(win,'document.documentElement.scrollWidth>innerWidth'),false);
      fs.writeFileSync(path.join(evidence,'main-900.png'),(await win.webContents.capturePage()).toPNG());
    }
    await assert.rejects(()=>js(modal,'browserUI.command("new",{url:"https://forbidden.invalid"})'),/Invalid UI sender/);
    await js(modal,'document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}))');
    await until(()=>modal.isDestroyed(),'Escape closes manager');
    assert.deepEqual(errors,[],'No UI console/CSP errors');
    console.log('PASS English/Chinese, light/dark manager, IPC origin boundary and Escape with zero UI console/CSP errors');

    await command('profile-create',{id:'gamma',name:'Authenticated proxy',network:{mode:'fixed_servers',proxy_rules:`socks5://127.0.0.1:${socks.address().port}`}});
    const authResult=await command('profile-set-proxy-auth',{profile_id:'gamma',username:'gamma-user',password:'gamma-private-password'});
    assert(!JSON.stringify(authResult).includes('gamma-private-password'));
    assert(!fs.readFileSync(path.join(dataDir,'secrets.vault')).includes(Buffer.from('gamma-private-password')));
    const proxySession=await envRuntime.ensureSession(profiles.require('gamma'));
    const authenticatedTab=await engine.newTab(`http://profile-proxy.invalid:${server.address().port}/egress`,{profileId:'gamma'});
    assert(!authenticatedTab.loadError,authenticatedTab.loadError);
    const proxyResponse=await proxySession.fetch(`http://profile-proxy.invalid:${server.address().port}/egress`);
    assert(proxyResponse.ok);assert.equal((await proxyResponse.json()).ip,'203.0.113.5');
    assert(proxyCredentials.some(row=>row[0]==='gamma-user'&&row[1]==='gamma-private-password'));
    console.log('PASS real Electron SOCKS authentication uses OS-encrypted per-profile vault credentials');

    engine.window.emit('close',{preventDefault(){}});
    const saved=JSON.parse(fs.readFileSync(path.join(dataDir,'tabs.json'),'utf8'));assert.equal(saved.version,2);
    assert(saved.tabs.some(tab=>tab.profile_id==='alpha'));assert(saved.tabs.some(tab=>tab.profile_id==='beta'));assert.deepEqual(saved.urls,saved.tabs.map(tab=>tab.url));
    console.log('PASS v2 saved sessions retain profile IDs and legacy urls');
  } finally {for(const socket of proxySockets)socket.destroy();socks.close();server.close();}
}
if(process.versions.electron){verify().then(()=>require('electron').app.exit(0),error=>{console.error(error.stack);require('electron').app.exit(1);});}
else {
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'va-profile-isolation-'));
  const env={...process.env,VA_SKIP_ONBOARDING:'1',VA_SKIP_UPDATER:'1',VA_SKIP_MONITOR:'1'};delete env.ELECTRON_RUN_AS_NODE;
  const child=spawn(require('electron'),[__filename,...(process.argv.includes('--evidence')?['--evidence',path.resolve(process.argv[process.argv.indexOf('--evidence')+1])]:[]),'--disable-gpu','--user-data-dir='+dataDir,'--data-dir',dataDir,'--port','0'],{env,stdio:'inherit',windowsHide:true});
  const timer=setTimeout(()=>{console.error('Profile isolation test exceeded 90 seconds');child.kill();},90000);
  child.on('error',error=>{clearTimeout(timer);console.error(error.message);process.exitCode=1;});
  child.on('exit',code=>{clearTimeout(timer);process.exitCode=code??1;
    if(code===0){assert.equal(path.dirname(dataDir),os.tmpdir());assert(path.basename(dataDir).startsWith('va-profile-isolation-'));fs.rmSync(dataDir,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
    else console.error('Preserved isolated failure data:',dataDir);
  });
}
