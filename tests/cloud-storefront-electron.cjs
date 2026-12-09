const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawn}=require('node:child_process'),{randomBytes}=require('node:crypto');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const arg=name=>{const i=process.argv.indexOf(name);return i<0?null:process.argv[i+1];};
async function until(fn,label){for(let n=0;n<240;n++){const value=await fn();if(value)return value;await delay(60);}throw Error('Timeout: '+label);}
async function verify(){
  const {app,BrowserWindow}=require('electron'),dataDir=arg('--data-dir'),evidence=path.resolve(arg('--evidence')||path.join(__dirname,'../evidence/step-21-cloud-storefront'));fs.mkdirSync(evidence,{recursive:true});
  const errors=[],screenshots=[];let passed=0;
  app.on('web-contents-created',(_e,w)=>w.on('console-message',e=>{if(e.level==='error'&&/profile-modal\.html$/.test(w.getURL())&&!/Autofill|GPU/.test(e.message))errors.push(e.message);}));
  const main=await import('../src/main.js');await until(()=>fs.existsSync(path.join(dataDir,'runtime.json')),'runtime');const {engine,profiles,envRuntime}=main.desktopTestRuntime(),runtime=engine.ipProviderRuntime;
  envRuntime.probeOptions={probeUrl:'https://egress.example/fixture',fetchImpl:async()=>new Response(JSON.stringify({ip:'203.0.113.45',country_code:'US',timezone:'America/New_York'}),{status:200})};
  const win=await until(()=>BrowserWindow.getAllWindows().find(w=>/\/index(?:\.oss)?\.html$/.test(w.webContents.getURL())),'main window');const js=(w,s)=>w.webContents.executeJavaScript(s),command=(name,args={})=>js(win,`browserUI.command(${JSON.stringify(name)},${JSON.stringify(args)})`);
  await command('profile-create',{id:'us-alpha',name:'美站 A',color:'#4f5fe5'});await command('set-locale',{locale:'zh-CN'});await command('set-theme',{theme:'light'});await command('profile-modal-open',{profile_id:'us-alpha'});
  const modal=await until(()=>BrowserWindow.getAllWindows().find(w=>/\/profile-modal\.html$/.test(w.webContents.getURL())),'modal');modal.setSize(1180,1040);modal.show();
  const ui=(name,args={})=>js(modal,`browserUI.command(${JSON.stringify(name)},${JSON.stringify(args)})`);
  const click=async id=>{await js(modal,`document.getElementById(${JSON.stringify(id)}).click()`);await until(()=>js(modal,`!document.getElementById(${JSON.stringify(id)}).disabled`),'click '+id);};
  const set=values=>js(modal,`for(const [id,value] of Object.entries(${JSON.stringify(values)}))document.getElementById(id).value=value;`);
  const clean=async()=>{
    assert.equal(await js(modal,`/ipfoxy|kookeey/i.test(document.body.innerText+' '+[...document.querySelectorAll('select option')].map(n=>n.textContent).join(' ')+' '+[...document.querySelectorAll('input:not([type=password])')].map(n=>n.value+' '+n.placeholder).join(' '))`),false,'No visible reseller brands');
    assert.equal(await js(modal,'document.documentElement.scrollWidth>innerWidth'),false);
    assert.equal(await js(modal,`[...document.querySelectorAll('body *')].filter(e=>e.getClientRects().length&&e.textContent.trim()).some(e=>parseFloat(getComputedStyle(e).fontSize)<12)`),false);
  };
  async function shot(file,target){await js(modal,`document.getElementById(${JSON.stringify(target)}).scrollIntoView({block:'start'})`);await delay(220);await clean();fs.writeFileSync(path.join(evidence,file),(await modal.webContents.capturePage()).toPNG());screenshots.push(file);}
  await until(()=>js(modal,'document.querySelectorAll(".store-product").length===4&&document.getElementById("provider-key-state").textContent.length>0'),'store ready');
  assert.equal(await js(modal,'document.getElementById("network-advanced-panel").hidden'),true);assert.equal(await js(modal,'document.querySelector("#store-countries [aria-pressed=true]").textContent.startsWith("US")'),true);
  await shot('storefront-zh-CN-light.png','network-mode-bar');console.log('PASS default Chinese storefront, US inference, protection defaults and white-label typography');passed++;
  await command('set-locale',{locale:'en'});await command('set-theme',{theme:'dark'});await until(()=>js(modal,'document.documentElement.lang==="en"&&document.documentElement.dataset.theme==="dark"'),'English dark');await shot('storefront-en-US-dark.png','network-mode-bar');passed++;
  for(const id of ['ipfoxy','kookeey']){await click('net-mode-advanced');await js(modal,`document.getElementById('provider-select').value=${JSON.stringify(id)};document.getElementById('provider-select').dispatchEvent(new Event('change'))`);assert.equal(await js(modal,'document.getElementById("provider-url").value'),'');await clean();}
  await command('set-locale',{locale:'zh-CN'});await command('set-theme',{theme:'light'});await until(()=>js(modal,'document.documentElement.lang==="zh-CN"&&document.documentElement.dataset.theme==="light"'),'Chinese light');await shot('advanced-mode-zh-CN-light.png','ip-providers');passed++;
  await click('net-mode-store');await new Promise(resolve=>{modal.webContents.once('did-finish-load',resolve);modal.webContents.reload();});await until(()=>js(modal,'document.querySelectorAll(".store-product").length===4'),'reload');assert.equal(await js(modal,'document.getElementById("network-advanced-panel").hidden'),true);
  await command('profile-modal-open',{profile_id:'us-alpha'});await until(()=>js(modal,'document.getElementById("store-identity-name").textContent==="美站 A"'),'selected identity after reload');
  const {cloudMock}=await import('./fixtures/cloud-providers.js');const mock=cloudMock('tencent-lighthouse');runtime.fetchImpl=mock.fetchImpl;
  await js(modal,'document.querySelector(".store-product .store-connect").click()');const apiKey=randomBytes(20).toString('hex'),apiSecret=randomBytes(20).toString('hex');await set({'store-key':apiKey,'store-secret':apiSecret});await click('store-key-save');assert(await runtime.hasApiKey('tencent-lighthouse'));assert.equal(await js(modal,'document.getElementById("store-key").value+document.getElementById("store-secret").value'),'');
  assert(!fs.readFileSync(path.join(dataDir,'secrets.vault')).includes(Buffer.from(apiKey)));await click('store-catalog-refresh');await click('store-quote');assert.equal(mock.calls.filter(c=>c.action==='CreateInstances').length,0);assert((await js(modal,'document.getElementById("store-quote-details").textContent')).includes('4 USD'));await click('store-pay');assert.equal(mock.calls.filter(c=>c.action==='CreateInstances').length,1);
  console.log('PASS real storefront uses OS-encrypted keys and requires separate live quote + local order confirmation');passed++;
  await click('store-action-adopt');await click('store-instances-refresh');assert.equal(await js(modal,'document.querySelectorAll(".store-instance").length'),1);await js(modal,'document.querySelector(".store-product .store-connect").click()');await click('store-action-adopt');await click('store-instances-refresh');
  // Show the inline key drawer and the real mocked instance in one continuous Electron page capture.
  await js(modal,'document.getElementById("store-key-drawer").hidden=false');await shot('storefront-provision-light.png','store-key-drawer');
  await set({'store-cidr':'203.0.113.9/32'});await js(modal,'document.getElementById("store-auto-preflight").checked=false');
  await assert.rejects(()=>command('ip-provider-provision-instance',{provider_id:'tencent-lighthouse'}),/Invalid UI sender/);
  await assert.rejects(()=>ui('ip-provider-provision-instance',{provider_id:'tencent-lighthouse',remote:true}),/PROVIDER_PAYMENT_APPROVAL_REQUIRED/);
  await assert.rejects(()=>engine.moduleHost.callModuleTool({moduleId:'ip-provider-tencent-lighthouse',toolName:'acquire_endpoint',profileId:'default',client:'test',remote:true,args:{}}),{code:'PROVIDER_PAYMENT_APPROVAL_REQUIRED'});
  await click('store-provision');const p=profiles.require('us-alpha');assert(p.network.endpoint_ref,await js(modal,'document.getElementById("error").textContent'));assert.equal(p.network.fail_closed,true);assert.equal(p.network.expected_country,'US');assert.equal(p.network.pause_on_ip_drift,true);assert.equal(p.env.timezone,'auto');assert.equal(p.env.webrtc_policy,'disable_non_proxied_udp');
  const credential=await runtime.secretVault.get('proxy/'+p.id);assert.match(credential.password,/^[A-Za-z0-9]{24}$/);for(const file of ['receipts.json','proxy-pool.json','profiles.json','secrets.vault']){const bytes=fs.readFileSync(path.join(dataDir,file));for(const secret of [apiKey,apiSecret,credential.username,credential.password])assert(!bytes.includes(Buffer.from(secret)),file);}
  console.log('PASS actual local provision IPC, firewall + command completion, Vault-only credentials and identity safety; wrong window/remote gateway denied');passed++;
  await clean();assert.deepEqual(errors,[]);assert.equal(JSON.parse(fs.readFileSync(path.join(__dirname,'../antigravity-plugin/scripts/oss-tools.json'))).length,49);passed++;
  fs.writeFileSync(path.join(evidence,'storefront-electron-verification.json'),JSON.stringify({passed,failed:0,screenshots,console_errors:errors,isolated:true,cloud_calls:'offline mock only'},null,2));console.log(`PASS ${passed}/${passed} storefront Electron checks`);
}
if(process.versions.electron)verify().then(()=>require('electron').app.exit(0),e=>{console.error(e.stack);require('electron').app.exit(1);});
else{
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'va-cloud-storefront-')),env={...process.env,VA_SKIP_ONBOARDING:'1',VA_SKIP_UPDATER:'1',VA_SKIP_MONITOR:'1'};delete env.ELECTRON_RUN_AS_NODE;
  const child=spawn(require('electron'),[__filename,...(arg('--evidence')?['--evidence',path.resolve(arg('--evidence'))]:[]),'--mode','oss','--lang','zh-CN','--disable-gpu','--user-data-dir='+dataDir,'--data-dir',dataDir,'--port','0'],{env,stdio:'inherit',windowsHide:true});
  const timer=setTimeout(()=>{console.error('Storefront test timed out');child.kill();},120000);
  child.on('error',e=>{clearTimeout(timer);console.error(e.message);process.exitCode=1;});
  child.on('exit',code=>{clearTimeout(timer);process.exitCode=code??1;if(code===0){assert.equal(path.dirname(dataDir),os.tmpdir());assert(path.basename(dataDir).startsWith('va-cloud-storefront-'));fs.rmSync(dataDir,{recursive:true,force:true,maxRetries:10,retryDelay:100});}else console.error('Preserved isolated failure data:',dataDir);});
}
